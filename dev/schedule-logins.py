"""Seed local schedule readers and exercise the complete personal-calendar lifecycle."""
import argparse
import json
import subprocess
import sys
import tempfile
import time
from datetime import date, timedelta
from uuid import uuid4
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener


group = "ДЕМО-101"
teacher = "demo-biochemistry"
students = {"demo-student-1": ("1", "1026981"), "demo-student-2": ("2", "1026982")}
schedule_url = "http://localhost:18200/contract.schedula.service.SchedulaService"
portal_url = "http://localhost:18300/lk/schedula"


class PortalError(ValueError):
    def __init__(self, operation, status, detail):
        self.status = status
        super().__init__(f"{operation}: HTTP {status}" + (f" — {detail}" if detail else ""))


def request(url, body, cookie_file, *options, login=False):
    response = subprocess.run(
        ["curl", "--silent", "--show-error", "--max-time", "10", "--noproxy", "*",
         "--cookie", str(cookie_file), "--cookie-jar", str(cookie_file), *options,
         "--data-binary", "@-", "--write-out", ("%{redirect_url}" if login else "") + "\n%{http_code}", url],
        input=body, capture_output=True, text=True, check=True,
    ).stdout
    data, status = response.rsplit("\n", 1)
    return int(status), data


def sign_in(user, cookie_file):
    cookie_file.touch(mode=0o600)
    status, redirect = request("http://localhost:18201/login", urlencode({
        "username": user["login"], "password": user["password"], "return": portal_url,
    }), cookie_file, "--output", "/dev/null", login=True)
    if status != 302 or redirect != portal_url:
        raise PortalError(user["login"], status, "обычный вход в кабинет не подтверждён")


def schedule(method, body, cookie_file):
    status, data = request(f"{schedule_url}/{method}", json.dumps(body), cookie_file,
                           "--header", "Content-Type: application/json")
    if status != 200:
        try:
            detail = json.loads(data).get("message", "")
        except ValueError:
            detail = ""
        raise PortalError(method, status, detail)
    return json.loads(data)


def wait_for_schedule(cookie_file):
    deadline = time.monotonic() + 45
    while True:
        try:
            schedule("CatalogFetch", {}, cookie_file)
            return
        except PortalError as error:
            if error.status not in (502, 503, 504) or time.monotonic() >= deadline:
                raise
            time.sleep(2)


def assign(subgroup, book, first, last, cookie_file):
    schedule("CatalogSave", {"subgroupAssignment": {
        "recordBook": book, "group": group, "subgroup": subgroup, "dateFrom": first, "dateTo": last,
    }}, cookie_file)


def seed(directory):
    local = build_opener(ProxyHandler({}))

    def mdm(service, method, value):
        # Same local MDM seed interface as dev/seed.sh.
        url = f"http://localhost:18205/contract.service.{service}/{method}"
        request = Request(url, data=json.dumps(value).encode(), headers={
            "Content-Type": "application/json", "Authorization": "Bearer dev-mdm-token",
        })
        with local.open(request, timeout=15) as response:
            return json.load(response)

    users = {u.get("email"): u for u in mdm("UserService", "UserFetch", {}).get("users", [])}
    teacher_id = None
    for login in [teacher, *students]:
        subgroup, book = students.get(login, (None, None))
        role = "USER_ROLE_STUDENT" if subgroup else "USER_ROLE_TEACHER"
        account = directory[login]
        user = users.get(account["email"])
        if user is None:
            created = mdm("UserService", "UserCreate", {
                "email": account["email"], "firstName": account["first_name"],
                "lastName": account["last_name"],
            })
            if not created.get("success"):
                raise ValueError(f"{login}: {created.get('message', 'ошибка создания профиля')}")
            user = {"id": created["id"]}
        roles = user.get("roles", [])
        if set(roles) - {role}:
            raise ValueError(f"{login}: у профиля есть дополнительные роли, проверьте демозапись")
        if role not in roles:
            mdm("UserService", "UserRolesSet", {"id": user["id"], "roles": [role]})
        guid = account["object_guid"]
        if user.get("adObjectId") != guid:
            link = mdm("UserLinkService", "UserADLinkBatch", {
                "links": [{"id": user["id"], "adObjectId": guid}],
            })
            if link.get("skipped"):
                raise ValueError(f"{login}: в MDM уже есть другая привязка входа")
        linked = mdm("UserService", "UserFetchByADObjectID", {"adObjectId": guid})["user"]
        if linked["id"] != user["id"]:
            raise ValueError(f"{login}: идентификатор входа не совпал с профилем")
        if subgroup:
            query = {"recordBook": book, "studentGroup": group, "profileKind": "student",
                     "activeStudentsOnly": True, "limit": 2}
            def enrolled():
                return mdm("UserDirectoryService", "UserDirectoryFetch", query).get("users", [])
            matches = enrolled()
            if not matches:
                mdm("UserService", "StudentCreate", {"userId": user["id"], "group": group,
                    "recordBook": book, "status": "USER_STUDENT_STATUS_STUDYING",
                    "educationForm": "USER_STUDENT_EDUCATION_FORM_BUDGET"})
                matches = enrolled()
            if [m["uuid"] for m in matches] != [linked["uuid"]]:
                raise ValueError(f"{login}: не удалось подтвердить зачисление")
        else:
            teacher_id = linked["uuid"]
        print(f"{login} — профиль и привязка готовы" +
              (f", группа {group}" if subgroup else ""))
    return teacher_id


def new_demo_week(catalog):
    # Use a past week so new test runs never become the default working semester.
    end = date(date.today().year, 1, 1) - timedelta(days=1)
    start = end - timedelta(days=end.weekday() + 7)
    holidays = {day["date"] for day in catalog.get("holidays", [])}
    while start.year >= 1900:
        first, last = start.isoformat(), (start + timedelta(days=6)).isoformat()
        if not any(t["dateFrom"] <= last and first <= t["dateTo"] for t in catalog.get("terms", [])) and not any(
                first <= h <= last for h in holidays):
            return start
        start -= timedelta(weeks=1)
    raise ValueError("нет свободной недели для демонстрационного семестра")


def check_calendars(stage, sessions, period, expected):
    for login, cookie in sessions.items():
        subgroup = students[login][0] if login in students else None
        visible = {key: value for key, value in expected.items()
                   if not subgroup or not value["subgroup"] or value["subgroup"] == subgroup}
        for personal in (True, False):
            data = schedule("ScheduleFetch", {"filter": period, "personal": personal, "includeDrafts": True}, cookie)
            if any(value for key, value in data.items() if key.startswith("can")) or data.get("workloadDraftIds"):
                raise ValueError(f"{stage}, {login}: доступны рабочие действия отдела")
            events = data.get("events", [])
            if data.get("transfers") or len(events) != len(visible) or {e["id"] for e in events} != visible.keys():
                raise ValueError(f"{stage}, {login}: состав личного календаря расходится с ожидаемым")
            for event in events:
                want = visible[event["id"]]
                details = event["details"]
                audience = [(a["group"], a.get("subgroup", "")) for a in details["audiences"]]
                if (event["status"] != want["status"] or details["date"] != want["date"]
                        or details["startMinute"] != want["start"] or details["durationMinutes"] != 90
                        or details["roomId"] != want["room"] or details["instructorId"] != want["instructor"]
                        or details["type"] != want["type"] or audience != [(group, want["subgroup"])]):
                    raise ValueError(f"{stage}, {login}: неверные данные пары {event['id']}")
    print(f"{stage} — проверены личные календари преподавателя и двух студентов")


def run_scenario(admin, sessions, instructor):
    catalog = schedule("CatalogFetch", {}, admin)["catalog"]
    start = new_demo_week(catalog)
    first = start.isoformat()
    next_day = (start + timedelta(days=1)).isoformat()
    last = (start + timedelta(days=6)).isoformat()
    term = {"id": "demo-readers-" + uuid4().hex, "name": "Приёмка личных календарей · " + first,
            "dateFrom": first, "dateTo": last}
    subject = {"id": "demo-readers-biochemistry", "name": "Биохимия (приёмка личных календарей)"}
    site = {"id": "demo-readers-site", "name": "Корпус для проверки личных календарей", "address": "Демостенд"}
    room = {"id": "demo-readers-room", "site": site, "name": "Учебная аудитория", "capacity": 60,
            "opensAt": 480, "closesAt": 1080}
    schedule("CatalogSave", {"catalog": {"terms": [term], "subjects": [subject], "sites": [site], "rooms": [room]}}, admin)
    print(f"Демо-семестр: {portal_url}?from={first}&to={last}", flush=True)
    for subgroup, book in students.values():
        assign(subgroup, book, first, last, admin)
    period = {"dateFrom": first, "dateTo": last}
    expected = {}
    drafts = {}
    for subgroup, minute in [("", 540), ("1", 660), ("2", 780)]:
        kind = "EVENT_TYPE_CLASS" if subgroup else "EVENT_TYPE_LECTURE"
        details = {"termId": term["id"], "subjectId": subject["id"], "type": kind, "instructorId": instructor,
                   "audiences": [{"group": group, "subgroup": subgroup, "course": 1}], "date": first,
                   "roomId": room["id"], "startMinute": minute, "durationMinutes": 90, "expectedAttendance": 2}
        event, = schedule("EventSave", {"details": details}, admin)["events"]
        drafts[subgroup] = event
        expected[event["id"]] = {"date": first, "start": minute, "room": room["id"], "instructor": instructor,
                                 "type": kind, "subgroup": subgroup, "status": "EVENT_STATUS_PUBLISHED"}
    check_calendars("Черновики скрыты", sessions, period, {})
    published = {}
    for subgroup, draft in drafts.items():
        result = schedule("EventPublish", {"id": draft["id"], "revision": draft["revision"]}, admin)
        if [e["id"] for e in result.get("events", [])] != [draft["id"]]:
            raise ValueError(f"публикация: {result.get('issues', [])}")
        published[subgroup] = result["events"][0]
    check_calendars("Публикация", sessions, period, expected)
    practice = published["1"]
    result = schedule("EventMove", {"eventId": practice["id"], "revision": practice["revision"],
                      "date": next_day, "startMinute": 600, "roomId": room["id"], "reason": "Проверка переноса"}, admin)
    moved = result.get("event")
    if not moved or moved["id"] != practice["id"]:
        raise ValueError(f"перенос: {result.get('issues', [])}")
    expected[moved["id"]].update(date=next_day, start=600)
    check_calendars("Перенос практикума подгруппы 1", sessions, period, expected)
    cancelled = schedule("EventCancel", {"eventId": moved["id"], "revision": moved["revision"],
                         "reason": "Проверка отмены"}, admin)["event"]
    if cancelled["id"] != moved["id"]:
        raise ValueError("отмена изменила ID занятия")
    expected[moved["id"]]["status"] = "EVENT_STATUS_CANCELLED"
    check_calendars("Отмена практикума подгруппы 1", sessions, period, expected)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", action="store_true", help="подготовить профили и проверить вход без создания семестра")
    args = parser.parse_args()
    users = json.loads(Path(__file__).with_name("adfs-mock").joinpath("users.json").read_text())
    directory = {u["login"]: u for u in users}
    with tempfile.TemporaryDirectory() as tmp:
        admin = Path(tmp, "admin")
        sign_in(directory["admin"], admin)
        wait_for_schedule(admin)
        instructor = seed(directory)
        sessions = {}
        for login in [teacher, *students]:
            cookie = Path(tmp, login)
            sign_in(directory[login], cookie)
            schedule("ScheduleFetch", {"personal": True}, cookie)
            sessions[login] = cookie
            print(f"{login} — вход в личный календарь подтверждён")
        if args.seed:
            for subgroup, book in students.values():
                assign(subgroup, book, "2026-09-01", "2027-01-26", admin)
        else:
            run_scenario(admin, sessions, instructor)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as error:
        print(error.stderr.strip() if isinstance(error, subprocess.CalledProcessError) else str(error), file=sys.stderr)
        sys.exit(1)
