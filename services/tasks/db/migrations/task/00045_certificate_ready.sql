-- +goose Up
INSERT INTO statuses(code,name,terminal) VALUES ('certificate-ready','Готова к выдаче',false);
ALTER TABLE tasks ADD COLUMN certificate_ready_at timestamptz;

-- +goose Down
UPDATE tasks SET status_id=(SELECT id FROM statuses WHERE code='certificate-processing')
WHERE status_id=(SELECT id FROM statuses WHERE code='certificate-ready');
DELETE FROM statuses WHERE code='certificate-ready';
ALTER TABLE tasks DROP COLUMN certificate_ready_at;
