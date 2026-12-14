-- +goose Up
-- MDM links these staffing profiles to the existing student users; retain each student's
-- identity and password, and remove redundant employee-only Auth identities.
DELETE FROM auth_identities WHERE mdm_user_id IN (2000001, 2000004, 2000038, 2000048, 2000079, 2000084, 2000093, 2000101, 2000121, 2000129, 2000151, 2000174, 2000193, 2000211, 2000275, 2000318, 2000370, 2000380, 2000417, 2000420, 2000440, 2000471, 2000513, 2000519, 2000533, 2000598, 2000603, 2000624, 2000641, 2000642, 2000644, 2000705, 2000746, 2000772, 2000786, 2000802, 2000890, 2000921);

-- +goose Down
-- No-op: these identities were merged into student accounts.
