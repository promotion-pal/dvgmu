"""Seed local schedule readers and exercise the complete personal-calendar lifecycle."""
import argparse
import json
import subprocess
import sys
import tempfile
from datetime import date, timedelta
from uuid import uuid4
from pathlib import Path

from schedule_client import (
    assign,
    assign_event_instructor,
    biochemistry_department,
    group,
    mdm,
    other_teacher,
    portal_url,
    schedule,
    second_group,
    sign_in,
    teacher,
    update_name,
    wait_for_schedule,
)
from schedule_demo import (
    prepare_biochemistry,
    run_demo_sql,
    seed_biochemistry,
    seed_demo,
    seed_department_board,
    seed_group_members,
    seed_plan_rosters,
    seed_planner,
    seed_semester,
    seed_transfer_requests,
)


scheduler = "demo-scheduler"
head = "demo-department-head"
dean = "demo-dean"
other_student = "demo-student-3"
students = {"demo-student-1": ("1", "1026981"), "demo-student-2": ("2", "1026982")}


def seed(directory):
    users = {u.get("email"): u for u in mdm("UserService", "UserFetch", {}).get("users", [])}
    groups = {g["name"]: g for g in mdm("UserService", "UserPermissionGroupFetch", {}).get("groups", [])}
    dean_group = "Демо Schedula: деканат"
    if dean_group not in groups:
        groups[dean_group] = mdm("UserService", "UserPermissionGroupSave", {
            "name": dean_group, "permissions": ["schedule_transfer_review.post"],
        })["group"]
    staff_groups = {scheduler: "Расписание: отдел расписания", head: "Расписание: заведующий кафедрой", dean: dean_group}
    instructors = {}
    for login in [*staff_groups, teacher, *students, other_teacher, other_student]:
        _, book = students.get(login, (None, None))
        student_group = group
        if login == other_student:
            book, student_group = "1026983", second_group
        role = "USER_ROLE_STAFF" if login in staff_groups else "USER_ROLE_STUDENT" if book else "USER_ROLE_TEACHER"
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
        if login in staff_groups:
            permission_group = groups[staff_groups[login]]
            assigned = linked.get("permissionIds", [])
            if permission_group["id"] not in assigned:
                mdm("UserService", "UserPermissionGroupsSet", {
                    "id": linked["id"], "groupIds": [*assigned, permission_group["id"]],
                })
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
            department = ("USER_EMPLOYEE_DEPARTMENT_DEKANAT_LECHEBNOGO_FAKULTETA" if login == dean else
                          "USER_EMPLOYEE_DEPARTMENT_KAFEDRA_BIOLOGICHESKOI_KHIMII_I_KLINICHESKOI_LABORATORNOI_DIAGNOSTIKI")
            position = {head: "USER_EMPLOYEE_POSITION_ZAVEDUYUSHCHIY_KAFEDROY", dean: "USER_EMPLOYEE_POSITION_DEKAN"}
            employee = mdm("UserService", "EmployeeCreate", {"userId": linked["id"],
                "department": department, "position": position.get(login, "USER_EMPLOYEE_POSITION_ASSISTENT"),
                "status": "USER_PRESENCE_STATUS_AVAILABLE"})
            if not employee.get("success"):
                raise ValueError(f"{login}: кадровое назначение не подтверждено")
            if login not in staff_groups:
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
        allowed = {"canRequestChange", "canOpenChangeQueue"} if login in (teacher, other_teacher) else set()
        for personal in (True, False):
            data = schedule("ScheduleFetch", {"filter": period, "personal": personal, "includeDrafts": True}, cookie)
            capabilities = {key for key, value in data.items() if key.startswith("can") and value}
            if capabilities != allowed or data.get("workloadDraftIds"):
                raise ValueError(f"{stage}, {login}: неверные действия календаря {sorted(capabilities)}")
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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--seed", action="store_true", help="подготовить профили и шахматку с проверочным занятием")
    mode.add_argument("--demo", action="store_true", help="загрузить демо-расписание, черновики и публичный архив")
    mode.add_argument("--seed-plan-rosters", action="store_true", help="заполнить составы групп демопланов в локальном MDM")
    args = parser.parse_args()
    users = json.loads(Path(__file__).with_name("adfs-mock").joinpath("users.json").read_text())
    directory = {u["login"]: u for u in users}
    if args.seed or args.demo:
        run_demo_sql("schedula-group-names.sql", database="mdm")
        run_demo_sql("schedula-display-names.sql")
    with tempfile.TemporaryDirectory() as tmp:
        office = Path(tmp, scheduler)
        if args.seed_plan_rosters:
            sign_in(directory[scheduler], office)
            wait_for_schedule(office)
            seed_plan_rosters(office)
            return
        instructors = seed(directory)
        sign_in(directory[scheduler], office)
        wait_for_schedule(office)
        department_cookie = Path(tmp, head)
        sign_in(directory[head], department_cookie)
        rights = schedule("ScheduleFetch", {"capabilitiesOnly": True}, department_cookie)
        if rights.get("assignmentDepartments") != [biochemistry_department] or rights.get("canEdit"):
            raise ValueError("проверьте доступ заведующего к кафедре биохимии")
        dean_cookie = Path(tmp, dean)
        sign_in(directory[dean], dean_cookie)
        rights = schedule("ScheduleFetch", {"capabilitiesOnly": True}, dean_cookie)
        if not rights.get("canOpenChangeQueue") or rights.get("canEdit") or rights.get("canReviewChanges"):
            raise ValueError("проверьте доступ деканата к согласованию заявок")
        schedule("ChangeQueueFetch", {}, dean_cookie)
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
                seed_plan_rosters(office, term["id"])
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
