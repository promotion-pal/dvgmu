-- +goose Up
CREATE TABLE task_reports (
    id bigserial PRIMARY KEY,
    task_id bigint NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    stage_code varchar(64) NOT NULL,
    author_id uuid NOT NULL,
    author_name text NOT NULL,
    created_at timestamptz NOT NULL,
    return_reason text NOT NULL DEFAULT '',
    accepted_at timestamptz
);
CREATE INDEX task_reports_task_stage_idx ON task_reports(task_id, stage_code, id DESC);

CREATE TABLE task_report_files (
    id bigserial PRIMARY KEY,
    report_id bigint NOT NULL REFERENCES task_reports(id) ON DELETE CASCADE,
    name text NOT NULL,
    main_report boolean NOT NULL,
    content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 5242880)
);
CREATE INDEX task_report_files_report_idx ON task_report_files(report_id, id);

-- +goose Down
DROP TABLE task_report_files;
DROP TABLE task_reports;
