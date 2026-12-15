package storage

import (
	"slices"
	"testing"

	"dvgmu/api/internal/domain/models"
)

func TestStudentFetchFilters(t *testing.T) {
	db := testDB(t)
	users := []models.User{
		{FirstName: "Test", LastName: "First", Email: "first.student@example.test"},
		{FirstName: "Test", LastName: "Second", Email: "second.student@example.test"},
	}
	if err := db.Create(&users).Error; err != nil {
		t.Fatal(err)
	}
	students := []models.Student{
		{UserID: users[0].ID, Group: "11101", RecordBook: " 1126001 "},
		{UserID: users[0].ID, Group: "10101", RecordBook: "\u00a01026001\t"},
		{UserID: users[1].ID, Group: "11102", RecordBook: "1126001"},
	}
	if err := db.Create(&students).Error; err != nil {
		t.Fatal(err)
	}
	repo := StudentStorageNew(db)
	for _, tc := range []struct {
		userID int64
		book   string
		want   []int64
	}{
		{0, "", []int64{students[0].ID, students[1].ID, students[2].ID}},
		{users[0].ID, "", []int64{students[0].ID, students[1].ID}},
		{0, "1126001", []int64{students[0].ID, students[2].ID}},
		{users[0].ID, "1126001", []int64{students[0].ID}},
		{users[0].ID, "1026001", []int64{students[1].ID}},
		{users[1].ID, "1026001", nil},
	} {
		rows, err := repo.StudentFetch(t.Context(), tc.userID, tc.book)
		if err != nil {
			t.Fatal(err)
		}
		var ids []int64
		for _, row := range rows {
			ids = append(ids, row.ID)
			if row.User.ToProto().Uuid == "" || row.User.ID != row.UserID {
				t.Fatalf("missing enrollment owner for student %d", row.ID)
			}
		}
		slices.Sort(ids)
		if !slices.Equal(ids, tc.want) {
			t.Errorf("user=%d book=%q: got %v, want %v", tc.userID, tc.book, ids, tc.want)
		}
	}
}
