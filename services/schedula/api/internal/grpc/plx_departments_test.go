package grpc_test

import (
	"strings"
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	mdm "fesmu/contract/mdm/enum"
	rpc "fesmu/contract/schedula/service"
)

func TestPLXDepartments(t *testing.T) {
	f := newWorkloadFixture(t)
	ctx := t.Context()
	save := func(m *rpc.PlxDepartmentMapping, remove bool, code connect.Code) *rpc.PlxDepartmentMapping {
		t.Helper()
		out, err := f.PlxDepartmentSave(ctx, signed(&rpc.PlxDepartmentSaveRequest{Mapping: m, Remove: remove}, f.as("admin")))
		if code != 0 {
			if connect.CodeOf(err) != code {
				t.Fatalf("save %v, remove %t: got %v, want %v", m, remove, err, code)
			}
			return nil
		}
		if err != nil {
			t.Fatal(err)
		}
		return out.Msg.Mapping
	}
	fetch := func(user string) []*rpc.PlxDepartmentMapping {
		t.Helper()
		out, err := f.CoursePlanFetch(ctx, signed(&rpc.CoursePlanFetchRequest{TermId: "another-year"}, f.as(user)))
		if err != nil {
			t.Fatal(err)
		}
		return out.Msg.PlxDepartments
	}
	const oncology = int32(mdm.UserEmployeeDepartment_USER_EMPLOYEE_DEPARTMENT_KAFEDRA_ONKOLOGII)
	for _, invalid := range []*rpc.PlxDepartmentMapping{
		nil, {Name: "  ", DepartmentId: oncology}, {Name: "Кафедра", DepartmentId: 1},
		{Name: "Кафедра", DepartmentId: oncology, Revision: -1},
		{Name: "Кафедра", DepartmentId: oncology, Abbreviation: strings.Repeat("Я", 129)},
	} {
		save(invalid, false, connect.CodeInvalidArgument)
	}
	m := &rpc.PlxDepartmentMapping{Number: "48", Abbreviation: "ОСК", Name: "Онкология с курсом", DepartmentId: oncology}
	save(m, true, connect.CodeInvalidArgument)
	first := save(m, false, 0)
	if first.GetRevision() < 1 || first.Name != m.Name || first.Number != m.Number || first.Abbreviation != m.Abbreviation || first.DepartmentId != oncology {
		t.Fatalf("created mapping: %v", first)
	}
	if rows := fetch("admin"); len(rows) != 1 || !proto.Equal(rows[0], first) {
		t.Fatalf("global mapping: %v", rows)
	}
	if rows := fetch("scheduler"); len(rows) != 0 {
		t.Fatalf("mappings exposed to a scheduler: %v", rows)
	}
	for _, user := range []string{"student", "teacher", "scheduler", "catalog-editor"} {
		for _, remove := range []bool{false, true} {
			_, err := f.PlxDepartmentSave(ctx, signed(&rpc.PlxDepartmentSaveRequest{Mapping: first, Remove: remove}, f.as(user)))
			if connect.CodeOf(err) != connect.CodePermissionDenied {
				t.Fatalf("write as %s, remove %t: %v", user, remove, err)
			}
		}
	}
	edit := &rpc.PlxDepartmentMapping{Number: " 48 ", Abbreviation: "оск", Name: " ОНКОЛОГИЯ  с\tкурсом ", DepartmentId: plannerDepartment}
	save(edit, false, connect.CodeFailedPrecondition)
	edit.Revision = first.Revision
	second := save(edit, false, 0)
	if second.GetRevision() <= first.Revision || second.DepartmentId != plannerDepartment || second.Name != first.Name {
		t.Fatalf("updated mapping: %v", second)
	}
	save(first, false, connect.CodeFailedPrecondition)
	save(first, true, connect.CodeFailedPrecondition)
	if removed := save(second, true, 0); removed != nil || len(fetch("admin")) != 0 {
		t.Fatalf("remove mapping: %v", removed)
	}
	third := save(m, false, 0)
	if third.GetRevision() <= second.Revision {
		t.Fatalf("reused revision: %v", third)
	}
	save(second, true, connect.CodeFailedPrecondition)
	save(&rpc.PlxDepartmentMapping{Name: "Учёная кафедра", DepartmentId: oncology}, false, 0)
	save(&rpc.PlxDepartmentMapping{Name: "Ученая кафедра", DepartmentId: oncology}, false, connect.CodeFailedPrecondition)
	save(&rpc.PlxDepartmentMapping{Number: m.Number, Abbreviation: m.Abbreviation, Name: "Другое название", DepartmentId: oncology}, false, 0)
	if rows := fetch("admin"); len(rows) != 3 {
		t.Fatalf("distinct PLX source names: %v", rows)
	}
}
