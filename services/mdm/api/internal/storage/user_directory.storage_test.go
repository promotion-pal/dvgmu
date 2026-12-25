package storage

import (
	"context"
	"dvgmu/api/internal/domain/models"
	enum "fesmu/contract/mdm/enum"
	pb "fesmu/contract/mdm/service"
	"fmt"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"strings"
	"testing"
	"time"
)

func TestDirectorySQLBindsFiltersWithoutDuplicateJoins(t *testing.T) {
	db, err := gorm.Open(postgres.New(postgres.Config{DSN: "host=localhost user=test dbname=test"}), &gorm.Config{DryRun: true, DisableAutomaticPing: true})
	if err != nil {
		t.Fatal(err)
	}
	q := &pb.UserDirectoryFetchRequest{Role: enum.UserRole_USER_ROLE_STUDENT, FacultyCode: 20, Course: 2, StudentGroup: "201", RecordBook: "2025001"}
	tx := directoryUsers(q, db.Model(&directoryUser{})).Find(&[]directoryUser{})
	sql := tx.Statement.SQL.String()
	if !strings.Contains(sql, "EXISTS (SELECT 1 FROM user_roles") || !strings.Contains(sql, "EXISTS (SELECT 1 FROM \"students\"") || !strings.Contains(sql, "students.record_book") || !strings.Contains(sql, "students.\"group\"") {
		t.Fatalf("filters missing: %s", sql)
	}
	if strings.Contains(sql, "2025001") || len(tx.Statement.Vars) < 5 {
		t.Fatalf("filters must be bound parameters: %s / %v", sql, tx.Statement.Vars)
	}
}
func TestUserDirectoryPostgresPaginationAndFacets(t *testing.T) {
	db := testDB(t)
	ctx := context.Background()
	dir := UserDirectoryStorageNew(db)
	year := (time.Now().Year() - 1) % 100
	for i := 1; i <= 2; i++ {
		u := &models.User{FirstName: "Test", LastName: fmt.Sprintf("DirectoryTarget%d", i), Email: fmt.Sprintf("directory%d@example.test", i), Roles: []models.UserRole{{Role: enum.UserRole_USER_ROLE_STUDENT}}, Student: &models.Student{Group: "DIR201", RecordBook: fmt.Sprintf("20%02d%03d", year, i), Status: enum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING}}
		if err := db.Create(u).Error; err != nil {
			t.Fatal(err)
		}
		if i == 1 {
			if err := db.Create(&models.Student{UserID: u.ID, Group: "DIR201", RecordBook: fmt.Sprintf("20%02d999", year), Status: enum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING}).Error; err != nil {
				t.Fatal(err)
			}
		}
	}
	q := &pb.UserDirectoryFetchRequest{Role: enum.UserRole_USER_ROLE_STUDENT, Query: "DirectoryTarget", Course: 2, FacultyCode: 20, StudentGroup: "DIR201", StudentStatus: enum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING, Limit: 1, IncludeFacets: true}
	page, err := dir.UserDirectoryFetch(ctx, q)
	if err != nil {
		t.Fatal(err)
	}
	if page.Total != 2 || len(page.Users) != 1 || page.NextOffset != 1 {
		t.Fatalf("pagination counts duplicated users: %v", page)
	}
	found := false
	for _, f := range page.StudentFacets {
		if f.Group == "DIR201" && f.FacultyCode == 20 {
			found = true
			if f.Count != 2 {
				t.Fatalf("facet counted duplicate enrollments: %v", f)
			}
		}
	}
	if !found {
		t.Fatal("missing student facet")
	}
	first := page.Users[0].Uuid
	q.Offset = 1
	page, err = dir.UserDirectoryFetch(ctx, q)
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Users) != 1 || page.Users[0].Uuid == first || page.NextOffset != 0 {
		t.Fatalf("unstable page: %v", page)
	}
}

func TestEmployeeDirectoryPostgresPagesAndUserIDs(t *testing.T) {
	db := testDB(t)
	dir := UserDirectoryStorageNew(db)
	const count = 123
	users := make([]models.User, count+1)
	for i := range users {
		users[i] = models.User{LastName: "Roster", FirstName: "Test", Email: fmt.Sprintf("roster%d@example.test", i)}
	}
	users[count-1].LastName = "RosterZ"
	users[0].Roles = []models.UserRole{{Role: enum.UserRole_USER_ROLE_TEACHER}}
	for _, i := range []int{1, count} {
		users[i].Roles = []models.UserRole{{Role: enum.UserRole_USER_ROLE_STUDENT}}
		users[i].Student = &models.Student{Group: "201", RecordBook: fmt.Sprintf("2025%03d", i)}
	}
	if err := db.Create(&users).Error; err != nil {
		t.Fatal(err)
	}
	employees := []models.Employee{{UserID: users[0].ID, Department: 2}}
	for _, u := range users[:count] {
		employees = append(employees, models.Employee{UserID: u.ID, Department: 1})
	}
	if err := db.Create(&employees).Error; err != nil {
		t.Fatal(err)
	}

	fetch := func(q *pb.UserDirectoryFetchRequest) *pb.UserDirectoryFetchResponse {
		t.Helper()
		page, err := dir.UserDirectoryFetch(context.Background(), q)
		if err != nil {
			t.Fatal(err)
		}
		return page
	}
	q := &pb.UserDirectoryFetchRequest{ProfileKind: "employee", Query: "Roster", Limit: 50}
	for _, tc := range []struct{ offset, size, next int }{{0, 50, 50}, {50, 50, 100}, {100, 23, 0}} {
		offset := tc.offset
		q.Offset = int32(offset)
		page := fetch(q)
		if page.Total != count || len(page.Users) != tc.size || int(page.NextOffset) != tc.next {
			t.Fatalf("offset %d: total=%d size=%d next=%d", offset, page.Total, len(page.Users), page.NextOffset)
		}
		for i, entry := range page.Users {
			if entry.UserId != users[offset+i].ID || len(entry.Employees) == 0 || len(entry.Students) != 0 {
				t.Fatalf("unexpected employee at %d: %v", offset+i, entry)
			}
		}
	}
	q.Offset, q.Query = 0, "rosterz test"
	if page := fetch(q); page.Total != 1 || len(page.Users) != 1 || page.Users[0].UserId != users[count-1].ID {
		t.Fatalf("employee search missed last page: %v", page)
	}
	q.Query, q.UserIds = "", []int64{users[1].ID, users[count].ID}
	if page := fetch(q); page.Total != 1 || len(page.Users) != 1 || page.Users[0].UserId != users[1].ID {
		t.Fatalf("employee filter must exclude student-only ID: %v", page)
	}
	if page := fetch(&pb.UserDirectoryFetchRequest{ProfileKind: "student", Query: "Roster", Limit: 50}); len(page.Users) != 2 || page.Users[0].UserId != 0 {
		t.Fatal("student directory should not expose employee user IDs")
	}
}

func TestStudentProfileDoesNotRequireLoginRoleOrActivatedAccount(t *testing.T) {
	db, err := gorm.Open(postgres.New(postgres.Config{DSN: "host=localhost user=test dbname=test"}), &gorm.Config{DryRun: true, DisableAutomaticPing: true})
	if err != nil {
		t.Fatal(err)
	}
	q := &pb.UserDirectoryFetchRequest{ProfileKind: "student", ActiveStudentsOnly: true}
	tx := directoryUsers(q, db.Model(&directoryUser{})).Find(&[]directoryUser{})
	sql := tx.Statement.SQL.String()
	if strings.Contains(sql, "user_roles") || strings.Contains(sql, "users.status") {
		t.Fatalf("enrollment depends on login privileges: %s", sql)
	}
	if !strings.Contains(sql, "students.status IN") || !strings.Contains(sql, "students.user_id=users.id") {
		t.Fatalf("missing enrollment eligibility: %s", sql)
	}
}

func TestStudentProfilePostgresIncludesInactiveAccountWithoutManualRole(t *testing.T) {
	db := testDB(t)
	year := (time.Now().Year() - 1) % 100
	user := &models.User{FirstName: "Test", LastName: "ExamWithoutLoginRole", Email: "examwithoutrole@example.test", Status: enum.UserStatus_USER_STATUS_INACTIVE, Student: &models.Student{Group: "NOLOGIN201", RecordBook: fmt.Sprintf("20%02d777", year), Status: enum.UserStudentStatus_USER_STUDENT_STATUS_RESTORED}}
	if err := db.Create(user).Error; err != nil {
		t.Fatal(err)
	}
	page, err := UserDirectoryStorageNew(db).UserDirectoryFetch(context.Background(), &pb.UserDirectoryFetchRequest{ProfileKind: "student", ActiveStudentsOnly: true, RecordBook: user.Student.RecordBook, Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if page.Total != 1 || len(page.Users) != 1 || page.Users[0].Uuid != user.UUID {
		t.Fatalf("student without login access was hidden: %v", page)
	}
}

func TestUserDirectoryCourseMatchesProfileAndFacets(t *testing.T) {
	db := testDB(t)
	ctx := context.Background()
	dir := UserDirectoryStorageNew(db)
	year := (time.Now().Year() - 1) % 100
	user := &models.User{FirstName: "Test", LastName: "Reenrolled", Email: "reenrolled@example.test"}
	if err := db.Create(user).Error; err != nil {
		t.Fatal(err)
	}
	for i, tc := range []struct {
		group  string
		want   int32
		status enum.UserStudentStatus
	}{
		{" 11601 ", 6, enum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING},
		{"\t11602\u00a0", 6, enum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING},
		{"3А", 3, enum.UserStudentStatus_USER_STUDENT_STATUS_RESTORED},
		{"10701", 2, enum.UserStudentStatus_USER_STUDENT_STATUS_GRADUATED},
	} {
		st := &models.Student{UserID: user.ID, Group: tc.group, RecordBook: fmt.Sprintf("11%02d%03d", year, i+1), Status: tc.status}
		if err := db.Create(st).Error; err != nil {
			t.Fatal(err)
		}
		page, err := dir.UserDirectoryFetch(ctx, &pb.UserDirectoryFetchRequest{ProfileKind: "student", RecordBook: st.RecordBook, StudentGroup: strings.TrimSpace(tc.group), Course: tc.want, Limit: 1, IncludeFacets: true})
		if err != nil {
			t.Fatal(err)
		}
		if len(page.Users) != 1 || len(page.Users[0].Students) != 1 || page.Users[0].Students[0].Course != tc.want || page.Users[0].Students[0].Group != strings.TrimSpace(tc.group) {
			t.Fatalf("group %q, want course %d: %v", tc.group, tc.want, page)
		}
		found := false
		for _, f := range page.StudentFacets {
			if f.Group == strings.TrimSpace(tc.group) && f.Course == tc.want && f.FacultyCode == 11 && f.FacultyName != "" {
				found = true
			}
		}
		if !found {
			t.Errorf("group %q missing from facets: %v", tc.group, page.StudentFacets)
		}
	}
	profile, err := UserStorageNew(db).UserByID(ctx, user.ID)
	if err != nil {
		t.Fatal(err)
	}
	if st := profile.ToFullProto().Student; st.GetGroup() != "3А" || st.GetCourse() != 3 {
		t.Fatalf("expected latest active enrollment: %v", st)
	}
}
