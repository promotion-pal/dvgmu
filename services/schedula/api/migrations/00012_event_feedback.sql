-- +goose Up
CREATE TABLE event_feedback (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id text NOT NULL REFERENCES events (id),
    student_id text NOT NULL,
    event_date date NOT NULL,
    event_title text NOT NULL,
    event_start_minute integer NOT NULL,
    event_duration_minutes integer NOT NULL,
    groups jsonb NOT NULL,
    instructor_id text NOT NULL,
    rating integer NOT NULL DEFAULT 0,
    complaint_reason integer NOT NULL DEFAULT 0,
    is_complaint boolean GENERATED ALWAYS AS (complaint_reason > 0) STORED,
    comment text NOT NULL CHECK (char_length(comment) <= 2000),
    created_at timestamptz NOT NULL,
    CHECK ((rating BETWEEN 1 AND 5 AND complaint_reason = 0)
        OR (rating = 0 AND complaint_reason BETWEEN 1 AND 7)),
    UNIQUE (event_id, student_id, is_complaint)
);

CREATE INDEX event_feedback_priority_idx ON event_feedback (is_complaint DESC, id DESC);

-- +goose Down
DROP TABLE event_feedback;
