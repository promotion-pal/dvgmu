package salaria

import (
	"encoding/xml"
	"strings"
	"testing"
)

func TestImportStructuralValidation(t *testing.T) {
	block := importBlock(3, "Соколова Анна (001)", "100,25")
	var rows []sheetRow
	if err := readWorkbook(importBook(t, block), func(_ string, r sheetRow) error {
		if r.number > 0 {
			rows = append(rows, r)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	department := sheetRow{number: 12, values: map[string]string{"A": "Подразделение:", "E": "Другой отдел", "V": "Оклад (тариф):", "Z": "2000"}}
	balance := sheetRow{number: 12, values: map[string]string{"A": "Долг предприятия на начало", "R": "0", "V": "Долг предприятия на конец", "AF": "500"}}
	income := sheetRow{number: 13, values: map[string]string{"A": "Общий облагаемый доход: 500"}}
	if _, issue := parseBlock("2026-12", append(rows, income)); issue != "" {
		t.Fatal(issue)
	}
	for _, tc := range []struct {
		index  int
		insert []sheetRow
	}{
		{3, []sheetRow{department}},
		{4, []sheetRow{rows[3]}},
		{6, []sheetRow{balance}},
		{6, []sheetRow{income}},
		{len(rows), []sheetRow{department}},
		{len(rows), []sheetRow{balance}},
		{len(rows), []sheetRow{income, income}},
	} {
		corrupt := append([]sheetRow{}, rows[:tc.index]...)
		corrupt = append(corrupt, tc.insert...)
		corrupt = append(corrupt, rows[tc.index:]...)
		if _, issue := parseBlock("2026-12", corrupt); issue == "" {
			t.Fatalf("unexpected row accepted at %d: %+v", tc.index, tc.insert)
		}
	}
	body := strings.Replace(block, `r="R8"`, `r="R9"`, 1)
	if _, err := parsePayslips(importBook(t, importHeading+body)); err == nil {
		t.Fatal("accepted a conflicting cell coordinate")
	}
}

func TestImportPaidTimeStyle(t *testing.T) {
	const styles = `<styleSheet><numFmts>
<numFmt numFmtId="51" formatCode='0.00" дн."'/>
<numFmt numFmtId="172" formatCode='0.00" ч."'/>
<numFmt numFmtId="173" formatCode='0.00" км"'/>
</numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="51"/><xf numFmtId="172"/><xf numFmtId="173"/></cellXfs></styleSheet>`
	var w workbook
	if err := w.readTimeStyles(xml.NewDecoder(strings.NewReader(styles))); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ style, want string }{
		{"0", "22"},
		{"1", "22,00 дн."},
		{"2", "22,00 ч."},
		{"3", ""},
	} {
		body := strings.Replace(importBlock(3, "Соколова Анна (001)", "100,25"),
			`r="O8" t="inlineStr"><is><t>22</t></is>`, `r="O8" t="n" s="`+tc.style+`"><v>22</v>`, 1)
		w.textLeft = 1 << 20
		var rows []sheetRow
		dec := xml.NewDecoder(strings.NewReader("<sheetData>" + body + "</sheetData>"))
		if err := w.rows(dec, func(row sheetRow) error {
			rows = append(rows, row)
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		d, issue := parseBlock("2026-12", rows)
		if tc.want == "" {
			if issue == "" {
				t.Fatal("unsupported paid time unit accepted")
			}
		} else if issue != "" || d.Slip.Earnings[0].Paid != tc.want {
			t.Fatalf("style %s did not yield %q: %s", tc.style, tc.want, issue)
		}
	}
}
