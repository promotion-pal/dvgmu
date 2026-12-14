-- +goose Up
-- Keep the existing account/password, while redirecting both the generated
-- email and record-book login from the duplicate seeded student identity.
INSERT INTO auth_identity_aliases(mdm_user_id, login)
SELECT 6, login
FROM (
    SELECT email AS login FROM auth_identities WHERE mdm_user_id = 6 AND lower(email) = 'rostvac@gmail.com'
    UNION
    SELECT email AS login FROM auth_identities WHERE mdm_user_id = 1005645
    UNION
    SELECT login FROM auth_identity_aliases WHERE mdm_user_id = 1005645
) AS logins
WHERE EXISTS (SELECT 1 FROM auth_identities WHERE mdm_user_id = 6 AND lower(email) = 'rostvac@gmail.com')
ON CONFLICT (login) DO UPDATE SET mdm_user_id = EXCLUDED.mdm_user_id;

DELETE FROM auth_identities
WHERE mdm_user_id = 1005645
  AND EXISTS (SELECT 1 FROM auth_identities WHERE mdm_user_id = 6 AND lower(email) = 'rostvac@gmail.com');

UPDATE auth_identities
SET email = 'konoplev_rr@fesmu.ru', updated_at = now()
WHERE mdm_user_id = 6 AND lower(email) = 'rostvac@gmail.com';

-- +goose Down
-- No-op: merged login aliases and credentials should remain with the unified account.
