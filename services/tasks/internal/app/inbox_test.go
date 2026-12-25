package app

import (
	"database/sql"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"dvgmu/tasks"
	"fesmu/contract/inboxdelivery"
	pb "fesmu/contract/notification/service"
	_ "github.com/jackc/pgx/v5/stdlib"
)

func TestTaskInbox(t *testing.T) {
	dsn := os.Getenv("TASKS_TEST_DSN")
	if dsn == "" {
		t.Skip("requires disposable PostgreSQL")
	}
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	db, err := sql.Open("pgx", dsn)
	must(err)
	defer db.Close()
	db.SetMaxOpenConns(1)
	exec := func(query string) { t.Helper(); _, err := db.Exec(query); must(err) }
	schema := fmt.Sprintf("task_inbox_%d", time.Now().UnixNano())
	exec("CREATE SCHEMA " + schema + ";SET search_path TO " + schema)
	defer db.Exec("DROP SCHEMA " + schema + " CASCADE")
	files, err := tasks.MigrationsFS.ReadDir("db/migrations/task")
	must(err)
	for _, file := range files {
		b, err := tasks.MigrationsFS.ReadFile("db/migrations/task/" + file.Name())
		must(err)
		up, _, _ := strings.Cut(string(b), "-- +goose Down")
		exec(up)
	}
	app := App{db: db}
	exec(`INSERT INTO tasks(id,number,title,author_id,created_at,updated_at,assignee_uuid,confidential)
 SELECT n,'N'||n,'test','00000000-0000-4000-8000-000000000001',now(),now(),'00000000-0000-4000-8000-000000000002',n=2
 FROM generate_series(1,3) n;
 UPDATE tasks SET direction_id=(SELECT min(id) FROM directions) WHERE id=1;
 INSERT INTO direction_access(direction_id,role,user_uuid) SELECT direction_id,'executor',assignee_uuid FROM tasks WHERE id=1;
 UPDATE tasks SET service_id=(SELECT service_id FROM certificate_services LIMIT 1) WHERE id=3;
 INSERT INTO task_events(task_id,kind,created_at,data)
 SELECT id,'assigned',now(),jsonb_build_object('assignee_uuid',assignee_uuid) FROM tasks ORDER BY id;`)
	var count int
	must(db.QueryRow("SELECT count(*) FROM inbox_outbox").Scan(&count))
	if count != 1 {
		t.Fatal("confidential or certificate task queued", count)
	}
	check := func(id, recipient string, kind pb.InboxKind) {
		t.Helper()
		alerts, err := app.taskAlerts(t.Context(), inboxdelivery.Event{Target: id})
		must(err)
		if recipient == "" && len(alerts) == 0 {
			return
		}
		if len(alerts) != 1 || alerts[0].RecipientUuid != recipient || alerts[0].Kind != kind {
			t.Fatalf("event %s: %v", id, alerts)
		}
	}
	check("1", testUser, pb.InboxKind_INBOX_KIND_TASK_ASSIGNED)
	exec(`DELETE FROM direction_access WHERE user_uuid=(SELECT assignee_uuid FROM tasks WHERE id=1)`)
	check("1", "", 0)
	exec(`UPDATE tasks SET assignee_uuid=NULL WHERE id=1;
 INSERT INTO task_clarifications(task_id,from_status_id,waiting_status_id,question,requested_by,requested_at)
 VALUES(1,(SELECT min(id) FROM statuses),(SELECT max(id) FROM statuses),'secret','clerk',now());
 INSERT INTO task_events(id,task_id,kind,created_at,data) VALUES(10,1,'clarification_requested',now(),'{}')`)
	check("1", "", 0)
	check("10", testActor, pb.InboxKind_INBOX_KIND_TASK_CLARIFICATION)
	exec(`UPDATE task_clarifications SET answer='ok',answered_by='test',answered_at=now();
 UPDATE tasks SET result_submitted_at=now() WHERE id=1;
 INSERT INTO task_events(id,task_id,kind,created_at,data) VALUES(11,1,'completed',now(),'{}')`)
	check("10", "", 0)
	check("11", testActor, pb.InboxKind_INBOX_KIND_TASK_RESULT)
}
