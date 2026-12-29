package storage

import (
	"context"
	"dvgmu/api/internal/domain/models"
	"testing"
)

func TestPayrollAssignments(t *testing.T) {
	db := testDB(t)
	if err := db.Exec(`INSERT INTO users(uuid,first_name,last_name,email,status) VALUES
 ('00000000-0000-4000-8000-000000000001','A','B','a@demo.local',1),
 ('00000000-0000-4000-8000-000000000002','B','C','b@demo.local',2),
 ('00000000-0000-4000-8000-000000000003','C','D','c@demo.local',1);
 INSERT INTO user_roles(user_id,role) SELECT id,2 FROM users WHERE first_name IN ('A','B');
 INSERT INTO employees(user_id,department,position,source_key,employee_number,payroll_organization,payroll_department,payroll_position)
 SELECT id,17,n,concat(id,':',n),CASE WHEN n=3 THEN '002' ELSE '001' END,'Org','Dept','Job '||n
 FROM users CROSS JOIN generate_series(1,3) n;`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("UPDATE employees SET payroll_first='2026-03',payroll_last='2026-12',payroll_legacy_assignment='old' WHERE position=3").Error; err != nil {
		t.Fatal(err)
	}
	repo := EmployeeStorageNew(db)
	matches, err := repo.ResolveAssignments(context.Background(), []string{"001", "002"})
	if err != nil || len(matches) != 3 || matches[0].EmployeeNumber != "001" || matches[2].EmployeeNumber != "002" || matches[0].UserUuid != matches[2].UserUuid {
		t.Fatal("expected three appointments for one active staff member", err)
	}

	for _, p := range matches {
		if p.EmployeeNumber == "002" && (p.FirstPeriod != "2026-03" || p.LastPeriod != "2026-12" || p.LegacyAssignment != "old") {
			t.Fatal("missing history")
		}
	}
	siblings, err := repo.ResolveAssignments(context.Background(), []string{"002"})
	if err != nil || len(siblings) != 3 {
		t.Fatal("missing sibling appointments when importing one number", err)
	}
	var original models.Employee
	if err := db.First(&original, matches[0].EmployeeId).Error; err != nil {
		t.Fatal(err)
	}
	post := &models.Employee{UserID: original.UserID, SourceKey: original.SourceKey, Department: original.Department, Position: original.Position}
	if id, err := repo.EmployeeCreate(context.Background(), post); err != nil || id != original.ID {
		t.Fatal("cannot refresh assignment", err)
	}
	post.ID = 0
	post.Department = 70
	if _, err := repo.EmployeeCreate(context.Background(), post); err == nil {
		t.Fatal("numbered assignment was moved by regular roster sync")
	}
}
