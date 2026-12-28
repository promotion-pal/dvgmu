package service

import (
	"slices"
	"testing"

	"dvgmu/schedula/internal/domain/models"
)

func TestTransferReviewMixedFacultyGroup(t *testing.T) {
	event := models.Event{Audiences: []models.Audience{{Group: "101", Course: 1}}}
	groups := []Group{
		{Code: "101", Course: 1, Faculty: 40},
		{Code: "101", Course: 1, Faculty: 40},
		{Code: "101", Course: 1, Faculty: 0},
		{Code: "101", Course: 2, Faculty: 71},
	}
	route := transferReviewRoute(nil, event, groups, false)
	if len(route) != 2 || route[0].Stage != deaneryStage || len(route[0].Scopes) != 0 ||
		route[1].Stage != deaneryStage || !slices.Equal(route[1].Scopes, []int32{40}) {
		t.Fatalf("expected office and one faculty review for a mixed group: %+v", route)
	}
}
