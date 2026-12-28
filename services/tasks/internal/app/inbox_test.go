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
 UPDATE tasks SET service_id=b.service_id,certificate_version_id=v.id,certificate_delivery_method='paper'
 FROM service_document_templates b JOIN document_versions v ON v.template_id=b.template_id
 JOIN services s ON s.id=b.service_id WHERE tasks.id=3 AND b.published AND s.certificate_journal;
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
		if kind == pb.InboxKind_INBOX_KIND_TASK_ASSIGNED {
			if len(alerts) != 2 || alerts[1].Kind != pb.InboxKind_INBOX_KIND_TASK_DELEGATED || alerts[1].RecipientUuid != testActor {
				t.Fatalf("missing applicant message %v", alerts)
			}
			alerts = alerts[:1]
		}
		if len(alerts) != 1 || alerts[0].TaskNumber != "N1" || alerts[0].RecipientUuid != recipient || alerts[0].Kind != kind {
			t.Fatalf("event %s: %v", id, alerts)
		}
	}
	check("1", testUser, pb.InboxKind_INBOX_KIND_TASK_ASSIGNED)
	exec(`INSERT INTO task_events(id,task_id,kind,created_at,data) VALUES
 (4,1,'registered',now(),'{}'),(5,1,'clarification_answered',now(),'{}'),(6,1,'result_returned',now(),'{}'),(7,1,'result_disputed',now(),'{}')`)
	check("4", testActor, pb.InboxKind_INBOX_KIND_TASK_REGISTERED)
	check("5", testUser, pb.InboxKind_INBOX_KIND_TASK_ANSWERED)
	check("6", testUser, pb.InboxKind_INBOX_KIND_TASK_RETURNED)
	check("7", testUser, pb.InboxKind_INBOX_KIND_TASK_DISPUTED)
	t.Run("deadline changes", func(t *testing.T) {
		t.Setenv("INBOX_SLA_WARNING", "24h")
		exec(`UPDATE tasks SET sla_due_at=now()+interval '1 hour' WHERE id=1`)
		must(app.scheduleDeadlines(t.Context(), "1"))
		must(app.scheduleDeadlines(t.Context(), "1"))
		var event inboxdelivery.Event
		must(db.QueryRow("SELECT event_key,target FROM inbox_outbox WHERE event_key LIKE 'sla:%:due' AND retry_at<=now()").Scan(&event.Key, &event.Target))
		checkDeadline := func(k pb.InboxKind) {
			t.Helper()
			alerts, err := app.taskAlerts(t.Context(), event)
			if err != nil {
				t.Fatal(err)
			}
			if k == 0 && len(alerts) == 0 {
				return
			}
			if len(alerts) != 1 || alerts[0].Kind != k || alerts[0].RecipientUuid != testUser {
				t.Fatalf("unexpected deadline %v", alerts)
			}
		}
		checkDeadline(pb.InboxKind_INBOX_KIND_TASK_DUE)
		exec(`UPDATE tasks SET sla_due_at=now()-interval '1 minute' WHERE id=1`)
		checkDeadline(0)
		must(app.scheduleDeadlines(t.Context(), "1"))
		must(db.QueryRow("SELECT event_key,target FROM inbox_outbox WHERE event_key LIKE 'sla:%:overdue' AND retry_at<=now()").Scan(&event.Key, &event.Target))
		checkDeadline(pb.InboxKind_INBOX_KIND_TASK_OVERDUE)
		exec(`INSERT INTO services(direction_id,code,name,description,warning_hours) SELECT direction_id,'alerts','Alerts','',2 FROM tasks WHERE id=1;
 UPDATE tasks SET service_id=(SELECT id FROM services WHERE code='alerts') WHERE id=1`)
		checkDeadline(0)
		t.Setenv("INBOX_SLA_WARNING", "")
		exec("UPDATE services SET notify_overdue=true WHERE code='alerts'")
		checkDeadline(pb.InboxKind_INBOX_KIND_TASK_OVERDUE)
		exec("UPDATE tasks SET sla_due_at=now()+interval '30 minutes' WHERE id=1")
		must(app.scheduleDeadlines(t.Context(), "1"))
		must(db.QueryRow("SELECT event_key,target FROM inbox_outbox WHERE event_key LIKE 'sla:%:due' AND retry_at<=now() ORDER BY event_key DESC LIMIT 1 OFFSET 1").Scan(&event.Key, &event.Target))
		checkDeadline(pb.InboxKind_INBOX_KIND_TASK_DUE)
		exec("UPDATE tasks SET service_id=NULL WHERE id=1")
		exec("UPDATE tasks SET sla_due_at=NULL WHERE id=1")
		checkDeadline(0)
	})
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
	exec(`UPDATE tasks SET result_submitted_at=now() WHERE id=1;
 INSERT INTO task_events(id,task_id,kind,created_at,data) VALUES(13,1,'result_submitted',now(),'{}');
 INSERT INTO task_result_reviews SELECT 1,min(id),max(id),max(id),'00000000-0000-4000-8000-000000000002',now()+interval '1 day' FROM statuses`)
	review, err := app.taskAlerts(t.Context(), inboxdelivery.Event{Target: "13"})
	must(err)
	if len(review) != 2 || review[0].ReviewDue == nil || review[1].RecipientUuid != testUser || review[1].ReviewDue == nil || review[1].Kind != pb.InboxKind_INBOX_KIND_TASK_REVIEW {
		t.Fatal(review)
	}
	exec("UPDATE task_result_reviews SET reviewer_uuid=(SELECT author_id::uuid FROM tasks WHERE id=1)")
	review, err = app.taskAlerts(t.Context(), inboxdelivery.Event{Target: "13"})
	must(err)
	if len(review) != 1 || review[0].ReviewDue == nil || review[0].RecipientUuid != testActor {
		t.Fatal(review)
	}
	exec(`DELETE FROM task_result_reviews;
 UPDATE tasks SET completed_at=now() WHERE id=1;
 INSERT INTO task_events(id,task_id,kind,created_at,data) VALUES(12,1,'result_auto_closed',now(),'{}')`)
	check("12", testActor, pb.InboxKind_INBOX_KIND_TASK_AUTO_CLOSED)
}
