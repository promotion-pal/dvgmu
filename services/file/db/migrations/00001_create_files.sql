-- +goose Up
CREATE TABLE files (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL,
  file_name TEXT NOT NULL,
  relative_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size BIGINT NOT NULL,
  type SMALLINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_files_user_id_created_at ON files (user_id, created_at DESC);

-- +goose Down
DROP TABLE files;
