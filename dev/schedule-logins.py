"""Seed local schedule readers and exercise the complete personal-calendar lifecycle."""
import argparse
import json
import subprocess
import sys
import tempfile
import time
from datetime import date, timedelta
from uuid import NAMESPACE_URL, uuid4, uuid5
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener


group = "ДЕМО-101"
teacher = "demo-biochemistry"
scheduler = "demo-scheduler"
other_teacher = "demo-instructor-2"
other_student = "demo-student-3"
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
    for login in [scheduler, teacher, *students, other_teacher, other_student]:
        _, book = students.get(login, (None, None))
        student_group = group
        if login == other_student:
            book, student_group = "1026983", "ДЕМО-102"
        role = "USER_ROLE_STAFF" if login == scheduler else "USER_ROLE_STUDENT" if book else "USER_ROLE_TEACHER"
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
        if login == scheduler:
            groups = mdm("UserService", "UserPermissionGroupFetch", {}).get("groups", [])
            office, = [g for g in groups if g["name"] == "Расписание: отдел расписания"]
            assigned = linked.get("permissionIds", [])
            if office["id"] not in assigned:
                mdm("UserService", "UserPermissionGroupsSet", {"id": linked["id"], "groupIds": [*assigned, office["id"]]})
        elif book:
            query = {"recordBook": book, "studentGroup": student_group, "profileKind": "student",
                     "activeStudentsOnly": True, "limit": 2}
            def enrolled():
                return mdm("UserDirectoryService", "UserDirectoryFetch", query).get("users", [])
            matches = enrolled()
            if not matches:
                mdm("UserService", "StudentCreate", {"userId": user["id"], "group": student_group,
                    "recordBook": book, "status": "USER_STUDENT_STATUS_STUDYING",
                    "educationForm": "USER_STUDENT_EDUCATION_FORM_BUDGET"})
                matches = enrolled()
            if [m["uuid"] for m in matches] != [linked["uuid"]]:
                raise ValueError(f"{login}: не удалось подтвердить зачисление")
        else:
            employee = mdm("UserService", "EmployeeCreate", {"userId": linked["id"],
                "department": "USER_EMPLOYEE_DEPARTMENT_KAFEDRA_BIOLOGICHESKOI_KHIMII_I_KLINICHESKOI_LABORATORNOI_DIAGNOSTIKI",
                "position": "USER_EMPLOYEE_POSITION_ASSISTENT", "status": "USER_PRESENCE_STATUS_AVAILABLE"})
            if not employee.get("success"):
                raise ValueError(f"{login}: кадровое назначение не подтверждено")
            if login == teacher:
                teacher_id = linked["uuid"]
        print(f"{login} — профиль и привязка готовы" +
              (f", группа {student_group}" if book else ""))
    return teacher_id


def new_demo_period(catalog):
    # Use a past period so new test runs never become the default working semester.
    end = date(date.today().year, 1, 1) - timedelta(days=1)
    start = end - timedelta(days=end.weekday() + 28)
    holidays = {day["date"] for day in catalog.get("holidays", [])}
    while start.year >= 1900:
        first, last = start.isoformat(), (start + timedelta(days=27)).isoformat()
        if not any(t["dateFrom"] <= last and first <= t["dateTo"] for t in catalog.get("terms", [])) and not any(
                first <= h <= last for h in holidays):
            return start
        start -= timedelta(weeks=1)
    raise ValueError("нет свободных четырёх недель для демонстрационного семестра")


def check_calendars(stage, sessions, period, expected):
    for login, cookie in sessions.items():
        subgroup = students[login][0] if login in students else None
        visible = {key: value for key, value in expected.items()
                   if login not in (other_teacher, other_student) and
                   (not subgroup or not value["subgroup"] or value["subgroup"] == subgroup)}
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
                        or details["startMinute"] != want["start"] or details["durationMinutes"] != 100
                        or details["roomId"] != want["room"] or details["instructorId"] != want["instructor"]
                        or not event.get("instructorName") or details["type"] != want["type"]
                        or audience != [(group, want["subgroup"])]):
                    raise ValueError(f"{stage}, {login}: неверные данные пары {event['id']}")
    print(f"{stage} — проверены личные календари двух преподавателей и трёх студентов")


def run_scenario(office, sessions, instructor):
    catalog = schedule("CatalogFetch", {}, office)["catalog"]
    start = new_demo_period(catalog)
    first = start.isoformat()
    next_day = (start + timedelta(days=1)).isoformat()
    last = (start + timedelta(days=27)).isoformat()
    term = {"id": "demo-readers-" + uuid4().hex, "name": "Приёмка личных календарей · " + first,
            "dateFrom": first, "dateTo": last}
    subject = {"id": "demo-readers-biochemistry", "name": "Биохимия (приёмка личных календарей)"}
    site = {"id": "demo-readers-site", "name": "Корпус для проверки личных календарей", "address": "Демостенд"}
    room = {"id": "demo-readers-room", "site": site, "name": "Учебная аудитория", "capacity": 60,
            "opensAt": 480, "closesAt": 1080}
    schedule("CatalogSave", {"catalog": {"terms": [term], "subjects": [subject], "sites": [site], "rooms": [room]}}, office)
    print(f"Демо-семестр: {portal_url}?from={first}&to={last}", flush=True)
    for subgroup, book in students.values():
        assign(subgroup, book, first, last, office)
    period = {"dateFrom": first, "dateTo": last}
    expected = {}
    drafts = {}
    position = schedule("WorkloadSave", {"item": {"termId": term["id"], "subjectId": subject["id"],
        "type": "EVENT_TYPE_LECTURE", "instructorId": instructor, "audiences": [{"group": group, "course": 1}],
        **period, "plannedHours": 8, "hoursPerClass": 2}}, office)["item"]
    dates = [(start + timedelta(weeks=i)).isoformat() for i in range(4)]
    schedule("CatalogSave", {"catalog": {"bookings": [{"id": uuid4().hex, "roomId": room["id"],
        "date": dates[2], "startMinute": 555, "durationMinutes": 30, "title": "Бронь для приёмки"}]}}, office)
    day = {"workloadId": position["id"], "revision": position["revision"], "date": first, "expectedAttendance": 2}
    series = {**day, "repeat": {"dateTo": last, "weekday": 1, "recurrence": "RECURRENCE_WEEKLY"}}
    slot = {"day": series, "startMinute": 510, "roomId": room["id"]}
    preview = schedule("WorkloadGridFetch", slot, office)["dates"]
    free = [d["date"] for d in preview if not d.get("blockers")]
    if [d["date"] for d in preview] != dates or free != [dates[0], dates[1], dates[3]]:
        raise ValueError("предпросмотр не выделил три свободные даты и одну дату с бронью")
    def balance(draft, published):
        row, = schedule("WorkloadFetch", {"termId": term["id"]}, office)["items"]
        if (row["plannedHours"], row.get("draftHours", 0), row.get("publishedHours", 0)) != (8, draft, published):
            raise ValueError("расхождение часов нагрузки")
    placement = {**slot, "selectedDates": free, "requestId": str(uuid4())}
    placed = schedule("WorkloadPlace", placement, office)["eventIds"]
    if len(placed) != 3 or schedule("WorkloadPlace", placement, office)["eventIds"] != placed:
        raise ValueError("повтор размещения изменил серию")
    balance(6, 0)
    fourth = schedule("WorkloadPlace", {"day": {**day, "date": dates[2]}, "startMinute": 750,
        "roomId": room["id"], "requestId": str(uuid4())}, office)["eventId"]
    balance(8, 0)
    for event_id, event_date in zip([*placed, fourth], [*free, dates[2]]):
        expected[event_id] = {"date": event_date, "start": 750 if event_id == fourth else 510,
            "room": room["id"], "instructor": instructor, "type": "EVENT_TYPE_LECTURE", "subgroup": "",
            "status": "EVENT_STATUS_PUBLISHED"}
    check_calendars("Черновики нагрузки скрыты", sessions, period, {})
    for event_id, publish_series in [(placed[0], True), (fourth, False)]:
        result = schedule("EventPublish", {"id": event_id, "revision": 1, "series": publish_series}, office)
        if {e["id"] for e in result.get("events", [])} != set(placed if publish_series else [fourth]):
            raise ValueError("публикация нагрузки не подтверждена")
    balance(0, 8)
    check_calendars("Четыре занятия из нагрузки", sessions, period, expected)
    for subgroup, minute in [("1", 660), ("2", 780)]:
        kind = "EVENT_TYPE_CLASS"
        details = {"termId": term["id"], "subjectId": subject["id"], "type": kind, "instructorId": instructor,
                   "audiences": [{"group": group, "subgroup": subgroup, "course": 1}], "date": first,
                   "roomId": room["id"], "startMinute": minute, "durationMinutes": 100, "expectedAttendance": 2}
        event, = schedule("EventSave", {"details": details}, office)["events"]
        drafts[subgroup] = event
        expected[event["id"]] = {"date": first, "start": minute, "room": room["id"], "instructor": instructor,
                                 "type": kind, "subgroup": subgroup, "status": "EVENT_STATUS_PUBLISHED"}
    published = {}
    for subgroup, draft in drafts.items():
        result = schedule("EventPublish", {"id": draft["id"], "revision": draft["revision"]}, office)
        if [e["id"] for e in result.get("events", [])] != [draft["id"]]:
            raise ValueError(f"публикация: {result.get('issues', [])}")
        published[subgroup] = result["events"][0]
    check_calendars("Публикация", sessions, period, expected)
    practice = published["1"]
    result = schedule("EventMove", {"eventId": practice["id"], "revision": practice["revision"],
                      "date": next_day, "startMinute": 600, "roomId": room["id"], "reason": "Проверка переноса"}, office)
    moved = result.get("event")
    if not moved or moved["id"] != practice["id"]:
        raise ValueError(f"перенос: {result.get('issues', [])}")
    expected[moved["id"]].update(date=next_day, start=600)
    check_calendars("Перенос практикума подгруппы 1", sessions, period, expected)
    cancelled = schedule("EventCancel", {"eventId": moved["id"], "revision": moved["revision"],
                         "reason": "Проверка отмены"}, office)["event"]
    if cancelled["id"] != moved["id"]:
        raise ValueError("отмена изменила ID занятия")
    expected[moved["id"]]["status"] = "EVENT_STATUS_CANCELLED"
    check_calendars("Отмена практикума подгруппы 1", sessions, period, expected)


def seed_planner(office, instructor):
    term = {"id": "demo-office-2026", "name": "Учебное расписание · декабрь 2026",
            "dateFrom": "2026-11-30", "dateTo": "2026-12-27"}
    site = {"id": "demo-office-site", "name": "Учебный корпус", "address": "Учебный проспект, 2"}
    room = {"id": "demo-office-room", "site": site, "name": "Аудитория 214", "capacity": 30,
            "equipment": ["Проектор"], "opensAt": 480, "closesAt": 22 * 60 + 15}
    subject = {"id": "demo-office-subject", "name": "Биохимия"}
    catalog = schedule("CatalogFetch", {}, office)
    if catalog.get("academicDurations") != [45, 100, 145, 185, 255]:
        raise ValueError("справочник не вернул пять утверждённых длительностей")
    first, last = term["dateFrom"], term["dateTo"]
    for stored in catalog["catalog"].get("terms", []):
        if stored["dateFrom"] <= first and last <= stored["dateTo"]:
            term = stored
            break
        if (stored["dateFrom"] <= last and first <= stored["dateTo"]) or stored["id"] == term["id"]:
            raise ValueError(f"демо-период {first} — {last} несовместим с семестром {stored['id']}")
    subject = next((row for row in catalog["catalog"].get("subjects", [])
                    if row["name"].casefold() == subject["name"].casefold()), subject)
    resources = {key: [entry] for key, entry in [("terms", term), ("sites", site), ("rooms", room), ("subjects", subject)]
                 if not any(value["id"] == entry["id"] for value in catalog["catalog"].get(key, []))}
    current_room = next((entry for entry in catalog["catalog"].get("rooms", []) if entry["id"] == room["id"]), None)
    if current_room and current_room["closesAt"] == 18 * 60:
        resources["rooms"] = [{**current_room, "closesAt": room["closesAt"]}]
    if resources:
        schedule("CatalogSave", {"catalog": resources}, office)
    existing = {row["id"]: row for row in schedule("WorkloadFetch", {"termId": term["id"]}, office).get("items", [])}
    kinds = ["CONSULTATION", "LECTURE", "CLASS", "LAB", "PRACTICE"]
    for hours, kind in enumerate(kinds, start=1):
        row_id = str(uuid5(NAMESPACE_URL, f"{portal_url}/demo-office/{kind}"))
        if row_id in existing:
            continue
        item = {"id": row_id, "termId": term["id"], "subjectId": subject["id"], "instructorId": instructor,
                "type": "EVENT_TYPE_" + kind, "audiences": [{"group": group, "course": 1}],
                "dateFrom": first, "dateTo": last, "plannedHours": hours * 4, "hoursPerClass": hours}
        schedule("WorkloadSave", {"item": item}, office)
    sample = str(uuid5(NAMESPACE_URL, f"{portal_url}/demo-office/CONSULTATION"))
    sample_item = existing.get(sample, {})
    if sample_item.get("revision", 1) == 1 and not sample_item.get("publishedHours"):
        day = {"workloadId": sample, "revision": 1, "date": "2026-12-02"}
        grid = schedule("WorkloadGridFetch", {"day": day}, office)
        starts = [cell["startMinute"] for cell in grid.get("cells", [])
                  if cell["roomId"] == room["id"] and cell.get("availableCount", 0) > 0]
        drafts = grid.get("drafts", [])
        if sample_item.get("draftHours"):
            if len(drafts) != 1 or drafts[0]["revision"] != 1 or drafts[0]["details"]["roomId"] != room["id"]:
                raise ValueError("проверьте ранее размещённый черновик демо-консультации")
            starts = [drafts[0]["details"]["startMinute"]]
        if not starts:
            raise ValueError(f"для демо-консультации нет свободного времени в аудитории {room['name']} на {day['date']}")
        placed = schedule("WorkloadPlace", {"day": day, "roomId": room["id"], "startMinute": min(starts),
            "requestId": str(uuid5(NAMESPACE_URL, f"{portal_url}/demo-office/consultation-example"))}, office)
        view = schedule("ScheduleFetch", {"filter": {"dateFrom": day["date"]}, "includeDrafts": True}, office)
        event = next((e for e in view.get("events", []) if e["id"] == placed["eventId"]), None)
        if event and event["status"] == "EVENT_STATUS_DRAFT" and event["revision"] == 1:
            publication = schedule("EventPublish", {"id": event["id"], "revision": 1}, office)
            if not publication.get("events"):
                raise ValueError("проверочное занятие не прошло публикацию")
    print(f"Шахматка с нагрузкой на 1–5 ак. ч.: {portal_url}/planner?workload={term['id']}&from={first}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", action="store_true", help="подготовить профили и подготовить шахматку с нагрузкой и опубликованным занятием")
    args = parser.parse_args()
    users = json.loads(Path(__file__).with_name("adfs-mock").joinpath("users.json").read_text())
    directory = {u["login"]: u for u in users}
    with tempfile.TemporaryDirectory() as tmp:
        instructor = seed(directory)
        office = Path(tmp, scheduler)
        sign_in(directory[scheduler], office)
        wait_for_schedule(office)
        sessions = {}
        for login in [teacher, *students, other_teacher, other_student]:
            cookie = Path(tmp, login)
            sign_in(directory[login], cookie)
            schedule("ScheduleFetch", {"personal": True}, cookie)
            sessions[login] = cookie
            print(f"{login} — вход в личный календарь подтверждён")
        if args.seed:
            for subgroup, book in students.values():
                assign(subgroup, book, "2026-09-01", "2027-01-26", office)
            seed_planner(office, instructor)
        else:
            run_scenario(office, sessions, instructor)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as error:
        print(error.stderr.strip() if isinstance(error, subprocess.CalledProcessError) else str(error), file=sys.stderr)
        sys.exit(1)
