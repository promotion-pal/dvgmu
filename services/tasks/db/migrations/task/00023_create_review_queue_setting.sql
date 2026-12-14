-- +goose Up
CREATE TABLE review_queue_settings (
    id SMALLINT PRIMARY KEY,
    queue_code VARCHAR(64) NOT NULL,
    CONSTRAINT review_queue_settings_singleton CHECK (id = 1),
    CONSTRAINT fk_review_queue_settings_queue FOREIGN KEY (queue_code) REFERENCES queues (code) ON DELETE RESTRICT
);

-- +goose Down
DROP TABLE review_queue_settings;
