"""Read-only comparison of Tasks settings. Pass Tasks and MDM DB containers for each stand."""

import argparse
import json
import subprocess
from collections import defaultdict


def read(container, query):
    # Use credentials from the DB container. Never export its environment or user records.
    result = subprocess.run(
        ["docker", "exec", "-i", container, "sh", "-ec",
         'exec psql -X -qAt -v ON_ERROR_STOP=1 -p "${DB_INTERNAL_PORT:-5432}" '
         '-U "$POSTGRES_USER" -d "$POSTGRES_DB"'],
        input=f"BEGIN READ ONLY; SET LOCAL statement_timeout='10s';\n{query}\nCOMMIT;",
        text=True, stdout=subprocess.PIPE, check=True,
    )
    if not result.stdout.strip():
        raise SystemExit(f'Нет данных в {container}. Проверьте соответствие базы сервису.')
    return json.loads(result.stdout)


CATALOG = """
SELECT json_build_object(
 'directions', (SELECT json_agg(json_build_array(id, code, name, active)) FROM directions),
 'queues', (SELECT json_agg(json_build_array(code, name, direction_id, active)) FROM queues),
 'services', (SELECT json_agg(json_build_array(direction_id, code, name, sla_completion_minutes, active))
              FROM services),
 'stages', (SELECT json_agg(json_build_array(s.direction_id,s.code,st->>'name',st->>'queue_code',
               st->'executor_group_ids',st ? 'executor_uuids',
               EXISTS(SELECT FROM task_access_sources a WHERE a.scope=q.direction_id::text AND a.role='executor'
                   AND (NOT (st ? 'executor_uuids' OR st ? 'executor_group_ids')
                        OR st->'executor_uuids' @> jsonb_build_array(a.user_uuid::text)
                        OR st->'executor_group_ids' @> to_jsonb(a.group_id)))))
            FROM services s JOIN service_workflows w ON w.service_id=s.id
            CROSS JOIN LATERAL jsonb_array_elements(w.stages) st
            LEFT JOIN queues q ON q.code=st->>'queue_code'),
 'grants', (SELECT json_agg(json_build_array(g.group_id, g.scope, g.role, g.expires_at,
                  coalesce(s.valid_until > now(), false),
                  (SELECT count(*) FROM task_group_members m WHERE m.group_id=g.group_id AND m.valid_until>now())))
            FROM task_group_grants g LEFT JOIN task_group_sync s USING(group_id)
            WHERE g.expires_at IS NULL OR g.expires_at>now())
);
"""


def snapshot(tasks, mdm):
    catalog = read(tasks, CATALOG)
    # dev renamed access_groups to user_permission_groups. In dormitory the latter
    # stores membership, while permission_groups holds the directory.
    table = read(mdm, """
        SELECT to_json(table_name) FROM information_schema.columns
        WHERE table_schema='public' AND column_name='name'
          AND table_name IN ('permission_groups','user_permission_groups','access_groups')
        ORDER BY CASE table_name WHEN 'permission_groups' THEN 1
                 WHEN 'user_permission_groups' THEN 2 ELSE 3 END LIMIT 1;
    """)
    if table not in ('permission_groups', 'user_permission_groups', 'access_groups'):
        raise SystemExit(f"Не найден справочник групп в {mdm}")
    groups = read(mdm, f"SELECT coalesce(json_agg(json_build_array(id,name)), '[]') FROM public.{table};")
    names = dict(groups)
    directions = {str(i): code for i, code, _, _ in catalog['directions']}
    queues = {code: directions.get(str(owner)) for code, _, owner, _ in catalog['queues'] or []}
    services = {(directions[str(owner)], code): (name, minutes, active)
                for owner, code, name, minutes, active in catalog['services'] or []}
    grants = defaultdict(list)
    for gid, scope, role, expiry, synced, members in catalog['grants'] or []:
        target = scope if role == 'view' else directions.get(scope)
        if not target or (role == 'view' and target not in queues):
            print(tasks, "Не найдена область доступа", scope, role, gid)
            continue
        grants[role, target].append((gid, names.get(gid), expiry, synced, members))
    for owner, code, stage, queue, ids, personal, ready in catalog['stages'] or []:
        if not ready or ids is not None or personal:
            print(tasks, directions[str(owner)], code, stage, queue,
                  'есть исполнитель' if ready else 'нет исполнителя',
                  'ограничение групп', [names.get(int(i), f'ID {i} не найден') for i in ids or []],
                  'личный фильтр', personal)
    return catalog, groups, services, grants, queues


def discover():
    # Show only routing metadata, never tokens or full docker inspect output.
    containers = subprocess.check_output(
        ['docker', 'ps', '-a', '--format', '{{.Names}}\t{{.Status}}'], text=True
    )
    for row in sorted(containers.splitlines()):
        name, _, status = row.partition('\t')
        if not name.endswith(('_tasks_api', '_mdm_api', '_tasks_db', '_mdm_db')):
            continue
        result = subprocess.run(
            ['docker', 'inspect', '-f', '{{index .Config.Labels "com.docker.compose.project.working_dir"}}', name],
            text=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        )
        project = result.stdout.strip() if result.returncode == 0 else '(не удалось прочитать метку Compose)'
        print(name, status, project)
        if name.endswith('_api'):
            result = subprocess.run(
                ['docker', 'exec', name, 'sh', '-c',
                 'mdm=${TASKS_MDM_URL#*://}; echo "  DB_HOST=${DB_HOST:-$POSTGRES_HOST} MDM=${mdm%%:*}"'],
                text=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            )
            if result.returncode == 0:
                print(result.stdout, end='')
            else:
                print('  контейнер недоступен для exec; проверьте его логи и состояние')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--discover', action='store_true', help='Показать каталоги Compose и адреса баз')
    parser.add_argument('--dev', nargs=2, metavar=('TASKS_DB','MDM_DB'))
    parser.add_argument('--prod', nargs=2, metavar=('TASKS_DB','MDM_DB'))
    args = parser.parse_args()
    if args.discover:
        discover()
        return
    if not args.dev or not args.prod or len(set(args.dev + args.prod)) != 4:
        parser.error('Укажите четыре разных контейнера')
    print('Сверка', *args.dev, '→', *args.prod, flush=True)
    _, _, reference, source, owners = snapshot(*args.dev)
    current, groups, services, grants, queues = snapshot(*args.prod)
    for _, code, label, active in current['directions']:
        print('Направление', code, label, 'включено' if active else 'выключено')
    for code, label, _, active in current['queues'] or []:
        print('Очередь', code, label, 'направление', queues[code], 'просмотр групп',
              len(grants['view', code]), 'включена' if active else 'выключена')
    for (role, scope), entries in sorted(grants.items()):
        for gid, name, _, synced, members in entries:
            print('Доступ прод', scope, role, name or f'Не найден ID prod {gid}',
                  'синхронизация', synced, 'участников', members)
    for target, entries in sorted(source.items()):
        role, scope = target
        if role == 'view' and (not owners.get(scope) or owners[scope] != queues.get(scope)):
            print('Проверить владельца очереди', scope)
            continue
        if role != 'view' and scope not in {d[1] for d in current['directions']}:
            print('Нет направления', scope)
            continue
        for gid, name, expiry, _, _ in entries:
            matches = [i for i, title in groups if title == name]
            if len(matches) != 1:
                print(scope, role, name or f'Не найден ID dev {gid}', 'совпадений в MDM prod', len(matches))
                continue
            existing = next((entry for entry in grants[target] if entry[0] == matches[0]), None)
            state = 'отсутствует' if not existing else 'есть' if existing[3] else 'нет синхронизации'
            print(scope, role, name, 'ID prod', matches[0], state,
                  'участников в Tasks', existing[4] if existing else '—', 'срок доступа dev', expiry or 'бессрочно')
    for key, (title, minutes, active) in sorted(services.items()):
        sample = reference.get(key)
        print(*key, title, 'прод (мин, включено)', minutes, active,
              'dev', sample if sample else 'нет совпадения по кодам направления и услуги')


if __name__ == '__main__':
    main()
