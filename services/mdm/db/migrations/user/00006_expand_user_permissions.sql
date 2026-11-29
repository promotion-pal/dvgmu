-- +goose Up
ALTER TABLE user_permissions DROP CONSTRAINT IF EXISTS user_permissions_permission_check;
ALTER TABLE user_permissions ADD CONSTRAINT user_permissions_permission_check
    CHECK (permission IN (1, 2, 3, 4, 5, 6, 7));

-- +goose Down
DELETE FROM user_permissions WHERE permission NOT IN (1, 2, 3, 4);
ALTER TABLE user_permissions DROP CONSTRAINT IF EXISTS user_permissions_permission_check;
ALTER TABLE user_permissions ADD CONSTRAINT user_permissions_permission_check
    CHECK (permission IN (1, 2, 3, 4));
