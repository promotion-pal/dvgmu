package grpc

import (
	"testing"

	"gorm.io/gorm"
)

// Assert that actual workflow transactions enqueue their public events.
func checkWorkflowAlerts(t *testing.T, db *gorm.DB, id string) {
	t.Helper()
	var rows []struct {
		Kind  string
		Total int
	}
	if err := db.Raw(`SELECT e.kind,count(*) AS total FROM tasks t JOIN task_events e ON e.task_id=t.id
 JOIN inbox_outbox o ON o.event_key='task:'||e.id WHERE t.uuid=? GROUP BY e.kind`, id).Scan(&rows).Error; err != nil {
		t.Fatal(err)
	}
	counts := map[string]int{}
	for _, row := range rows {
		counts[row.Kind] = row.Total
	}
	if counts["registered"] != 1 || counts["assigned"] < 1 || counts["completed"] != 1 || counts["workflow_action"] != 0 {
		t.Fatalf("unexpected workflow notifications %v", counts)
	}
}
