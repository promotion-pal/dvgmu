-- +goose Up
-- Set the requested initial password for the seeded student cohort.
UPDATE auth_identities
SET password_hash = '$2a$10$1CYzLWQjh4yADIgEZ5on6OF1zd8HgIK/yY86EULI4mhiJGnm0TjTe', updated_at = now()
WHERE mdm_user_id BETWEEN 1000008 AND 1008426;

-- +goose Down
-- No-op: credentials may already have been changed by users.
