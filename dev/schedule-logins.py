"""Seed local schedule readers and exercise the complete personal-calendar lifecycle."""
import argparse
import json
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from datetime import date, timedelta
from uuid import NAMESPACE_URL, uuid4, uuid5
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener


group = "115-ЛД"
second_group = "116-ЛД"
teacher = "demo-biochemistry"
scheduler = "demo-scheduler"
head = "demo-department-head"
biochemistry_department = 30
other_teacher = "demo-instructor-2"
other_student = "demo-student-3"
students = {"demo-student-1": ("1", "1026981"), "demo-student-2": ("2", "1026982")}
demo_group_size = 6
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


def assign(subgroup, book, first, last, cookie_file, student_group=group):
    schedule("CatalogSave", {"subgroupAssignment": {
        "recordBook": book, "group": student_group, "subgroup": subgroup, "dateFrom": first, "dateTo": last,
    }}, cookie_file)


def assign_event_instructor(event, instructor, office):
    if event["revision"] != 1 or event["details"].get("instructorId"):
        return event
    details = {**event["details"], "instructorId": instructor}
    return schedule("EventSave", {"id": event["id"], "revision": event["revision"], "details": details}, office)["events"][0]


local = build_opener(ProxyHandler({}))


def mdm(service, method, value):
    url = f"http://localhost:18205/contract.service.{service}/{method}"
    request = Request(url, data=json.dumps(value).encode(), headers={
        "Content-Type": "application/json", "Authorization": "Bearer dev-mdm-token",
    })
    with local.open(request, timeout=15) as response:
        return json.load(response)


def update_name(user, first_name, last_name):
    fields = {key: user[key] for key in ("id", "email", "patronymic", "birthday", "phone") if key in user}
    mdm("UserService", "UserUpdate", {**fields, "firstName": first_name, "lastName": last_name})


def seed(directory):
    users = {u.get("email"): u for u in mdm("UserService", "UserFetch", {}).get("users", [])}
    instructors = {}
    for login in [scheduler, head, teacher, *students, other_teacher, other_student]:
        _, book = students.get(login, (None, None))
        student_group = group
        if login == other_student:
            book, student_group = "1026983", second_group
        role = "USER_ROLE_STAFF" if login in (scheduler, head) else "USER_ROLE_STUDENT" if book else "USER_ROLE_TEACHER"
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
        elif user.get("lastName") == "Демонстрационный":
            update_name(user, account["first_name"], account["last_name"])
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
        if login in (scheduler, head):
            groups = mdm("UserService", "UserPermissionGroupFetch", {}).get("groups", [])
            name = "Расписание: заведующий кафедрой" if login == head else "Расписание: отдел расписания"
            office, = [g for g in groups if g["name"] == name]
            assigned = linked.get("permissionIds", [])
            if office["id"] not in assigned:
                mdm("UserService", "UserPermissionGroupsSet", {"id": linked["id"], "groupIds": [*assigned, office["id"]]})
        if login == scheduler:
            continue
        if book:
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
                "position": "USER_EMPLOYEE_POSITION_ZAVEDUYUSHCHIY_KAFEDROY" if login == head else "USER_EMPLOYEE_POSITION_ASSISTENT",
                "status": "USER_PRESENCE_STATUS_AVAILABLE"})
            if not employee.get("success"):
                raise ValueError(f"{login}: кадровое назначение не подтверждено")
            if login != head:
                instructors[login] = linked["uuid"]
        print(f"{login} — профиль и привязка готовы" +
              (f", группа {student_group}" if book else ""))
    return instructors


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
    site = {"id": "demo-readers-site", "name": "Корпус для проверки личных календарей", "address": "Учебный проспект, 6"}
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
        "type": "EVENT_TYPE_LECTURE", "departmentId": biochemistry_department, "audiences": [{"group": group, "course": 1}],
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
    view = schedule("ScheduleFetch", {"filter": period, "includeDrafts": True}, office)
    revisions = {event["id"]: assign_event_instructor(event, instructor, office)["revision"]
                 for event in view.get("events", []) if event["id"] in expected}
    for event_id, publish_series in [(placed[0], True), (fourth, False)]:
        result = schedule("EventPublish", {"id": event_id, "revision": revisions[event_id], "series": publish_series}, office)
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
    rows = [("CONSULTATION", group, 1), ("LECTURE", group, 2), ("CLASS", group, 3), ("LAB", group, 4),
            ("PRACTICE", group, 5), ("LECTURE", second_group, 2)]
    for kind, group_code, hours in rows:
        key = kind if group_code == group else f"{kind}-{group_code}"
        row_id = str(uuid5(NAMESPACE_URL, f"{portal_url}/demo-office/{key}"))
        current = existing.get(row_id)
        if current and (kind not in ("LECTURE", "CLASS") or current.get("departmentId") or
                        current.get("draftHours") or current.get("publishedHours")):
            continue
        item = current.copy() if current else {"id": row_id, "termId": term["id"], "subjectId": subject["id"],
                "type": "EVENT_TYPE_" + kind,
                "audiences": [{"group": group_code, "course": 1}],
                "dateFrom": first, "dateTo": last, "plannedHours": hours * 4, "hoursPerClass": hours}
        item["departmentId"] = biochemistry_department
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
            if len(drafts) != 1 or drafts[0]["revision"] not in (1, 2) or drafts[0]["details"]["roomId"] != room["id"]:
                raise ValueError("проверьте ранее размещённый черновик демо-консультации")
            starts = [drafts[0]["details"]["startMinute"]]
        if not starts:
            raise ValueError(f"для демо-консультации нет свободного времени в аудитории {room['name']} на {day['date']}")
        placed = schedule("WorkloadPlace", {"day": day, "roomId": room["id"], "startMinute": min(starts),
            "requestId": str(uuid5(NAMESPACE_URL, f"{portal_url}/demo-office/consultation-example"))}, office)
        view = schedule("ScheduleFetch", {"filter": {"dateFrom": day["date"]}, "includeDrafts": True}, office)
        event = next((e for e in view.get("events", []) if e["id"] == placed["eventId"]), None)
        if event and event["status"] == "EVENT_STATUS_DRAFT" and event["revision"] in (1, 2):
            event = assign_event_instructor(event, instructor, office)
            publication = schedule("EventPublish", {"id": event["id"], "revision": event["revision"]}, office)
            if not publication.get("events"):
                raise ValueError("проверочное занятие не прошло публикацию")
    schedule("DepartmentRoomSave", {"room": {"departmentId": biochemistry_department, "roomId": room["id"]}, "assigned": True}, office)
    print(f"Шахматка с нагрузкой на 1–5 ак. ч.: {portal_url}/planner?workload={term['id']}&from={first}")
    return term, subject


def seed_transfer_requests(office, department_cookie, term):
    item_id = str(uuid5(NAMESPACE_URL, f"{portal_url}/demo-office/CLASS"))
    item = next(row for row in schedule("WorkloadFetch", {"termId": term["id"]}, office)["items"]
                if row["id"] == item_id)
    requests = [
        ("2026-12-09", "2026-12-12", "У группы выездное занятие в исходное время"),
        ("2026-12-16", "2026-12-19", "Преподаватель участвует в заседании кафедры"),
    ]
    dates = [source for source, _, _ in requests]
    day = {"workloadId": item_id, "revision": item["revision"], "date": dates[0],
           "departmentId": biochemistry_department,
           "repeat": {"dateTo": dates[-1], "weekday": 3, "recurrence": "RECURRENCE_WEEKLY"}}
    placed = schedule("WorkloadPlace", {"day": day, "startMinute": 620, "selectedDates": dates,
        "requestId": str(uuid5(NAMESPACE_URL, f"{portal_url}/demo-office/transfer-examples"))}, office)
    event_ids = placed.get("eventIds", [])
    if len(event_ids) != len(requests):
        raise ValueError("не удалось разместить оба занятия для заявок на перенос")
    view = schedule("ScheduleFetch", {"filter": {"dateFrom": dates[0], "dateTo": dates[-1], "group": group},
                                      "includeDrafts": True}, office)
    events = {event["id"]: event for event in view.get("events", [])}
    for event_id, (source, target, reason) in zip(event_ids, requests):
        history = schedule("ChangeHistoryFetch", {"eventId": event_id}, office).get("changes", [])
        if any(change.get("requestingDepartmentId") == biochemistry_department and change.get("reason") == reason
               for change in history):
            continue
        event = events.get(event_id)
        if not event or event["details"]["date"] != source:
            raise ValueError(f"не найдено занятие для заявки на перенос с {source}")
        result = schedule("ChangeCreate", {"eventId": event_id, "revision": event["revision"],
            "type": "CHANGE_TYPE_MOVE", "requestingDepartmentId": biochemistry_department,
            "date": target, "startMinute": 840, "reason": reason}, department_cookie)
        if not result.get("change"):
            raise ValueError(f"заявка на перенос с {source} отклонена — {result.get('issues', [])}")
    print(f"Заявки на перенос: {portal_url}/planner?tab=transfers")


def seed_demo_catalog(office, term):
    catalog = schedule("CatalogFetch", {}, office)["catalog"]
    archive_id = "demo-schedula-archive"
    archive = next((entry for entry in catalog.get("terms", []) if entry["id"] == archive_id), None)
    if archive is None:
        start = date(2026, 10, 26)
        holidays = {date.fromisoformat(day["date"]) for day in catalog.get("holidays", [])}
        terms = [(date.fromisoformat(t["dateFrom"]), date.fromisoformat(t["dateTo"])) for t in catalog.get("terms", [])]
        end = start + timedelta(days=5)
        while any(first <= end and start <= last for first, last in terms) or any(start <= day <= end for day in holidays):
            start -= timedelta(weeks=1)
            end -= timedelta(weeks=1)
        archive = {"id": archive_id, "name": "Архив расписания", "dateFrom": start.isoformat(), "dateTo": end.isoformat()}

    subjects = {"histology": "Гистология, эмбриология, цитология", "simulation": "Симуляционная подготовка",
                "informatics": "Медицинская информатика", "care": "Основы ухода за пациентом"}
    subject_ids = {key: next((s["id"] for s in catalog.get("subjects", []) if s["name"].casefold() == name.casefold()),
                            "demo-schedula-" + key) for key, name in subjects.items()}
    campus = "demo-office-site"
    center = "demo-schedula-center"
    clinic = "demo-schedula-clinic"
    resources = {
        "terms": [archive],
        "subjects": [{"id": subject_ids[key], "name": name} for key, name in subjects.items()],
        "sites": [
            {"id": center, "name": "Симуляционный центр", "address": "Учебный проспект, 4"},
            {"id": clinic, "name": "Клиническая база", "address": "Клиническая улица, 8",
             "clinical": True, "meetingPoint": "Учебный вход, стойка регистрации"},
        ],
        "rooms": [
            {"id": "demo-schedula-hall", "site": {"id": campus}, "name": "Лекционный зал", "capacity": 90,
             "equipment": ["Проектор"], "opensAt": 480, "closesAt": 1200},
            {"id": "demo-schedula-lab", "site": {"id": campus}, "name": "Лаборатория 216", "capacity": 16,
             "equipment": ["Микроскопы"], "opensAt": 480, "closesAt": 1170},
            {"id": "demo-schedula-computer", "site": {"id": center}, "name": "Компьютерный класс", "capacity": 24,
             "equipment": ["Компьютеры", "Проектор"], "opensAt": 480, "closesAt": 1200},
            {"id": "demo-schedula-small", "site": {"id": center}, "name": "Кабинет наставника", "capacity": 2,
             "opensAt": 540, "closesAt": 1080},
            {"id": "demo-schedula-sim", "site": {"id": center}, "name": "Тренажёрный зал", "capacity": 12,
             "equipment": ["Симуляторы"], "opensAt": 480, "closesAt": 1140},
            {"id": "demo-schedula-ward", "site": {"id": clinic}, "name": "Учебная палата", "capacity": 8,
             "opensAt": 510, "closesAt": 1140},
        ],
        "periods": [
            {"id": "demo-schedula-" + key, "termId": term["id"], "audience": audience,
             "type": "PERIOD_TYPE_" + kind, "dateFrom": first, "dateTo": last}
            for key, audience, kind, first, last in [
                ("classes-101", {"group": group, "course": 1}, "CLASSES", "2026-11-30", "2026-12-25"),
                ("classes-102", {"group": second_group, "course": 1}, "CLASSES", "2026-11-30", "2026-12-24"),
                ("practice-101-1", {"group": group, "course": 1, "subgroup": "1"}, "PRACTICE", "2026-12-10", "2026-12-10"),
                ("exams-102", {"group": second_group, "course": 1}, "EXAMS", "2026-12-25", "2026-12-26"),
                ("break-101", {"group": group, "course": 1}, "HOLIDAYS", "2026-12-26", "2026-12-27"),
            ]
        ],
        "bookings": [
            {"id": "demo-schedula-hall-booking", "roomId": "demo-schedula-hall", "date": "2026-12-10",
             "startMinute": 540, "durationMinutes": 60, "title": "Методический совет"},
            {"id": "demo-schedula-preview-booking", "roomId": "demo-schedula-hall", "date": "2026-12-11",
             "startMinute": 750, "durationMinutes": 90, "title": "Подготовка к научной конференции"},
            {"id": "demo-schedula-sim-booking", "roomId": "demo-schedula-sim", "date": "2026-12-16",
             "startMinute": 840, "durationMinutes": 120, "title": "Обслуживание симуляторов"},
        ],
        "travelTimes": [{"fromSiteId": first, "toSiteId": last, "minutes": minutes} for first, last, minutes in [
            (campus, center, 15), (center, campus, 15), (campus, clinic, 35), (clinic, campus, 40),
            (center, clinic, 25), (clinic, center, 30),
        ]],
    }
    keys = {"travelTimes": ("fromSiteId", "toSiteId")}
    additions = {}
    for kind, entries in resources.items():
        fields = keys.get(kind, ("id",))
        existing = {tuple(entry[field] for field in fields) for entry in catalog.get(kind, [])}
        missing = [entry for entry in entries if tuple(entry[field] for field in fields) not in existing]
        if missing:
            additions[kind] = missing
    holiday = "2026-12-27"
    if term["id"] == "demo-office-2026" and not any(
            row["date"] == holiday for kind in ("holidays", "bookings") for row in catalog.get(kind, [])):
        occupied = schedule("ScheduleFetch", {"filter": {"dateFrom": holiday}, "includeDrafts": True}, office)
        if not any(e["details"].get("date") == holiday for e in occupied.get("events", [])):
            additions["holidays"] = [{"date": holiday, "name": "Санитарный день"}]
    if additions:
        schedule("CatalogSave", {"catalog": additions}, office)
    return archive, subject_ids


@dataclass(frozen=True)
class DemoWorkload:
    key: str
    subject: str
    kind: str
    audiences: tuple[dict, ...]
    hours: int
    plan: int
    dates: tuple[str, ...] = ()
    room: str = ""
    start: int = 0
    instructor: str | None = teacher
    equipment: tuple[str, ...] = ()
    publish: bool = True
    department: str = ""


def seed_demo_workload(office, instructors, term, first, last, rows, course=None):
    items = {row["id"]: row for row in schedule("WorkloadFetch", {"termId": term["id"]}, office).get("items", [])}
    catalog = schedule("CatalogFetch", {"summaryOnly": True}, office)["catalog"]
    department_by_subject = {row["id"]: row.get("departmentId") or biochemistry_department for row in catalog.get("subjects", [])}
    placements = {}
    for row in rows:
        key = f"{portal_url}/demo-schedula/{row.key}"
        item_id = str(uuid5(NAMESPACE_URL, key))
        item = items.get(item_id)
        if item is None:
            item = schedule("WorkloadSave", {"item": {"id": item_id, "termId": term["id"], "subjectId": row.subject,
                "type": "EVENT_TYPE_" + row.kind, "audiences": row.audiences, "departmentId": department_by_subject[row.subject],
                "dateFrom": first, "dateTo": last, "plannedHours": row.plan, "hoursPerClass": row.hours,
                "equipment": row.equipment}}, office)["item"]
        if not row.dates or item["revision"] != 1:
            continue
        day = {"workloadId": item_id, "revision": 1, "date": row.dates[0]}
        if row.department:
            day["department"] = row.department
        if not row.room:
            day["departmentId"] = department_by_subject[row.subject]
        slot = {"day": day, "roomId": row.room, "startMinute": row.start,
                "requestId": str(uuid5(NAMESPACE_URL, key + "/placement"))}
        if len(row.dates) > 1 or not row.room:
            day["repeat"] = {"dateTo": row.dates[-1], "weekday": date.fromisoformat(row.dates[0]).isoweekday(),
                             "recurrence": "RECURRENCE_WEEKLY"}
            slot["selectedDates"] = row.dates
        placed = schedule("WorkloadPlace", slot, office)["eventIds"]
        placements[row.key] = (row, placed)

    period = {"dateFrom": first, "dateTo": last}
    if course is not None:
        period["course"] = course
    view = schedule("ScheduleFetch", {"filter": period, "includeDrafts": True}, office)
    events = {event["id"]: event for event in view.get("events", [])}
    for key, (row, ids) in placements.items():
        if row.instructor is None:
            continue
        instructor = instructors[row.instructor]
        ready = []
        for event_id in ids:
            event = events.get(event_id)
            if not event or event["status"] != "EVENT_STATUS_DRAFT":
                continue
            event = assign_event_instructor(event, instructor, office)
            events[event_id] = event
            if event["revision"] in (1, 2) and event["details"].get("instructorId") == instructor:
                ready.append(event_id)
        if not row.publish:
            continue
        if len(ids) > 1 and ready == ids:
            result = schedule("EventPublish", {"id": ids[0], "revision": events[ids[0]]["revision"], "series": True}, office)
            if {event["id"] for event in result.get("events", [])} != set(ids):
                raise ValueError(f"{key}: публикация серии отклонена — {result.get('issues', [])}")
            events.update((event["id"], event) for event in result["events"])
            continue
        for event_id in ready:
            result = schedule("EventPublish", {"id": event_id, "revision": events[event_id]["revision"]}, office)
            if not result.get("events"):
                raise ValueError(f"{key}: публикация отклонена — {result.get('issues', [])}")
            events[event_id] = result["events"][0]
    return {key: events.get(ids[0]) for key, (row, ids) in placements.items() if row.publish}


def seed_demo(office, instructors, term, biochemistry):
    archive, subjects = seed_demo_catalog(office, term)
    first, last = "2026-11-30", "2026-12-27"
    group_one = {"group": group, "course": 1}
    group_two = {"group": second_group, "course": 1}
    subgroup_one = ({**group_one, "subgroup": "1"},)
    subgroup_two = ({**group_one, "subgroup": "2"},)
    thursdays = ("2026-12-03", "2026-12-10", "2026-12-17", "2026-12-24")
    fridays = ("2026-12-04", "2026-12-11", "2026-12-18")
    hall, lab, computer, sim, ward = ("demo-schedula-" + room for room in ("hall", "lab", "computer", "sim", "ward"))
    rows = [
        DemoWorkload("stream", biochemistry, "LECTURE", (group_one, group_two), 2, 8, (thursdays[0], *thursdays[2:]),
                     hall, 510, instructor="thursday", equipment=("Проектор",)),
        DemoWorkload("subgroup-one", subjects["histology"], "LAB", subgroup_one, 2, 6, (thursdays[0], *thursdays[2:]),
                     lab, 660, instructor="thursday", equipment=("Микроскопы",)),
        DemoWorkload("subgroup-two", biochemistry, "CLASS", subgroup_two, 2, 8, thursdays, "demo-office-room", 660,
                     instructor=other_teacher),
        DemoWorkload("clinical", subjects["care"], "CLINICAL_CYCLE", subgroup_one, 5, 10, thursdays[1:3], ward, 870,
                     instructor="thursday", department="Кафедра сестринского дела"),
        DemoWorkload("simulation", subjects["simulation"], "PRACTICE", (group_two,), 4, 12, fridays, sim, 510,
                     instructor=other_teacher, equipment=("Симуляторы",)),
        DemoWorkload("informatics", subjects["informatics"], "CLASS", (group_two,), 2, 8,
                     (first, "2026-12-07", "2026-12-14", "2026-12-21"), computer, 810,
                     instructor=other_teacher, equipment=("Компьютеры",)),
        DemoWorkload("makeup", subjects["histology"], "MAKEUP", subgroup_one, 2, 4, ("2026-12-09",), lab, 990,
                     instructor="thursday"),
        DemoWorkload("cancelled-lab", subjects["histology"], "LAB", (group_two,), 2, 4, (fridays[0],), lab, 810,
                     instructor=other_teacher, equipment=("Микроскопы",)),
        DemoWorkload("lab-drafts", biochemistry, "LAB", subgroup_two, 3, 12, fridays, lab, 930,
                     equipment=("Микроскопы",), publish=False),
        DemoWorkload("evening-draft", subjects["informatics"], "CONSULTATION", (group_two,), 2, 2,
                     ("2026-12-16",), "demo-office-room", 1230, instructor=other_teacher, publish=False),
        DemoWorkload("exam", subjects["informatics"], "EXAM", (group_two,), 2, 2, ("2026-12-25",), computer, 630,
                     instructor=other_teacher, equipment=("Компьютеры",)),
        DemoWorkload("unplaced", subjects["histology"], "CLASS", (group_two,), 2, 8,
                     instructor=other_teacher, equipment=("Проектор",)),
    ]
    events = seed_demo_workload(office, instructors, term, first, last, rows)
    for key, source_date, method, details in [
        ("makeup", "2026-12-09", "EventMove", {"date": fridays[0], "roomId": lab, "startMinute": 690, "reason": "Перенос по согласованию с группой"}),
        ("cancelled-lab", fridays[0], "EventCancel", {"reason": "Преподаватель участвует в заседании кафедры"}),
    ]:
        event = events.get(key)
        if event and event["revision"] in (2, 3) and event["status"] == "EVENT_STATUS_PUBLISHED" and event["details"]["date"] == source_date:
            result = schedule(method, {"eventId": event["id"], "revision": event["revision"], **details}, office)
            if not result.get("event"):
                raise ValueError(f"{key}: {method} отклонён — {result.get('issues', [])}")

    archive_first, archive_last = archive["dateFrom"], archive["dateTo"]
    archive_third = (date.fromisoformat(archive_first) + timedelta(days=2)).isoformat()
    seed_demo_workload(office, instructors, archive, archive_first, archive_last, [
        DemoWorkload("archive-lecture", biochemistry, "LECTURE", (group_one, group_two), 2, 2, (archive_first,), hall, 510),
        DemoWorkload("archive-class", subjects["informatics"], "CLASS", (group_two,), 2, 2, (archive_third,), computer, 660,
                     instructor=other_teacher),
    ])
    print(f"Демо-календарь: {portal_url}?from={first}&to=2026-12-06")
    print(f"Реестр нагрузки: {portal_url}/workload?workload={term['id']}")
    print(f"Публичный архив: {portal_url.replace('/lk/', '/')}?from={archive_first}&to={archive_last}")


def semester_profile(users, key, first_name, last_name, role):
    email = f"schedula-{key}@example.invalid"
    user = users.get(email)
    if user is None:
        result = mdm("UserService", "UserCreate", {
            "email": email, "firstName": first_name, "lastName": last_name,
        })
        if not result.get("success"):
            raise ValueError(f"{key}: не удалось создать демопрофиль")
        user = mdm("UserService", "UserFetchByID", {"id": result["id"]})["profile"]["user"]
    elif user.get("lastName", "").startswith("Демо · ") or user.get("firstName", "").startswith("Студент "):
        update_name(user, first_name, last_name)
    if role not in user.get("roles", []):
        mdm("UserService", "UserRolesSet", {"id": user["id"], "roles": [*user.get("roles", []), role]})
    return user


def seed_group_members(office, users, course, number, first, last, subgroups, original_books=(), login_count=0):
    code = f"{course}{number:02}-ЛД"
    names = (("Александр", "Волков"), ("Мария", "Андреева"), ("Илья", "Поляков"), ("Алина", "Смирнова"),
             ("Никита", "Борисов"), ("Дарья", "Фролова"), ("Артём", "Макаров"), ("Виктория", "Сорокина"),
             ("Матвей", "Рыбаков"), ("София", "Григорьева"), ("Роман", "Зайцев"), ("Елизавета", "Панина"))
    extra_start = 900 + (number - 1) * (demo_group_size - 1)
    extra_count = demo_group_size - len(original_books) - login_count
    books = (*original_books, *range(extra_start, extra_start + extra_count))
    for member, suffix in enumerate(books, login_count):
        key = f"student-{course}-{number}-{member + 1}"
        first_name, last_name = names[(number - 1 + member * 3 + member // 4 + course) % len(names)]
        student = semester_profile(users, key, first_name, last_name, "USER_ROLE_STUDENT")
        book = f"10{27 - course:02}{suffix:03}"
        mdm("UserService", "StudentCreate", {"userId": student["id"], "group": code, "recordBook": book,
            "status": "USER_STUDENT_STATUS_STUDYING", "educationForm": "USER_STUDENT_EDUCATION_FORM_BUDGET"})
        if subgroups:
            assign(str(member % subgroups + 1), book, first, last, office, code)


def run_demo_sql(name, *variables, database="schedula"):
    service, owner = ("schedula-db", "schedula") if database == "schedula" else ("postgres", "postgres")
    with Path(__file__).with_name(name).open() as sql:
        subprocess.run(["docker", "compose", "-f", "dev/docker-compose.yml", "exec", "-T", service,
                        "psql", "-Xq", "-v", "ON_ERROR_STOP=1", "-U", owner, "-d", database, *variables],
                       stdin=sql, check=True, text=True)


def prepare_biochemistry(instructors):
    users = {u.get("email"): u for u in mdm("UserService", "UserFetch", {}).get("users", [])}
    user = semester_profile(users, "teacher-thursday", "Ксения", "Павлова", "USER_ROLE_TEACHER")
    result = mdm("UserService", "EmployeeCreate", {"userId": user["id"],
        "department": "USER_EMPLOYEE_DEPARTMENT_KAFEDRA_BIOLOGICHESKOI_KHIMII_I_KLINICHESKOI_LABORATORNOI_DIAGNOSTIKI",
        "position": "USER_EMPLOYEE_POSITION_ASSISTENT", "status": "USER_PRESENCE_STATUS_AVAILABLE"})
    if not result.get("success"):
        raise ValueError("Кадровое назначение преподавателя на четверг не подтверждено")
    instructors["thursday"] = user["uuid"]
    workloads = [str(uuid5(NAMESPACE_URL, f"{portal_url}/demo-schedula/{key}"))
                 for key in ("stream", "subgroup-one", "clinical")]
    sunday_workload = uuid5(NAMESPACE_URL, f"{portal_url}/demo-schedula/biochemistry-sun-consultation")
    run_demo_sql("schedula-biochemistry.sql", "-v", f"instructor={instructors[teacher]}",
                 "-v", f"replacement={instructors['thursday']}", "-v", "workloads={" + ",".join(workloads) + "}",
                 "-v", f"sunday_workload={sunday_workload}")


def seed_biochemistry(office, instructors, term, subject):
    first, last = date(2026, 11, 1), date(2027, 1, 31)
    catalog = schedule("CatalogFetch", {}, office)["catalog"]
    holidays = {day["date"] for day in catalog.get("holidays", [])}
    days = {weekday: tuple(day.isoformat() for offset in range((last - first).days + 1)
             if (day := first + timedelta(days=offset)).weekday() == weekday and day.isoformat() not in holidays)
             for weekday in (0, 1, 2, 4)}
    schedule_rows = [
        ("mon-lecture", "LECTURE", "202-ЛД", 2, 2, tuple(d for d in days[0] if d != "2026-12-14"), 690),
        ("mon-lecture-dec14", "LECTURE", "202-ЛД", 2, 2, ("2026-12-14",), 840),
        ("mon-lab", "LAB", "102-ЛД", 1, 3, days[0], 1050),
        ("tue-lecture", "LECTURE", "203-ЛД", 2, 2, days[1], 510),
        ("tue-class", "CLASS", "103-ЛД", 1, 2, days[1], 870),
        ("wed-lab", "LAB", "204-ЛД", 2, 2, days[2], 630),
        ("wed-class", "CLASS", "104-ЛД", 1, 2, days[2], 930),
        ("fri-lecture", "LECTURE", "201-ЛД", 2, 2, days[4], 510),
        ("fri-lab", "LAB", "101-ЛД", 1, 2, tuple(d for d in days[4] if d != "2026-12-04"), 1110),
    ]
    rows = [DemoWorkload(f"biochemistry-{key}", subject, kind, ({"group": code, "course": course},),
                         hours, hours * len(dates), dates, "demo-office-room", start)
            for key, kind, code, course, hours, dates, start in schedule_rows if dates and dates[0] not in holidays]
    seed_demo_workload(office, instructors, term, first.isoformat(), last.isoformat(), rows)


def seed_department_board(office, term, subject):
    catalog = schedule("CatalogFetch", {}, office)
    rooms = [
        {"id": f"demo-biochemistry-{key}", "site": {"id": "demo-office-site"}, "name": name,
         "capacity": capacity, "equipment": equipment, "opensAt": 480, "closesAt": 1200}
        for key, name, capacity, equipment in (
            ("seminar", "Биохимия · семинарская 211", 24, ["Проектор"]),
            ("lecture", "Биохимия · лекционная 212", 48, ["Проектор"]),
            ("lab-a", "Биохимия · лаборатория 217", 16, ["Микроскопы", "Проектор"]),
            ("lab-b", "Биохимия · лаборатория 218", 18, ["Микроскопы", "Проектор"]),
            ("computer", "Биохимия · компьютерный класс 219", 20, ["Компьютеры", "Проектор"]),
        )
    ]
    existing = {room["id"] for room in catalog["catalog"].get("rooms", [])}
    missing = [room for room in rooms if room["id"] not in existing]
    if missing:
        schedule("CatalogSave", {"catalog": {"rooms": missing}}, office)
    for room in rooms:
        schedule("DepartmentRoomSave", {"room": {"departmentId": biochemistry_department, "roomId": room["id"]},
                                       "assigned": True}, office)

    group_one = {"group": group, "course": 1}
    group_two = {"group": second_group, "course": 1}
    rows = [
        DemoWorkload(f"department-board-{key}", subject, kind, audiences, 2, 2 * len(dates), dates,
                     start=start, instructor=None, equipment=equipment, publish=False)
        for key, kind, audiences, dates, start, equipment in (
            ("lecture", "LECTURE", (group_one, group_two), ("2026-12-07", "2026-12-14", "2026-12-21"),
             960, ("Проектор",)),
            ("lab-a", "LAB", ({**group_one, "subgroup": "1"},), ("2026-12-08", "2026-12-15", "2026-12-22"),
             960, ("Микроскопы",)),
            ("class", "CLASS", (group_two,), ("2026-12-09", "2026-12-16", "2026-12-23"),
             1000, ("Компьютеры",)),
            ("lab-b", "LAB", ({**group_one, "subgroup": "2"},),
             ("2026-12-03", "2026-12-10", "2026-12-17", "2026-12-24"), 960, ("Микроскопы",)),
            ("consultation", "CONSULTATION", (group_two,), ("2026-12-04", "2026-12-11", "2026-12-18", "2026-12-25"),
             1050, ()),
        )
    ]
    seed_demo_workload(office, {}, term, "2026-12-03", "2026-12-25", rows)


def seed_semester(office, term):
    first, last = "2026-11-01", "2027-01-31"
    catalog = schedule("CatalogFetch", {}, office)["catalog"]
    resources = {}
    if term["dateFrom"] > first or term["dateTo"] < last:
        if term["id"] != "demo-office-2026":
            raise ValueError("Для демонабора нужен семестр, охватывающий 01.11.2026–31.01.2027")
        resources["terms"] = [{**term, "dateFrom": min(first, term["dateFrom"]),
            "dateTo": max(last, term["dateTo"]), "name": "Осенний семестр 2026/27"}]
    dates = {"2026-11-04": "День народного единства", "2026-12-31": "Предновогодний выходной",
             **{f"2027-01-{day:02}": "Новогодние каникулы" for day in range(1, 11)},
             "2027-01-07": "Рождество Христово"}
    existing_holidays = {row["date"] for row in catalog.get("holidays", [])}
    resources["holidays"] = [{"date": day, "name": name} for day, name in dates.items() if day not in existing_holidays]
    courses = (
        ("Анатомия человека", "Гистология, эмбриология, цитология", "Латинский язык", "Медицинская информатика"),
        ("Нормальная физиология", "Биохимия", "Микробиология", "Иммунология"),
        ("Патологическая анатомия", "Патофизиология", "Фармакология", "Пропедевтика внутренних болезней"),
        ("Внутренние болезни", "Общая хирургия", "Неврология", "Лучевая диагностика"),
        ("Акушерство и гинекология", "Педиатрия", "Инфекционные болезни", "Офтальмология"),
        ("Госпитальная терапия", "Госпитальная хирургия", "Неотложная помощь", "Симуляционная подготовка"),
    )
    subject_by_name = {row["name"].casefold(): row["id"] for row in catalog.get("subjects", [])}
    rooms = {row["id"] for row in catalog.get("rooms", [])}
    periods = {row["id"] for row in catalog.get("periods", [])}
    resources.update(subjects=[], rooms=[], periods=[])
    for room, name, equipment in (
        ("computer", "Резерв · компьютерный класс", ["Компьютеры", "Проектор"]),
        ("seminar", "Резерв · семинарская", ["Проектор"]),
    ):
        room_id = f"demo-reserve-{room}"
        if room_id not in rooms:
            resources["rooms"].append({"id": room_id, "site": {"id": "demo-office-site"},
                "name": name, "capacity": 32, "equipment": equipment, "opensAt": 480, "closesAt": 1335})
    for course, subjects in enumerate(courses, 1):
        for number, subject in enumerate(subjects, 1):
            if subject.casefold() not in subject_by_name:
                subject_id = f"demo-semester-subject-{course}-{number}"
                subject_by_name[subject.casefold()] = subject_id
                resources["subjects"].append({"id": subject_id, "name": subject})
        for lane in range(3):
            room_id = f"demo-semester-room-{course}-{lane}"
            if room_id not in rooms:
                resources["rooms"].append({"id": room_id, "site": {"id": "demo-office-site"},
                    "name": f"Аудитория {course}{lane + 1:02}", "capacity": 36,
                    "equipment": ["Проектор"], "opensAt": 480, "closesAt": 1140})
        for number in range(1, 15):
            period_id = f"demo-semester-period-{course}-{number}"
            if period_id not in periods:
                resources["periods"].append({"id": period_id, "termId": term["id"],
                    "audience": {"group": f"{course}{number:02}-ЛД", "course": course},
                    "type": "PERIOD_TYPE_CLASSES", "dateFrom": first, "dateTo": last})
    resources = {key: rows for key, rows in resources.items() if rows}
    if resources:
        schedule("CatalogSave", {"catalog": resources}, office)

    holidays = existing_holidays | dates.keys()
    week = date(2026, 11, 2)
    days = {weekday: tuple(day.isoformat() for offset in range(13)
             if (day := week + timedelta(days=weekday, weeks=offset)).isoformat() not in holidays)
             for weekday in range(6)}
    users = {u.get("email"): u for u in mdm("UserService", "UserFetch", {}).get("users", [])}
    recurring_requests = []
    faculty = (
        (("Анна", "Соколова"), ("Михаил", "Кузнецов"), ("Елена", "Морозова")),
        (("Ольга", "Романова"), ("Андрей", "Орлов"), ("Ирина", "Волкова")),
        (("Татьяна", "Громова"), ("Павел", "Лебедев"), ("Наталья", "Крылова")),
        (("Марина", "Семенова"), ("Дмитрий", "Власов"), ("Светлана", "Козлова")),
        (("Юлия", "Лукина"), ("Алексей", "Котов"), ("Вера", "Мельникова")),
        (("Галина", "Беляева"), ("Сергей", "Данилов"), ("Лариса", "Егорова")),
    )
    for course, subjects in enumerate(courses, 1):
        instructors = {}
        for lane, (first_name, last_name) in enumerate(faculty[course - 1]):
            key = f"teacher-{course}-{lane}"
            user = semester_profile(users, key, first_name, last_name, "USER_ROLE_TEACHER")
            result = mdm("UserService", "EmployeeCreate", {"userId": user["id"],
                "department": "USER_EMPLOYEE_DEPARTMENT_KAFEDRA_BIOLOGICHESKOI_KHIMII_I_KLINICHESKOI_LABORATORNOI_DIAGNOSTIKI",
                "position": "USER_EMPLOYEE_POSITION_ASSISTENT", "status": "USER_PRESENCE_STATUS_AVAILABLE"})
            if not result.get("success"):
                raise ValueError(f"{key}: кадровое назначение не подтверждено")
            instructors[key] = user["uuid"]

        rows = []
        record_number = 880
        for index in range(14):
            code = f"{course}{index + 1:02}-ЛД"
            audience = {"group": code, "course": course}
            lane = index % 3
            start = 510 + 120 * (index // 3)
            subgroups = {0: 2, 3: 2, 6: 3}.get(index, 0)
            next_record_number = record_number + max(1, subgroups)
            seed_group_members(office, users, course, index + 1, first, last, subgroups,
                               original_books=range(record_number, next_record_number))
            record_number = next_record_number
            for offset, kind in enumerate(("LECTURE", "CLASS", "LAB", "CLASS")):
                dates_for_row = days[(index + offset) % 5]
                rows.append(DemoWorkload(f"semester-{course}-{index}-day-{offset}", subject_by_name[subjects[offset].casefold()],
                    kind, (audience,), 2, 2 * (len(dates_for_row) + (offset == 0)), dates_for_row,
                    f"demo-semester-room-{course}-{lane}", start, instructor=f"teacher-{course}-{lane}"))
            for lane in range(subgroups):
                rows.append(DemoWorkload(f"semester-{course}-{index}-subgroup-{lane}", subject_by_name[subjects[2].casefold()],
                    "LAB", ({**audience, "subgroup": str(lane + 1)},), 2, 2 * len(days[5]), days[5],
                    f"demo-semester-room-{course}-{lane}", start, instructor=f"teacher-{course}-{lane}"))
        recurring_requests.extend(str(uuid5(NAMESPACE_URL, f"{portal_url}/demo-schedula/{row.key}/placement")) for row in rows)
        for lane, kind, equipment in ((1, "LAB", ("Компьютеры",)), (2, "CONSULTATION", ("Проектор",))):
            rows.append(DemoWorkload(f"semester-{course}-unplaced-{lane}", subject_by_name[subjects[3].casefold()],
                kind, ({"group": f"{course}{lane + 1:02}-ЛД", "course": course},), 2, 8,
                instructor=f"teacher-{course}-{lane}", equipment=equipment))
        seed_demo_workload(office, instructors, term, first, last, rows, course=course)
        print(f"Курс {course}: 14 групп, {len(rows)} позиций нагрузки", flush=True)
    run_demo_sql("schedula-shuffle.sql", "-v", "requests={" + ",".join(recurring_requests) + "}")
    print(f"Демосеместр: {portal_url}?from={first}&to={last}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--seed", action="store_true", help="подготовить профили и шахматку с проверочным занятием")
    mode.add_argument("--demo", action="store_true", help="загрузить демо-расписание, черновики и публичный архив")
    args = parser.parse_args()
    users = json.loads(Path(__file__).with_name("adfs-mock").joinpath("users.json").read_text())
    directory = {u["login"]: u for u in users}
    if args.seed or args.demo:
        run_demo_sql("schedula-group-names.sql", database="mdm")
        run_demo_sql("schedula-display-names.sql")
    with tempfile.TemporaryDirectory() as tmp:
        instructors = seed(directory)
        office = Path(tmp, scheduler)
        sign_in(directory[scheduler], office)
        wait_for_schedule(office)
        department_cookie = Path(tmp, head)
        sign_in(directory[head], department_cookie)
        rights = schedule("ScheduleFetch", {"capabilitiesOnly": True}, department_cookie)
        if rights.get("assignmentDepartments") != [biochemistry_department] or rights.get("canEdit"):
            raise ValueError("проверьте доступ заведующего к кафедре биохимии")
        sessions = {}
        for login in [teacher, *students, other_teacher, other_student]:
            cookie = Path(tmp, login)
            sign_in(directory[login], cookie)
            schedule("ScheduleFetch", {"personal": True}, cookie)
            sessions[login] = cookie
            print(f"{login} — вход в личный календарь подтверждён")
        if args.seed or args.demo:
            first, last = "2026-09-01", "2027-01-26"
            for subgroup, book in students.values():
                assign(subgroup, book, first, last, office)
            users = {u.get("email"): u for u in mdm("UserService", "UserFetch", {}).get("users", [])}
            seed_group_members(office, users, 1, 15, first, last, 2, login_count=len(students))
            seed_group_members(office, users, 1, 16, first, last, 0, login_count=1)
            term, subject = seed_planner(office, instructors[teacher])
            seed_transfer_requests(office, department_cookie, term)
            if args.demo:
                run_demo_sql("schedula-archive.sql")
                prepare_biochemistry(instructors)
                seed_demo(office, instructors, term, subject["id"])
                seed_semester(office, term)
                seed_biochemistry(office, instructors, term, subject["id"])
                seed_department_board(office, term, subject["id"])
        else:
            run_scenario(office, sessions, instructors[teacher])


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as error:
        print((error.stderr or str(error)).strip() if isinstance(error, subprocess.CalledProcessError) else str(error), file=sys.stderr)
        sys.exit(1)
