"""Rehearse the building 2 cutover on local copies in one PostgreSQL container."""

import argparse
import csv
import json
import re
import subprocess
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).parent
LEGACY = "dormitory"
TARGET = "fesmu_infrastructure"


def sql(container, database, query):
    result = subprocess.run(
        ["docker", "exec", "-i", container, "psql", "-XqAt", "-U", "postgres",
         "-d", database, "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=terse"],
        input="SET lock_timeout='10s';\n" + query, text=True, capture_output=True,
    )
    if result.returncode:
        raise SystemExit(f"{database}: {result.stderr.strip()}")
    return result.stdout.strip()


def roster(path):
    rows = {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if reader.fieldnames != ["record_book", "room"]:
            raise SystemExit("Нужны столбцы record_book,room")
        for row in reader:
            book, room = row["record_book"], row["room"]
            if (None in row or not re.fullmatch("[0-9]{7}", book or "") or book in rows
                    or not re.fullmatch("[0-9]{3,4}", room or "") or not 100 <= int(room) <= 5099):
                raise SystemExit(f"Проверьте заселение в строке {reader.line_num}")
            rows[book] = int(room)
    if not rows:
        raise SystemExit("Список заселения пуст")
    return rows


def match(container, residents):
    books = ",".join(f"'{book}'" for book in residents)
    records = sql(container, "mdm", f"""
        SELECT btrim(s.record_book), min(s.user_id), count(*)
        FROM students s JOIN users u ON u.id=s.user_id
        WHERE u.status=1 AND s.status IN (1,4) AND btrim(s.record_book) IN ({books})
        GROUP BY btrim(s.record_book);
    """)
    users = {}
    for line in records.splitlines():
        book, user, count = line.split("|")
        if count == "1":
            users[book] = int(user)
    for i, book in enumerate(residents, 2):
        if book not in users:
            raise SystemExit(f"Нет однозначного действующего профиля MDM для строки {i}")
    if len(set(users.values())) != len(users):
        raise SystemExit("Несколько строк заселения соответствуют одному пользователю MDM")
    return users


def run(container, path, mode, start):
    if not re.fullmatch("[a-zA-Z0-9][a-zA-Z0-9_.-]*", container):
        raise SystemExit("Укажите имя контейнера")
    isolation = subprocess.check_output(
        ["docker", "inspect", "--type", "container", "--format",
         '{{index .Config.Labels "campus-dormitory-local"}} {{.HostConfig.NetworkMode}}', container], text=True,
    ).strip()
    if isolation != "true none":
        raise SystemExit("Нужен контейнер с --network none и меткой campus-dormitory-local=true")
    residents = roster(path)
    users = match(container, residents)
    if mode == "transfer":
        run_target(container, residents, users, start, "check")
        sql(container, LEGACY, (ROOT / "freeze.sql").read_text())
    run_target(container, residents, users, start, mode)


def run_target(container, residents, users, start, mode):
    if mode != "check":
        frozen = sql(container, LEGACY, """
            SELECT count(*) FROM pg_trigger
            WHERE tgrelid='dormitory_registrations'::regclass
              AND tgname='campus_read_only' AND tgenabled='A'
              AND tgfoid=to_regprocedure('campus_read_only()')
              -- BEFORE STATEMENT, INSERT | DELETE | UPDATE | TRUNCATE, no column filter
              AND tgtype=(2 | 4 | 8 | 16 | 32) AND tgqual IS NULL AND tgattr=''::int2vector;
        """)
        if frozen != "1":
            raise SystemExit("Старый ввод не закрыт")
    records = sql(container, LEGACY, f"""
        SELECT json_build_array(d.id, btrim(d.record_book), btrim(u.record_book), d.room, d.floor,
                                d.duty_date, d.by_admin, d.created_at, d.updated_at)
        FROM dormitory_registrations d LEFT JOIN users u ON u.id=d.user_id
        WHERE d.duty_date >= DATE '{start}' ORDER BY d.id;
    """)
    duties = []
    for line in records.splitlines():
        key, book, profile_book, room, floor, day, admin, created, updated = json.loads(line)
        if book and profile_book and book != profile_book:
            raise SystemExit(f"Сверьте зачётку в прежнем дежурстве ID {key} с профилем жильца")
        book = book or profile_book
        if book not in users or room != residents[book]:
            raise SystemExit(f"Сверьте зачётку и комнату в прежнем дежурстве ID {key}")
        if floor != room // 100:
            raise SystemExit(f"Сверьте этаж в прежнем дежурстве ID {key}")
        duties.append(f"{users[book]}\t{day}\t{admin}\t{created}\t{updated}\n")
    rooms = "".join(f"{users[book]}\t{room}\n" for book, room in residents.items())
    query = (ROOT / "transfer.sql").read_text().replace("__RESIDENTS__", rooms).replace("__DUTIES__", "".join(duties))
    sql(container, TARGET, f"\\set mode {mode}\n\\set start {start}\n" + query)
    print(f"{mode} — проживающих {len(users)}, дежурств с {start} включительно {len(duties)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["check", "transfer", "enable"])
    parser.add_argument("container")
    parser.add_argument("roster", type=Path)
    args = parser.parse_args()
    run(args.container, args.roster, args.mode, datetime.now(ZoneInfo("Asia/Vladivostok")).date())
