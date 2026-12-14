-- +goose Up
-- Keep the existing student login available after attaching the employee profile.
INSERT INTO auth_identity_aliases(mdm_user_id, login)
SELECT 6, '2024139'
FROM auth_identities
WHERE mdm_user_id = 6 AND lower(email) = 'rostvac@gmail.com'
ON CONFLICT (login) DO NOTHING;

-- +goose Down
DELETE FROM auth_identity_aliases WHERE mdm_user_id = 6 AND login = '2024139';
