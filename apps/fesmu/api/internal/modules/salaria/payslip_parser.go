package salaria

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"

	pb "fesmu/contract/fesmu/salaria/v1"
)

var (
	slipMonth    = regexp.MustCompile(`^расчетный листок за ([а-я]+) ([0-9]{4})(?: |$)`)
	employeeLine = regexp.MustCompile(`^(.+)\s+\(([^()]+)\)$`)
	amountText   = regexp.MustCompile(`^([+-]?)([0-9]+|[0-9]{1,3}(?: [0-9]{3})+)(?:[.,]([0-9]{1,2})0*)?$`)
)

func normalized(s string) string {
	return strings.ReplaceAll(strings.ToLower(strings.Join(strings.Fields(s), " ")), "ё", "е")
}

func headingPeriod(line string) string {
	m := slipMonth.FindStringSubmatch(normalized(line))
	if m != nil {
		for i, name := range strings.Fields("январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь") {
			if name == m[1] {
				return fmt.Sprintf("%s-%02d", m[2], i+1)
			}
		}
	}
	return ""
}

// Decimal strings go directly to integer kopecks, including negative corrections.
func kopecks(v string) *int64 {
	m := amountText.FindStringSubmatch(strings.TrimSpace(strings.ReplaceAll(v, "−", "-")))
	if m == nil {
		return nil
	}
	n, err := strconv.ParseInt(m[1]+strings.ReplaceAll(m[2], " ", "")+(m[3] + "00")[:2], 10, 64)
	if err != nil || !validAmount(&n) {
		return nil
	}
	return &n
}

func parsePayslips(data []byte) ([]*pb.ImportPayslipItem, error) {
	var items []*pb.ImportPayslipItem
	var block []sheetRow
	var period, sheet string
	var sheetIndex uint32 = 1
	finish := func() {
		if len(block) == 0 {
			return
		}
		item := &pb.ImportPayslipItem{Sheet: sheet, SheetIndex: sheetIndex, Row: block[0].number, Status: "error"}
		item.Document, item.Problem = parseBlock(period, block)
		items = append(items, item)
		block = nil
	}
	err := readWorkbook(data, func(name string, r sheetRow) error {
		left := normalized(r.values["A"])
		if r.number == 0 || strings.HasPrefix(left, "расчетный листок") {
			finish()
			if r.number == 0 {
				sheetIndex++
			}
			period = headingPeriod(left)
		} else if normalized(r.values["V"]) == "к выплате:" || employeeLine.MatchString(r.values["A"]) && r.values["AF"] != "" && r.values["R"] == "" && r.values["V"] == "" {
			finish()
			sheet = name
			block = []sheetRow{r}
		} else if len(block) > 0 && !strings.HasPrefix(left, "организация: ") {
			block = append(block, r)
		} else if len(block) == 0 && (left == "начислено:" || left == "подразделение:") {
			return badWorkbook
		}
		if len(block) > 1000 || len(items) > 10000 {
			return badWorkbook
		}
		return nil
	})
	if err != nil || len(items) == 0 {
		return nil, badWorkbook
	}
	return items, nil
}

func parseBlock(period string, rows []sheetRow) (*pb.Document, string) {
	h := rows[0].values
	match := employeeLine.FindStringSubmatch(h["A"])
	if match == nil || strings.TrimSpace(match[2]) == "" {
		return nil, "Проверьте ФИО и табельный номер в скобках"
	}
	s := &pb.Payslip{Employee: strings.TrimSpace(match[1]), EmployeeNumber: strings.TrimSpace(match[2]), Payout: kopecks(h["AF"])}
	d := &pb.Document{Period: period, Slip: s}
	// Optional export metadata on the employee header. Never infer chronology
	// from the upload time, filename or editable ZIP timestamps.
	if h["AJ"] != "" || h["AK"] != "" {
		version, err := strconv.ParseUint(h["AK"], 10, 32)
		if err != nil || version == 0 || h["AJ"] == "" || len(h["AJ"]) > 160 {
			return d, "Укажите идентификатор документа в AJ и положительную целую версию в AK"
		}
		d.SourceId = h["AJ"]
		d.SourceVersion = uint32(version)
	}
	s.Formed, s.Updated = h["AL"], h["AM"]
	if !validDate(s.Formed) || !validDate(s.Updated) || s.Updated != "" && s.Updated < s.Formed {
		return d, "Проверьте даты формирования и исправления в AL и AM. Формат ГГГГ-ММ-ДД"
	}
	if !validPeriod(period) {
		return d, "Не найден заголовок с месяцем и годом"
	}
	if s.Payout == nil || normalized(h["V"]) != "к выплате:" {
		return d, "Проверьте сумму к выплате"
	}
	var payment, ended, table bool
	for _, row := range rows[1:] {
		v := row.values
		l, r := normalized(v["A"]), normalized(v["V"])
		fail := func(msg string) (*pb.Document, string) { return d, fmt.Sprintf("Строка %d. %s", row.number, msg) }
		// After the balance only a single optional taxable income line is valid.
		// In particular no later row may replace the assignment or its totals.
		incomeRow := strings.HasPrefix(l, "общий облагаемый доход:")
		if ended && (!incomeRow || s.Income != nil) {
			return fail("Лишняя строка после итога задолженности")
		}
		switch {
		case l == "организация:" && r == "должность:":
			if s.Organization != "" || table {
				return fail("Повторная шапка листка")
			}
			if v["E"] == "" || v["Z"] == "" {
				return fail("Не указана организация или должность")
			}
			s.Organization, d.Job = v["E"], v["Z"]
		case l == "подразделение:" && strings.HasPrefix(r, "оклад"):
			if s.Organization == "" || table || d.Department != "" || v["E"] == "" {
				return fail("Проверьте подразделение и порядок строк шапки")
			}
			d.Department = v["E"]
			s.Salary = kopecks(v["Z"])
			if v["Z"] != "" && s.Salary == nil {
				return fail("Неверный оклад")
			}
		case l == "вид" && r == "вид":
			if table || d.Department == "" || normalized(v["R"]) != "сумма" || normalized(v["AF"]) != "сумма" {
				return fail("Проверьте заголовки таблицы")
			}
			table = true
		case l == "начислено:" && r == "удержано:":
			if !table || s.Add != nil {
				return fail("Проверьте заголовки таблицы")
			}
			s.Add, s.Take = kopecks(v["R"]), kopecks(v["AF"])
			if s.Add == nil || s.Take == nil {
				return fail("Проверьте итоги начислений и удержаний")
			}
		case strings.HasPrefix(l, "долг предприятия на начало") || strings.HasPrefix(l, "долг за предприятием на начало"):
			if !payment {
				return fail("Задолженность указана до раздела выплат")
			}
			s.Before, s.After = kopecks(v["R"]), kopecks(v["AF"])
			if s.Before == nil || s.After == nil || !(strings.HasPrefix(r, "долг предприятия на конец") || strings.HasPrefix(r, "долг за предприятием на конец")) {
				return fail("Проверьте задолженность")
			}
			ended = true
		case incomeRow:
			if !ended || len(v) != 1 {
				return fail("Проверьте положение строки облагаемого дохода")
			}
			_, income, _ := strings.Cut(v["A"], ":")
			s.Income = kopecks(income)
			if s.Income == nil {
				return fail("Проверьте облагаемый доход")
			}
		default:
			if table && s.Add == nil && len(v) == 2 && normalized(v["K"]) == "дни" && normalized(v["M"]) == "часы" {
				continue
			}
			if s.Add == nil || l == "" && r == "" {
				return fail("Неизвестная строка в листке")
			}
			if l != "" || v["R"] != "" {
				a := &pb.Row{Id: fmt.Sprintf("earn-%d", len(s.Earnings)+1), Label: v["A"], Period: v["H"], Amount: kopecks(v["R"]), Paid: v["O"]}
				if a.Label == "" || a.Amount == nil {
					return fail("Проверьте строку начисления")
				}
				if v["K"] != "" {
					days, err := strconv.ParseUint(v["K"], 10, 32)
					if err != nil {
						return fail("Проверьте рабочие дни")
					}
					n := uint32(days)
					a.Days = &n
				}
				if v["M"] != "" {
					hours, err := strconv.ParseFloat(strings.ReplaceAll(v["M"], ",", "."), 64)
					if err != nil || math.IsNaN(hours) || math.IsInf(hours, 0) {
						return fail("Проверьте рабочие часы")
					}
					a.Hours = &hours
				}
				if row.paidUnit != "" {
					n := kopecks(a.Paid)
					if n == nil || row.paidUnit == unsupportedTimeUnit {
						return fail("Проверьте значение и единицу оплаченного времени")
					}
					a.Paid = strings.ReplaceAll(fmt.Sprintf("%.2f", float64(*n)/100), ".", ",") + " " + row.paidUnit
				}
				s.Earnings = append(s.Earnings, a)
			}
			if r == "выплачено:" {
				s.Paid = kopecks(v["AF"])
				if payment || s.Paid == nil {
					return fail("Проверьте итог выплат")
				}
				payment = true
			} else if r != "" || v["AF"] != "" {
				group, prefix := &s.Deductions, "take"
				if payment {
					group, prefix = &s.Payments, "pay"
				}
				b := &pb.Row{Id: fmt.Sprintf("%s-%d", prefix, len(*group)+1), Label: v["V"], Period: v["AC"], Amount: kopecks(v["AF"])}
				if b.Label == "" || b.Amount == nil {
					return fail("Проверьте удержание или выплату")
				}
				*group = append(*group, b)
			}
		}
	}
	if d.Department == "" || d.Job == "" || s.Organization == "" {
		return d, "Не указана организация, должность или подразделение"
	}
	if s.Add == nil || s.Take == nil || s.Paid == nil || !ended {
		return d, "Неполный листок. Проверьте разделы и задолженность"
	}
	for _, group := range []struct {
		name  string
		total int64
		lines []*pb.Row
	}{
		{"начислений", *s.Add, s.Earnings}, {"удержаний", *s.Take, s.Deductions}, {"выплат", *s.Paid, s.Payments},
	} {
		var sum int64
		for _, line := range group.lines {
			sum += *line.Amount
		}
		if sum != group.total {
			return d, "Сумма строк " + group.name + " не совпадает с итогом"
		}
	}
	// The report may already include the salary transfer in Payments.
	// Use the explicit closing employer debt for the portal's unpaid balance.
	s.Due = s.After
	return d, ""
}
