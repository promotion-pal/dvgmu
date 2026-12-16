-- +goose Up
CREATE TABLE test_store_routes (
    resource TEXT NOT NULL CHECK (resource IN ('test', 'session', 'attempt')),
    id BIGINT NOT NULL CHECK (id > 0),
    test_type TEXT NOT NULL CHECK (test_type IN ('exam', 'pre_exam', 'gia')),
    PRIMARY KEY (resource, id)
);
CREATE TABLE test_store_state (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    exam_database TEXT NOT NULL,
    pre_exam_database TEXT NOT NULL,
    gia_database TEXT NOT NULL,
    activated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- +goose Down
-- +goose StatementBegin
DO $$ BEGIN
    RAISE EXCEPTION 'Test storage routing cannot be removed automatically';
END $$;
-- +goose StatementEnd
