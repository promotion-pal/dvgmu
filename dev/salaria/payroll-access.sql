-- The retired prototype already used profile IDs 6–9 on some local volumes.
-- Keep those profiles and their audit references while giving the new fixtures their own IDs.
CREATE TEMP TABLE payroll_fixture_profiles ON COMMIT DROP AS
SELECT ('00000000-0000-4000-8000-' || lpad((f.number + CASE WHEN EXISTS (
    SELECT 1 FROM profiles WHERE id='00000000-0000-4000-8000-000000000006' AND name='Власов Павел'
) THEN 10 ELSE 0 END)::text,12,'0'))::uuid AS id, f.name, f.number
FROM (VALUES (6,'Волкова Мария'),(7,'Громов Алексей'),(8,'Лебедева Вера'),(9,'Смирнов Павел')) AS f(number,name);
INSERT INTO profiles SELECT id,name FROM payroll_fixture_profiles;
INSERT INTO payroll_access_managers SELECT id FROM payroll_fixture_profiles WHERE number=6;
INSERT INTO payroll_analytics_grants
SELECT f.id,g.permission,g.unit FROM payroll_fixture_profiles f
JOIN (VALUES (7,1,NULL::text),(8,2,'nursing'),(9,2,'it')) AS g(number,permission,unit) USING (number);
DROP TABLE payroll_fixture_profiles;
