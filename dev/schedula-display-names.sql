BEGIN;
SELECT pg_advisory_xact_lock(731445253);

CREATE FUNCTION pg_temp.clean_group(code text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE code WHEN 'ДЕМО-101' THEN '115-ЛД' WHEN 'ДЕМО-102' THEN '116-ЛД'
        ELSE regexp_replace(code, '^ДЕМО-([1-6][0-9]{2}-ЛД)$', '\1') END
$$;
CREATE FUNCTION pg_temp.clean_audiences(audiences jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_set(a, '{Group}', to_jsonb(pg_temp.clean_group(a->>'Group'))) ORDER BY ord), '[]'::jsonb)
    FROM jsonb_array_elements(audiences) WITH ORDINALITY AS audiences(a, ord)
$$;

UPDATE academic_periods SET "group" = pg_temp.clean_group("group")
WHERE "group" <> pg_temp.clean_group("group");
UPDATE subgroup_memberships SET "group" = pg_temp.clean_group("group")
WHERE "group" <> pg_temp.clean_group("group");
UPDATE workload_items SET audiences = pg_temp.clean_audiences(audiences)
WHERE audiences::text LIKE '%ДЕМО-%' AND audiences <> pg_temp.clean_audiences(audiences);
UPDATE events SET audiences = pg_temp.clean_audiences(audiences)
WHERE audiences::text LIKE '%ДЕМО-%' AND audiences <> pg_temp.clean_audiences(audiences);
UPDATE changes SET before = jsonb_set(before, '{Audiences}', pg_temp.clean_audiences(before->'Audiences')),
                   after = jsonb_set(after, '{Audiences}', pg_temp.clean_audiences(after->'Audiences'))
WHERE jsonb_typeof(before->'Audiences') = 'array' AND jsonb_typeof(after->'Audiences') = 'array'
    AND ((before->'Audiences')::text LIKE '%ДЕМО-%' OR (after->'Audiences')::text LIKE '%ДЕМО-%');

UPDATE terms SET name = 'Осенний семестр 2026/27' WHERE id = 'demo-office-2026' AND name LIKE 'Демосеместр%';
UPDATE terms SET name = 'Архив расписания' WHERE id = 'demo-schedula-archive' AND name LIKE '% · демо';
UPDATE sites SET name = regexp_replace(name, ' · демо$', '') WHERE id LIKE 'demo-%' AND name LIKE '% · демо';
UPDATE sites SET address = 'Учебный проспект, 6' WHERE id = 'demo-readers-site' AND address = 'Демостенд';
UPDATE rooms SET name = regexp_replace(name, ' · демо$', '') WHERE id LIKE 'demo-%' AND name LIKE '% · демо';
UPDATE holidays SET name = 'Санитарный день' WHERE date = DATE '2026-12-27' AND name = 'Нерабочий день · демо';
COMMIT;
