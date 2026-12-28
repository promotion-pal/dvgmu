-- +goose Up
-- Revoke personal grants, including expired and legacy assignments.
-- Keep group membership, group permissions and task history intact.
DELETE FROM direction_access;
DELETE FROM queue_view_access;
DELETE FROM queue_assign_access;

-- +goose Down
-- Personal grants cannot be reconstructed or restored on rollback.
SELECT 1;
