package storage

import (
	"slices"
	"testing"

	"dvgmu/test/internal/domain/models"
)

func TestShuffledQuestionIDsPreservesSelection(t *testing.T) {
	questions := make([]models.Question, 30)
	for i := range questions {
		questions[i].ID = int64(i + 1)
	}
	first := shuffledQuestionIDs(questions)
	second := shuffledQuestionIDs(questions)
	if slices.Equal(first, second) {
		t.Fatal("expected different question orders")
	}
	for _, ids := range [][]int64{first, second} {
		slices.Sort(ids)
		for i, id := range ids {
			if id != int64(i+1) {
				t.Fatalf("unexpected question ID %d at %d", id, i)
			}
		}
	}
}

func TestRandomizedQuestionIDsRespectsGiaStructure(t *testing.T) {
	questions := []models.Question{
		{ID: 1, Section: "A"}, {ID: 2, Section: "A"}, {ID: 3, Section: "A"},
		{ID: 4, Section: "B"}, {ID: 5, Section: "B"}, {ID: 6, Section: "C"},
	}
	quotas := []models.SessionSectionQuota{{Section: "A", QuestionCount: 2}, {Section: "B", QuestionCount: 1}}
	byID := make(map[int64]string)
	for _, question := range questions {
		byID[question.ID] = question.Section
	}
	for iteration := 0; iteration < 100; iteration++ {
		ids := RandomizedQuestionIDs(questions, 3, quotas)
		if len(ids) != 3 {
			t.Fatalf("got %d questions, want 3", len(ids))
		}
		seen := make(map[int64]bool)
		counts := make(map[string]int)
		for _, id := range ids {
			if seen[id] || byID[id] == "" {
				t.Fatalf("invalid or repeated question %d", id)
			}
			seen[id] = true
			counts[byID[id]]++
		}
		if counts["A"] != 2 || counts["B"] != 1 || counts["C"] != 0 {
			t.Fatalf("unexpected section counts: %v", counts)
		}
		ordered := QuestionsInAttemptOrder(questions, ids)
		for i, question := range ordered {
			if question.ID != ids[i] {
				t.Fatalf("question order changed at %d", i)
			}
		}
	}
}

func TestTestStructureStillValid(t *testing.T) {
	questions := []models.Question{{Section: " A "}, {Section: "a"}, {Section: "B"}}
	cases := []struct {
		name   string
		quotas []models.SectionQuestionQuota
		valid  bool
	}{
		{"valid", []models.SectionQuestionQuota{{Section: "a", QuestionCount: 2}, {Section: "B", QuestionCount: 1}}, true},
		{"too many", []models.SectionQuestionQuota{{Section: "A", QuestionCount: 3}}, false},
		{"removed section", []models.SectionQuestionQuota{{Section: "C", QuestionCount: 1}}, false},
		{"duplicate", []models.SectionQuestionQuota{{Section: "A", QuestionCount: 1}, {Section: "a", QuestionCount: 1}}, false},
		{"unnamed", []models.SectionQuestionQuota{{Section: "", QuestionCount: 1}}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := testStructureStillValid(questions, tc.quotas); got != tc.valid {
				t.Fatalf("got %v, want %v", got, tc.valid)
			}
		})
	}
}
