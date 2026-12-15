-- +goose Up
CREATE TABLE certificate_tasks (
 order_id bigint PRIMARY KEY REFERENCES certificate_orders(id),
 author uuid NOT NULL,
 label text NOT NULL,
 task_uuid uuid UNIQUE,
 task_number text,
 retry_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX certificate_pending ON certificate_tasks(retry_at) WHERE task_uuid IS NULL;
-- +goose Down
DROP TABLE certificate_tasks;
