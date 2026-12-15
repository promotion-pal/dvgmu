-- +goose Up
CREATE TABLE permission_groups (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(160) NOT NULL UNIQUE,
    description VARCHAR(500) NOT NULL DEFAULT ''
);

CREATE TABLE permission_group_permissions (
    permission_group_id BIGINT NOT NULL REFERENCES permission_groups(id) ON DELETE CASCADE,
    permission SMALLINT NOT NULL,
    PRIMARY KEY (permission_group_id, permission)
);

CREATE TABLE user_permission_groups (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permission_group_id BIGINT NOT NULL REFERENCES permission_groups(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, permission_group_id)
);

-- +goose Down
DROP TABLE user_permission_groups;
DROP TABLE permission_group_permissions;
DROP TABLE permission_groups;
