-- An unnumbered record can originate from a name-only roster. Require a
-- verified owner for initial numbering and renumbering. Both IDs must agree.
LOCK TABLE payroll_posts IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE resolved ON COMMIT DROP AS
SELECT h.*,u.id AS owner,e.user_id AS previous_owner,e.department AS previous_unit
FROM hr_posts h
LEFT JOIN payroll_posts e USING(source_key)
LEFT JOIN users u ON (
    (h.user_uuid IS NOT NULL AND u.uuid=h.user_uuid)
    OR (h.ad_object_id IS NOT NULL AND u.ad_object_id=h.ad_object_id)
    OR (h.user_uuid IS NULL AND h.ad_object_id IS NULL AND u.id=e.user_id
        AND e.employee_number=btrim(h.employee_number))
) AND (h.user_uuid IS NULL OR u.uuid=h.user_uuid)
  AND (h.ad_object_id IS NULL OR u.ad_object_id=h.ad_object_id);

DO $$
BEGIN
 IF EXISTS (SELECT FROM resolved WHERE user_uuid IS NULL AND ad_object_id IS NULL AND owner IS NULL)
 THEN RAISE EXCEPTION 'Для назначения или смены табельного номера укажите UUID пользователя или objectGUID'; END IF;
 IF NOT EXISTS (SELECT FROM resolved) THEN RAISE EXCEPTION 'Пустая кадровая выгрузка'; END IF;
 IF EXISTS (SELECT FROM resolved WHERE owner IS NULL OR
     (previous_owner IS NOT NULL AND (previous_owner<>owner OR previous_unit<>department)))
 THEN RAISE EXCEPTION 'Не удалось однозначно определить владельца или изменилось подразделение назначения'; END IF;
END $$;

INSERT INTO payroll_posts(source_key,user_id,department,position,employee_number,
                      payroll_organization,payroll_department,payroll_position,payroll_first,payroll_last,payroll_legacy_assignment,created_at,updated_at)
SELECT source_key,owner,department,position,btrim(employee_number),
       btrim(organization),btrim(department_title),btrim(position_title),first_period,last_period,nullif(btrim(legacy_assignment),''),now(),now()
FROM resolved
ON CONFLICT(source_key) WHERE source_key IS NOT NULL DO UPDATE SET
 position=excluded.position,employee_number=excluded.employee_number,
 payroll_organization=excluded.payroll_organization,payroll_department=excluded.payroll_department,
 payroll_position=excluded.payroll_position,
 payroll_first=coalesce(excluded.payroll_first,payroll_posts.payroll_first),
 payroll_last=coalesce(excluded.payroll_last,payroll_posts.payroll_last),
 payroll_legacy_assignment=coalesce(excluded.payroll_legacy_assignment,payroll_posts.payroll_legacy_assignment),updated_at=now()
WHERE (payroll_posts.position, payroll_posts.employee_number, payroll_posts.payroll_organization,
       payroll_posts.payroll_department, payroll_posts.payroll_position)
 IS DISTINCT FROM (excluded.position, excluded.employee_number, excluded.payroll_organization,
                   excluded.payroll_department, excluded.payroll_position)
 OR (excluded.payroll_first IS NOT NULL AND payroll_posts.payroll_first IS DISTINCT FROM excluded.payroll_first)
 OR (excluded.payroll_last IS NOT NULL AND payroll_posts.payroll_last IS DISTINCT FROM excluded.payroll_last)
 OR (excluded.payroll_legacy_assignment IS NOT NULL AND payroll_posts.payroll_legacy_assignment IS DISTINCT FROM excluded.payroll_legacy_assignment);

DO $$
BEGIN
 IF EXISTS (
   SELECT FROM payroll_posts WHERE employee_number IN (SELECT btrim(employee_number) FROM resolved)
   GROUP BY replace(lower(btrim(regexp_replace(payroll_organization,'[[:space:]]+',' ','g'))),'ё','е'),
            employee_number HAVING count(DISTINCT user_id)>1
 ) THEN RAISE EXCEPTION 'Один табельный номер в организации присвоен разным людям'; END IF;
END $$;
SELECT count(*) AS appointments, count(DISTINCT owner) AS people FROM resolved;
