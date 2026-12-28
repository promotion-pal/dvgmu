-- +goose Up
CREATE TABLE task_document_drafts (
 task_id bigint NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
 actor uuid NOT NULL, template_version bigint NOT NULL,
 task_version bigint NOT NULL, revision bigint NOT NULL,
 manual bytea NOT NULL, resolved bytea, content bytea,
 PRIMARY KEY(task_id,actor,template_version)
);
-- +goose Down
DROP TABLE task_document_drafts;
