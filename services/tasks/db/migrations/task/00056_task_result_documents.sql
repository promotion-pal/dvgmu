-- +goose Up
CREATE TABLE task_result_documents (
    task_id BIGINT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    version_id BIGINT NOT NULL REFERENCES document_versions(id),
    content BYTEA NOT NULL CHECK (substring(content FROM 1 FOR 5) = '%PDF-'::bytea)
);

-- +goose StatementBegin
CREATE FUNCTION clear_task_result_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM task_result_documents WHERE task_id = NEW.id;
    RETURN NEW;
END;
$$;
-- +goose StatementEnd

CREATE TRIGGER clear_task_result_document
AFTER UPDATE OF result_submitted_at ON tasks
FOR EACH ROW WHEN (OLD.result_submitted_at IS NOT NULL AND NEW.result_submitted_at IS NULL)
EXECUTE FUNCTION clear_task_result_document();

-- +goose Down
DROP TRIGGER clear_task_result_document ON tasks;
DROP FUNCTION clear_task_result_document();
DROP TABLE task_result_documents;
