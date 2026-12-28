-- +goose Up
CREATE TABLE task_certificate_orders (
    id bigint GENERATED ALWAYS AS IDENTITY (START WITH 1000000000000) PRIMARY KEY,
    student_name text NOT NULL, faculty text NOT NULL, student_group text NOT NULL, record_book text NOT NULL, task_id bigint UNIQUE REFERENCES tasks(id),
    author uuid NOT NULL,
    student_mdm_id bigint NOT NULL,
    service_id bigint NOT NULL REFERENCES services(id),
    version_id bigint NOT NULL REFERENCES document_versions(id),
    copies integer NOT NULL CHECK (copies BETWEEN 1 AND 10),
    delivery_method text NOT NULL CHECK (delivery_method IN ('paper','electronic')),
    created_at timestamptz NOT NULL DEFAULT now(),
    prepared_by text,
    ready_at timestamptz,
    issued_by text,
    issued_at timestamptz,
    cancel_reason text,
    registered_at timestamptz,
    manual jsonb
);
CREATE INDEX task_certificate_orders_author ON task_certificate_orders(author,id DESC);

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
 IF EXISTS (SELECT FROM task_certificate_orders) THEN
    RAISE EXCEPTION 'Certificate orders require a backup';
 END IF;
END $$;
-- +goose StatementEnd
DROP TABLE task_certificate_orders;
