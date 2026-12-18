package service

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	mdm "fesmu/contract/mdm/entity"
	api "fesmu/contract/tasks/service"
	"google.golang.org/protobuf/types/known/structpb"
	"google.golang.org/protobuf/types/known/timestamppb"
)

func TestContextValues(t *testing.T) {
	zone := time.FixedZone("VLAT", 10*60*60)
	profile := &mdm.UserFull{User: &mdm.User{LastName: "Ким", FirstName: "алёна", Birthday: timestamppb.New(time.Date(2001, 9, 1, 0, 0, 0, 0, time.UTC))}}
	now := time.Date(2026, 8, 31, 23, 59, 0, 0, zone)
	v := contextValues(now, profile, map[string]string{"employee.first_name": "Михаил", "employee.last_name": "Иванов", "employee.patronymic": "Львович", "order.copies": "2", "registry.number": "76", "system.year": "подмена", "student.group": "подмена"})
	for key, want := range map[string]string{"computed.full_name": "Ким алёна", "computed.student_initials": "Ким А.", "computed.employee_initials": "Иванов М. Л.", "computed.age": "24", "system.date": "31.08.2026", "system.time": "23:59", "system.year": "2026", "system.academic_year": "2025/2026", "order.copies": "2", "registry.number": "76", "student.group": ""} {
		if v[key] != want {
			t.Errorf("%s = %q, want %q", key, v[key], want)
		}
	}
	next := contextValues(now.Add(time.Minute), profile, nil)
	if next["computed.age"] != "25" || next["system.academic_year"] != "2026/2027" || next["system.date"] != "01.09.2026" {
		t.Fatal(next)
	}
	profile.User.Birthday = nil
	if v := contextValues(now, profile, nil); v["computed.age"] != "" {
		t.Fatal(v)
	}
}

func TestServiceValuesByAssignment(t *testing.T) {
	field := &api.DocumentField{Name: "free_label", Label: "Текст услуги", Type: "text", SourceKey: "service.value", ServiceValues: map[string]*structpb.Value{"1": structpb.NewStringValue("Один"), "2": structpb.NewStringValue("Два")}, DefaultValue: structpb.NewStringValue("Запасное")}
	fields := []*api.DocumentField{field}
	for id, want := range map[int64]string{1: "Один", 2: "Два", 3: "Запасное"} {
		input, err := printValues(fields, nil, nil, id)
		if err != nil {
			t.Fatal(err)
		}
		result, _, err := prepareDocumentValues(fields, input)
		if err != nil || result.GetResolved().GetFields()[field.Name].GetStringValue() != want {
			t.Fatalf("service %d: %v %v", id, result, err)
		}
	}
	if _, err := printValues(fields, nil, documentInputs(t, map[string]any{field.Name: nil}), 1); connect.CodeOf(err) != connect.CodeInvalidArgument {
		t.Fatalf("manual override accepted: %v", err)
	}
}
