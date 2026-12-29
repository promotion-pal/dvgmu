package salaria

import (
	"archive/zip"
	"bytes"
	"context"
	"fmt"
	"os"
	"strings"
	"testing"

	"connectrpc.com/connect"
	pb "fesmu/contract/fesmu/salaria/v1"
	mdm "fesmu/contract/mdm/service"
	"google.golang.org/protobuf/proto"
)

func TestImportSample(t *testing.T) {
	file := os.Getenv("SALARIA_SAMPLE")
	if file == "" {
		t.Skip("optional reference export")
	}
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	items, err := parsePayslips(data)
	if err != nil || len(items) != 1 {
		t.Fatal("expected one reference document", err)
	}
	item := items[0]
	if item.Problem != "" {
		t.Fatal(item.Problem)
	}
	d := item.Document
	s := d.Slip
	if item.Row != 3 || d.Period != "2026-12" || s.EmployeeNumber != "90001" || s.GetSalary() != 1500000 ||
		s.GetPayout() != 5330040 || s.GetAdd() != 9000080 || s.GetTake() != 1170000 || s.GetPaid() != 7830080 ||
		s.GetIncome() != 54000080 || s.Due == nil || *s.Due != 0 || len(s.Earnings) != 5 ||
		s.Earnings[0].GetHours() != 176 || s.Earnings[0].GetDays() != 22 || len(s.Deductions) != 1 || len(s.Payments) != 4 {
		t.Fatal("reference fields differ")
	}
}

func importBook(t *testing.T, sheets ...string) []byte {
	t.Helper()
	var buf bytes.Buffer
	writer := zip.NewWriter(&buf)
	write := func(name, value string) {
		f, err := writer.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = f.Write([]byte(value)); err != nil {
			t.Fatal(err)
		}
	}
	book, links := "<workbook><sheets>", "<Relationships>"
	for n, body := range sheets {
		file := fmt.Sprintf("worksheets/sheet%d.xml", n+1)
		book += fmt.Sprintf(`<sheet id="s%d" name="Лист %d"/>`, n, n+1)
		links += fmt.Sprintf(`<Relationship Id="s%d" Target="%s"/>`, n, file)
		write("xl/"+file, "<worksheet><sheetData>"+body+"</sheetData></worksheet>")
	}
	write("xl/workbook.xml", book+"</sheets></workbook>")
	write("xl/_rels/workbook.xml.rels", links+"</Relationships>")
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

const importHeading = `<row r="1"><c r="A1" t="inlineStr"><is><t>РАСЧЁТНЫЙ ЛИСТОК ЗА ДЕКАБРЬ 2026</t></is></c></row>`

func importBlock(first int, person, total string) string {
	var out strings.Builder
	for i, cols := range [][]string{
		{"A", person, "V", "К выплате:", "AF", "80,25"},
		{"A", "Организация:", "E", "Учебный вуз", "V", "Должность:", "Z", "Оператор"},
		{"A", "Подразделение:", "E", "Сектор", "V", "Оклад (тариф):", "Z", "1 000,40"},
		{"A", "Вид", "R", "Сумма", "V", "Вид", "AF", "Сумма"},
		{"A", "Начислено:", "R", total, "V", "Удержано:", "AF", "20"},
		{"A", "Оклад", "K", "22", "M", "176", "O", "22", "R", "100.25", "V", "НДФЛ", "AF", "20"},
		{"V", "Выплачено:", "AF", "80,25"},
		{"V", "Банк", "AC", "дек. 2026", "AF", "80.25"},
		{"A", "Долг предприятия на начало", "R", "0", "V", "Долг предприятия на конец", "AF", "0"},
	} {
		fmt.Fprintf(&out, `<row r="%d">`, first+i)
		for j := 0; j < len(cols); j += 2 {
			fmt.Fprintf(&out, `<c r="%s%d" t="inlineStr"><is><t>%s</t></is></c>`, cols[j], first+i, cols[j+1])
		}
		out.WriteString("</row>")
	}
	return out.String()
}

func TestImportBlocks(t *testing.T) {
	a := importBlock(3, "Соколова Анна (001)", "100,25")
	bad := importBlock(20, "Орлов Илья (002)", "100,20")
	items, err := parsePayslips(importBook(t, importHeading+a+bad, a))
	if err != nil || len(items) != 3 || items[0].Problem != "" || items[1].Row != 20 || !strings.Contains(items[1].Problem, "начислений") || items[2].Problem == "" {
		t.Fatal("wrong block boundaries or validation", err)
	}
	if items[0].Document.Slip.GetSalary() != 100040 || items[0].Document.Slip.EmployeeNumber != "001" {
		t.Fatal("precision or leading zero lost")
	}
	for _, bad := range [][]byte{[]byte("not excel"), importBook(t, importHeading), importBook(t, importHeading+strings.Replace(a, "<is>", "<f>1</f><is>", 1))} {
		if _, err = parsePayslips(bad); err == nil {
			t.Fatal("accepted invalid workbook")
		}
	}
}

func TestImportFlow(t *testing.T) {
	db := database(t)
	m := testModule(db)
	m.writer = db
	m.resolve = func(_ context.Context, numbers []string) ([]*mdm.PayrollAssignment, error) {
		list := []*mdm.PayrollAssignment{
			{EmployeeId: 101, EmployeeNumber: "001", UserUuid: "00000000-0000-4000-8000-000000000001", FullName: "Соколова Анна", Organization: "Учебный вуз", DepartmentId: 17, Department: "Сектор", Position: "Оператор", SoleInDepartment: true},
			{EmployeeId: 102, EmployeeNumber: "002", UserUuid: "00000000-0000-4000-8000-000000000002", FullName: "Орлов Илья", Organization: "Учебный вуз", DepartmentId: 70, Department: "Сектор", Position: "Оператор", SoleInDepartment: true},
		}
		if len(numbers) == 1 {
			return list[:1], nil
		}
		return list, nil
	}
	_, err := db.Exec(`INSERT INTO protected_access_groups(id,name,scope,reason) VALUES ('00000000-0000-4000-8000-000000000033','Бухгалтерия','payslip_import','Тест');
 INSERT INTO protected_access_members SELECT id,'00000000-0000-4000-8000-000000000004' FROM protected_access_groups;
 INSERT INTO protected_access_rights SELECT id,'payslip_import','nursing' FROM protected_access_groups;
 INSERT INTO expected_payroll_periods VALUES ('nursing','2026-12');
 INSERT INTO expected_payroll_documents VALUES ('expected','nursing','2026-12','person-a','main');`)
	if err != nil {
		t.Fatal(err)
	}
	a := versionedBlock(importBlock(3, "Соколова Анна (001)", "100,25"), "source-1", 1)
	b := importBlock(20, "Орлов Илья (002)", "100,25")
	data := importBook(t, importHeading+a+b, importHeading+a)
	run := func(actor int, book []byte, token string, want connect.Code) *pb.ImportPayslipsResponse {
		t.Helper()
		res, err := m.ImportPayslips(profile(actor), connect.NewRequest(&pb.ImportPayslipsRequest{Workbook: book, Confirmation: token}))
		if want != 0 {
			code(t, err, want)
			return nil
		}
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg
	}
	for _, actor := range []int{1, 3, 5, 7} {
		run(actor, data, "", connect.CodePermissionDenied)
	}
	preview := run(4, data, "", 0)
	if preview.Confirmation == "" || preview.Items[0].Status != "new" || preview.Items[1].Status != "error" || preview.Items[2].Status != "duplicate" {
		t.Fatal("unexpected preview")
	}
	if _, err = db.Exec(`INSERT INTO protected_access_rights SELECT id,'payslip_import','it' FROM protected_access_groups`); err != nil {
		t.Fatal(err)
	}
	run(4, data, preview.Confirmation, connect.CodeFailedPrecondition)
	preview = run(4, data, "", 0)
	var count int
	if err = db.QueryRow("SELECT count(*) FROM revisions").Scan(&count); err != nil || count != 0 {
		t.Fatal("preview published data")
	}
	result := run(4, data, preview.Confirmation, 0)
	if !result.Committed || result.Items[0].Document.Id != "expected" || result.Items[1].Status != "published" {
		t.Fatal("publication failed")
	}
	if run(4, data, "", 0).Confirmation != "" {
		t.Fatal("duplicate published")
	}
	for _, id := range []int{1, 2} {
		month, err := m.Month(profile(id), connect.NewRequest(&pb.MonthRequest{Period: "2026-12"}))
		if err != nil || len(month.Msg.Documents) != 1 || month.Msg.Documents[0].Slip.EmployeeNumber != fmt.Sprintf("%03d", id) {
			t.Fatal("ownership", err)
		}
	}
	summary, err := m.PayrollSummaryFetch(profile(7), connect.NewRequest(&pb.PayrollSummaryRequest{Period: "2026-12"}))
	if err != nil || summary.Msg.GetAdd() != 20050 || summary.Msg.GetEmployees() != 2 || summary.Msg.GetDue() != 0 {
		t.Fatal("summary", err)
	}
	update := strings.Replace(a, "1 000,40", "1 200,40", 1)
	conflict := run(4, importBook(t, importHeading+a, importHeading+update), "", 0)
	if conflict.Confirmation != "" || conflict.Items[0].Problem == "" || conflict.Items[1].Problem == "" {
		t.Fatal("conflicting revisions")
	}
	if blocked := run(4, importBook(t, importHeading+update), "", 0); blocked.Confirmation != "" || blocked.Items[0].Problem == "" {
		t.Fatal("same version changed amounts")
	}
	update = strings.Replace(update, `r="AK3" t="inlineStr"><is><t>1`, `r="AK3" t="inlineStr"><is><t>2`, 1)
	next := importBook(t, importHeading+update)
	version := run(4, next, "", 0)
	if version.Items[0].Status != "revision" || version.Items[0].Document.Version != 2 {
		t.Fatal("wrong version")
	}
	run(4, next, version.Confirmation, 0)
	if run(4, data, "", 0).Confirmation != "" {
		t.Fatal("old version replay")
	}
	if err = db.QueryRow("SELECT count(*) FROM audit WHERE action='payslip_import'").Scan(&count); err != nil || count != 3 {
		t.Fatal("publication audit missing")
	}
}

func TestImportMDMConcurrentPosts(t *testing.T) {
	db := database(t)
	m := testModule(db)
	m.writer = db
	_, err := db.Exec(`INSERT INTO protected_access_groups(id,name,scope,reason) VALUES ('00000000-0000-4000-8000-000000000033','Бухгалтерия','payslip_import','Тест');
 INSERT INTO protected_access_members SELECT id,'00000000-0000-4000-8000-000000000004' FROM protected_access_groups;
 INSERT INTO protected_access_rights SELECT id,'payslip_import','it' FROM protected_access_groups;`)
	if err != nil {
		t.Fatal(err)
	}
	const owner = "00000000-0000-4000-8000-000000000055"
	post := func(id int64, number, job string) *mdm.PayrollAssignment {
		return &mdm.PayrollAssignment{EmployeeId: id, EmployeeNumber: number, UserUuid: owner, FullName: "Иванов Илья", Organization: "Учебный вуз", DepartmentId: 70, Department: "Сектор", Position: job}
	}
	rows := []*mdm.PayrollAssignment{post(51, "005", "Оператор"), post(52, "005", "Инженер"), post(53, "006", "Ассистент")}
	m.resolve = func(_ context.Context, n []string) ([]*mdm.PayrollAssignment, error) {
		if len(n) != 2 {
			t.Fatal("expected a batch of distinct numbers")
		}
		return rows, nil
	}
	a := importBlock(3, "Иванов Илья (005)", "100,25")
	b := strings.Replace(importBlock(15, "Иванов Илья (005)", "100,25"), "Оператор", "Инженер", 1)
	c := strings.Replace(importBlock(27, "Иванов Илья (006)", "100,25"), "Оператор", "Ассистент", 1)
	book := importBook(t, importHeading+a+b+c)
	run := func(token string, want connect.Code) *pb.ImportPayslipsResponse {
		t.Helper()
		res, err := m.ImportPayslips(profile(4), connect.NewRequest(&pb.ImportPayslipsRequest{Workbook: book, Confirmation: token}))
		if want != 0 {
			code(t, err, want)
			return nil
		}
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg
	}
	checkCount := func(n int) {
		t.Helper()
		var count int
		if err := db.QueryRow("SELECT count(*) FROM mappings WHERE owner=$1", owner).Scan(&count); err != nil || count != n {
			t.Fatal("unexpected mapping count", count, err)
		}
	}
	preview := run("", 0)
	if preview.Confirmation == "" || len(preview.Items) != 3 {
		t.Fatal("expected three posts")
	}
	checkCount(0)
	rows[0].EmployeeId = 54
	run(preview.Confirmation, connect.CodeFailedPrecondition)
	rows[0].EmployeeId = 51
	other := post(100, "005", "Другая должность")
	other.UserUuid = "00000000-0000-4000-8000-000000000056"
	rows = append(rows, other)
	ambiguous := run("", 0)
	if ambiguous.Items[0].Status != "error" || ambiguous.Items[1].Status != "error" || ambiguous.Items[2].Status != "new" {
		t.Fatal("ambiguous number reused")
	}
	rows = rows[:3]
	rows = append(rows, post(999, "005", "Оператор"))
	if run("", 0).Items[0].Status != "error" {
		t.Fatal("ambiguous appointment accepted")
	}
	rows = rows[:3]
	checkCount(0)
	if !run(preview.Confirmation, 0).Committed {
		t.Fatal("cannot publish")
	}
	checkCount(3)
	if run("", 0).Confirmation != "" {
		t.Fatal("duplicate")
	}
	month, err := m.Month(profile(55), connect.NewRequest(&pb.MonthRequest{Period: "2026-12"}))
	if err != nil || len(month.Msg.Documents) != 3 {
		t.Fatal("not all jobs reached owner", err)
	}
	summary, err := m.PayrollSummaryFetch(profile(7), connect.NewRequest(&pb.PayrollSummaryRequest{Period: "2026-12"}))
	if err != nil || summary.Msg.GetEmployees() != 1 || summary.Msg.GetAdd() != 30075 {
		t.Fatal("incorrect headcount or total", err)
	}
	rows = nil
	if run("", 0).Confirmation != "" {
		t.Fatal("local mappings overrode MDM")
	}
}

func versionedBlock(block, id string, version int) string {
	return strings.Replace(block, "</row>", fmt.Sprintf(`<c r="AJ3" t="inlineStr"><is><t>%s</t></is></c><c r="AK3" t="inlineStr"><is><t>%d</t></is></c></row>`, id, version), 1)
}

func TestImportHistoryAndSourceOrder(t *testing.T) {
	db := database(t)
	m := testModule(db)
	m.writer = db
	_, err := db.Exec(`INSERT INTO protected_access_groups(id,name,scope,reason) VALUES ('00000000-0000-4000-8000-000000000033','Бухгалтерия','payslip_import','Тест');
 INSERT INTO protected_access_members SELECT id,'00000000-0000-4000-8000-000000000004' FROM protected_access_groups;
 INSERT INTO protected_access_rights SELECT g.id,'payslip_import',u.id FROM protected_access_groups g CROSS JOIN units u WHERE NOT u.example_only;`)
	if err != nil {
		t.Fatal(err)
	}
	post := &mdm.PayrollAssignment{EmployeeId: 101, EmployeeNumber: "001", UserUuid: "00000000-0000-4000-8000-000000000001", FullName: "Соколова Анна", Organization: "Учебный вуз", DepartmentId: 17, Department: "Сектор", Position: "Оператор", SoleInDepartment: true}
	m.resolve = func(context.Context, []string) ([]*mdm.PayrollAssignment, error) {
		return []*mdm.PayrollAssignment{post}, nil
	}
	check := func(body string, commit bool) *pb.ImportPayslipsResponse {
		t.Helper()
		req := connect.NewRequest(&pb.ImportPayslipsRequest{Workbook: importBook(t, importHeading+body)})
		res, err := m.ImportPayslips(profile(4), req)
		if err != nil {
			t.Fatal(err)
		}
		if commit {
			if res.Msg.Confirmation == "" {
				t.Fatal(res.Msg.Items[0].Problem)
			}
			req.Msg.Confirmation = res.Msg.Confirmation
			res, err = m.ImportPayslips(profile(4), req)
			if err != nil || !res.Msg.Committed {
				t.Fatal("commit failed", err)
			}
		} else if res.Msg.Confirmation != "" {
			t.Fatal("allowed unsafe revision")
		}
		return res.Msg
	}
	a := importBlock(3, "Соколова Анна (001)", "100,25")
	bad := importBlock(16, "Неизвестный Андрей (002)", "100,25")
	check(a+bad, true)
	history := func(actor int) []*pb.ImportRecord {
		res, err := m.ImportHistory(profile(actor), connect.NewRequest(&pb.LogRequest{}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Records
	}
	logs := history(4)
	if len(logs) != 2 || logs[1].Status != "error" || logs[1].SheetIndex != 1 || logs[1].Row != 16 || logs[1].Batch != logs[0].Batch || logs[1].DocumentId != "" || strings.Contains(logs[1].Problem, "Андрей") {
		t.Fatal("missing or unsafe mixed journal")
	}
	if scoped := history(3); len(scoped) != 1 || scoped[0].Status != "published" {
		t.Fatal("unscoped error visible to monitor")
	}
	_, err = m.ImportHistory(profile(1), connect.NewRequest(&pb.LogRequest{}))
	code(t, err, connect.CodePermissionDenied)
	_, err = m.ImportPayslips(profile(4), connect.NewRequest(&pb.ImportPayslipsRequest{Workbook: []byte("bad file")}))
	code(t, err, connect.CodeInvalidArgument)
	if h := history(4); len(h) != 3 || h[0].Status != "error" || h[0].Row != 0 {
		t.Fatal("invalid workbook not recorded")
	}
	stored := m.resolve
	m.resolve = func(context.Context, []string) ([]*mdm.PayrollAssignment, error) { return nil, unavailable }
	_, err = m.ImportPayslips(profile(4), connect.NewRequest(&pb.ImportPayslipsRequest{Workbook: importBook(t, importHeading+a)}))
	code(t, err, connect.CodeUnavailable)
	if log := history(4); !strings.Contains(log[0].Problem, "MDM") {
		t.Fatal("lookup failure not recorded")
	}
	m.resolve = stored
	change := strings.Replace(a, "1 000,40", "1 300,00", 1)
	check(change, false)
	check(versionedBlock(change, "doc", 2), false)
	check(versionedBlock(a, "doc", 1), true)
	check(versionedBlock(change, "doc", 3), true)
	unseen := strings.Replace(a, "1 000,40", "1 100,00", 1)
	for _, file := range []string{unseen, versionedBlock(unseen, "doc", 2), versionedBlock(unseen, "doc", 3), versionedBlock(unseen, "wrong", 4)} {
		if item := check(file, false).Items[0]; item.Status != "error" || item.Problem == "" {
			t.Fatal("unconfirmed chronology")
		}
	}
	if item := check(versionedBlock(change, "doc", 3), false).Items[0]; item.Status != "duplicate" {
		t.Fatal("duplicate not recognized")
	}
	am := strings.Replace(versionedBlock(change, "doc", 3), "</row>", `<c r="AM3" t="inlineStr"><is><t>2026-12-29</t></is></c></row>`, 1)
	if item := check(am, false).Items[0]; item.Status != "error" {
		t.Fatal("conflicting source dates treated as identical")
	}
	post.FirstPeriod = "2027-01"
	if item := check(versionedBlock(unseen, "doc", 4), false).Items[0]; !strings.Contains(item.Problem, "не действует") {
		t.Fatal("future post accepted")
	}
	post.FirstPeriod = "2025-01"
	post.LastPeriod = "2026-11"
	check(versionedBlock(unseen, "doc", 4), false)
	month, err := m.Month(profile(1), connect.NewRequest(&pb.MonthRequest{Period: "2026-12"}))
	if err != nil || len(month.Msg.Documents) != 1 || month.Msg.Documents[0].SourceVersion != 3 || month.Msg.Documents[0].Slip.GetSalary() != 130000 {
		t.Fatal("stale upload replaced the actual document", err)
	}
	summary, err := m.PayrollSummaryFetch(profile(7), connect.NewRequest(&pb.PayrollSummaryRequest{Period: "2026-12"}))
	if err != nil || summary.Msg.GetPayout() != 8025 || summary.Msg.GetDue() != 0 {
		t.Fatal("payout not separate from closing debt", err)
	}
}

func TestImportLegacyConcurrentAppointments(t *testing.T) {
	db := database(t)
	m := testModule(db)
	m.writer = db
	_, err := db.Exec(`INSERT INTO protected_access_groups(id,name,scope,reason) VALUES ('00000000-0000-4000-8000-000000000033','Бухгалтерия','payslip_import','Тест');
 INSERT INTO protected_access_members SELECT id,'00000000-0000-4000-8000-000000000004' FROM protected_access_groups;
 INSERT INTO protected_access_rights SELECT id,'payslip_import','it' FROM protected_access_groups;`)
	if err != nil {
		t.Fatal(err)
	}
	post := &mdm.PayrollAssignment{EmployeeId: 103, EmployeeNumber: "00001", UserUuid: "00000000-0000-4000-8000-000000000002", FullName: "Орлов Илья", Organization: "Учебный вуз", DepartmentId: 70, Department: "Сектор", Position: "Оператор"}
	other := proto.CloneOf(post)
	other.Position = "Инженер"
	other.EmployeeId = 104
	m.resolve = func(context.Context, []string) ([]*mdm.PayrollAssignment, error) {
		return []*mdm.PayrollAssignment{post, other}, nil
	}
	book := importBook(t, importHeading+importBlock(3, "Орлов Илья (00001)", "100,25")+strings.Replace(importBlock(16, "Орлов Илья (00001)", "100,25"), "Оператор", "Инженер", 1))
	run := func(token string) *pb.ImportPayslipsResponse {
		res, err := m.ImportPayslips(profile(4), connect.NewRequest(&pb.ImportPayslipsRequest{Workbook: book, Confirmation: token}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg
	}
	other.Position = "Оператор"
	other.LegacyAssignment = "missing"
	if r := run(""); r.Confirmation != "" {
		t.Fatal("unresolved assignment made a namesake look unique")
	}
	other.LegacyAssignment = ""
	other.Position = "Инженер"
	if p := run(""); p.Items[0].Status != "new" || p.Items[1].Status != "new" {
		t.Fatal("empty old mapping blocked both posts")
	}
	_, err = db.Exec(`INSERT INTO expected_payroll_periods VALUES ('it','2026-12'); INSERT INTO expected_payroll_documents VALUES('old','it','2026-12','person-b','main')`)
	if err != nil {
		t.Fatal(err)
	}
	if run("").Confirmation != "" {
		t.Fatal("silently reused an ambiguous historical assignment")
	}
	other.LegacyAssignment = "main"
	other.EmployeeNumber = "00002"
	single := book
	book = importBook(t, importHeading+importBlock(3, "Орлов Илья (00001)", "100,25"))
	if r := run(""); r.Confirmation == "" || r.Items[0].Document.Id == "old" {
		t.Fatal("absent sibling changed the association")
	}
	book = single
	other.EmployeeNumber = "00001"
	p := run("")
	if p.Confirmation == "" || p.Items[1].Document.Id != "old" || p.Items[0].Document.Id == "old" {
		t.Fatal("trusted HR binding not applied")
	}
	if !run(p.Confirmation).Committed || run("").Confirmation != "" {
		t.Fatal("legacy stream failed to bind")
	}
}

func TestImportSourceMetadata(t *testing.T) {
	block := versionedBlock(importBlock(3, "Соколова Анна (001)", "100,25"), "payslip-90", 8)
	withDates := strings.Replace(block, "</row>", `<c r="AL3" t="inlineStr"><is><t>2026-12-05</t></is></c><c r="AM3" t="inlineStr"><is><t>2026-12-20</t></is></c></row>`, 1)
	parse := func(header string) *pb.ImportPayslipItem {
		res, err := parsePayslips(importBook(t, importHeading+header))
		if err != nil || len(res) != 1 {
			t.Fatal(err)
		}
		return res[0]
	}
	item := parse(withDates)
	if item.Problem != "" || item.Document.SourceVersion != 8 || item.Document.SourceId != "payslip-90" || item.Document.Slip.Formed != "2026-12-05" || item.Document.Slip.Updated != "2026-12-20" {
		t.Fatal("source metadata lost")
	}
	for _, bad := range []string{"2026-12-01", "2026-13-01", "вчера"} {
		if parse(strings.Replace(withDates, "2026-12-20", bad, 1)).Problem == "" {
			t.Fatal("accepted invalid source date")
		}
	}
	if parse(strings.Replace(block, "payslip-90", "", 1)).Problem == "" {
		t.Fatal("accepted version without identity")
	}
}

func TestImportReferenceTotals(t *testing.T) {
	file := os.Getenv("SALARIA_SAMPLE")
	if file == "" {
		t.Skip("optional reference export")
	}
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	db := database(t)
	m := testModule(db)
	m.writer = db
	_, err = db.Exec(`INSERT INTO protected_access_groups(id,name,scope,reason) VALUES ('00000000-0000-4000-8000-000000000033','Бухгалтерия','payslip_import','Тест');
 INSERT INTO protected_access_members SELECT id,'00000000-0000-4000-8000-000000000004' FROM protected_access_groups;
 INSERT INTO protected_access_rights SELECT id,'payslip_import','it' FROM protected_access_groups;`)
	if err != nil {
		t.Fatal(err)
	}
	m.resolve = func(context.Context, []string) ([]*mdm.PayrollAssignment, error) {
		return []*mdm.PayrollAssignment{{EmployeeId: 101, EmployeeNumber: "90001", UserUuid: "00000000-0000-4000-8000-000000000055", FullName: "Иванов Иван Иванович", Organization: "ФГБОУ ВО УЧЕБНЫЙ УНИВЕРСИТЕТ", DepartmentId: 70, Department: "отдел информационных технологий", Position: "специалист по сопровождению информационных систем", SoleInDepartment: true}}, nil
	}
	req := connect.NewRequest(&pb.ImportPayslipsRequest{Workbook: data})
	pre, err := m.ImportPayslips(profile(4), req)
	if err != nil || pre.Msg.Confirmation == "" {
		t.Fatal("preview", err)
	}
	req.Msg.Confirmation = pre.Msg.Confirmation
	result, err := m.ImportPayslips(profile(4), req)
	if err != nil || !result.Msg.Committed {
		t.Fatal("commit", err)
	}
	summary, err := m.PayrollSummaryFetch(profile(7), connect.NewRequest(&pb.PayrollSummaryRequest{Period: "2026-12"}))
	if err != nil || summary.Msg.GetPayout() != 5330040 || summary.Msg.Due == nil || summary.Msg.GetDue() != 0 || summary.Msg.GetAdd() != 9000080 || summary.Msg.GetEmployees() != 1 {
		t.Fatal("reference totals", err)
	}
}

func TestImportHistoricalMismatchAndCorrection(t *testing.T) {
	prior := &pb.Document{Department: "Сектор", Job: "Оператор", Slip: &pb.Payslip{EmployeeNumber: "001", Payout: proto.Int64(100), Payments: []*pb.Row{{Label: "Банк"}}}}
	post := &mdm.PayrollAssignment{SoleInDepartment: true, Department: "Сектор", Position: "Оператор", EmployeeNumber: "002"}
	if singleLegacyMatch([]appointment{{}}, prior, post) {
		t.Fatal("new employee number inherited contradictory history")
	}
	wire, err := proto.Marshal(prior)
	if err != nil {
		t.Fatal(err)
	}
	current := proto.CloneOf(prior)
	current.Slip.Payments[0].Label = "Банк 2"
	current.Slip.Payout = proto.Int64(200)
	if corrected, err := hasCorrection(wire, current); err != nil || !corrected {
		t.Fatal("payment details hid corrected payout", err)
	}
}
