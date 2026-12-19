-- +goose Up
INSERT INTO statuses(code,name,terminal) VALUES ('certificate-refused','Отказано',true)
ON CONFLICT (code) DO NOTHING;

-- +goose Down
-- Preserve the status of historical refusals.
DELETE FROM statuses WHERE code='certificate-refused'
    AND NOT EXISTS (SELECT 1 FROM tasks WHERE status_id=statuses.id);
