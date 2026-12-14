-- +goose Up
CREATE TABLE direction_access (
    direction_id BIGINT NOT NULL,
    role TEXT NOT NULL,
    user_uuid UUID NOT NULL,
    PRIMARY KEY (direction_id, role, user_uuid),
    CONSTRAINT direction_access_role_check CHECK (role IN ('assigner', 'executor')),
    CONSTRAINT fk_direction_access_direction FOREIGN KEY (direction_id) REFERENCES directions (id) ON DELETE CASCADE
);

-- +goose Down
DROP TABLE direction_access;
