package storage

import (
	"context"
	"testing"

	"fesmu/contract/mdm/enum"
	pb "fesmu/contract/mdm/service"
)

func TestEmployeePeriodsLimitCurrentMembership(t *testing.T) {
	db := testDB(t)
	ctx := context.Background()
	if err := db.Exec(`INSERT INTO users(first_name,last_name,email,status) VALUES ('A','B','periods@demo.local',1)`).Error; err != nil {
		t.Fatal(err)
	}
	chair := enum.UserEmployeePosition_USER_EMPLOYEE_POSITION_ZAVEDUYUSHCHIY_KAFEDROY
	if err := db.Exec(`INSERT INTO employees(user_id,department,position,payroll_first,payroll_last)
 SELECT u.id, p.department, p.position, p.first_month, p.last_month FROM users u CROSS JOIN
 (VALUES (17,?::int,NULL,'2000-01'),(18,?::int,'2099-12',NULL),
         (70,?::int,to_char(now() AT TIME ZONE 'Asia/Vladivostok','YYYY-MM'),
                    to_char(now() AT TIME ZONE 'Asia/Vladivostok','YYYY-MM')),
         (71,0,NULL,NULL)) p(department,position,first_month,last_month)`, chair, chair, chair).Error; err != nil {
		t.Fatal(err)
	}
	user, err := UserStorageNew(db).UserByEmail(ctx, "periods@demo.local")
	if err != nil {
		t.Fatal(err)
	}
	if deps := user.DepartmentList(); len(deps) != 2 || deps[0] != 70 || deps[1] != 71 {
		t.Fatalf("unexpected current departments: %v", deps)
	}
	if heads := user.HeadedDepartments(); len(heads) != 1 || heads[0] != 70 {
		t.Fatalf("unexpected chair privileges: %v", heads)
	}
	if user.Employee == nil || user.Employee.Department < 70 {
		t.Fatal("profile contains a non-current appointment")
	}
	posts, err := EmployeeStorageNew(db).EmployeeFetch(ctx)
	if err != nil || len(posts) != 2 {
		t.Fatalf("current roster: %d appointments, error %v", len(posts), err)
	}
	directory := UserDirectoryStorageNew(db)
	for _, department := range []int32{17, 18, 70} {
		result, err := directory.UserDirectoryFetch(ctx, &pb.UserDirectoryFetchRequest{
			ProfileKind: "employee", EmployeeDepartment: enum.UserEmployeeDepartment(department), Limit: 10,
		})
		if err != nil {
			t.Fatal(err)
		}
		if department == 70 {
			if result.Total != 1 || len(result.Users) != 1 || len(result.Users[0].Employees) != 2 {
				t.Fatal("directory must return only the two active posts")
			}
		} else if result.Total != 0 || len(result.Users) != 0 {
			t.Fatal("directory matched a non-current department")
		}
	}
}
