-- +goose Up
CREATE TABLE document_requests (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL,
  type SMALLINT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0 AND quantity <= 50),
  status SMALLINT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX idx_document_requests_user_id ON document_requests (user_id, created_at DESC);
CREATE INDEX idx_document_requests_status ON document_requests (status, created_at DESC);

-- +goose Down
DROP TABLE document_requests;
