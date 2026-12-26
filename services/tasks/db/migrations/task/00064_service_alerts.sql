-- +goose Up
CREATE TRIGGER task_service_alert AFTER INSERT ON task_events FOR EACH ROW
 WHEN (NOT NEW.internal AND NEW.kind IN ('registered','deadline_changed','clarification_answered','result_disputed','result_returned','result_auto_closed'))
 EXECUTE FUNCTION queue_task_alert();

-- +goose Down
DROP TRIGGER task_service_alert ON task_events;
