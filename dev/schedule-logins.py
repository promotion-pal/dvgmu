"""Prepare local demo readers or check the December 1 lesson via the portal."""
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener


lesson_id = "JG6GHMQPZZNZVFBGEVYZ6BCAFI"
group = "ДЕМО-101"
period = {"dateFrom": "2026-11-30", "dateTo": "2026-12-06"}
schedule_url = "http://localhost:18200/contract.schedula.service.SchedulaService/ScheduleFetch"


def post(url, body, cookie_file, *options):
    return subprocess.run(
        ["curl", "--silent", "--show-error", "--fail", "--max-time", "15",
         "--noproxy", "*", "--cookie", str(cookie_file), "--cookie-jar", str(cookie_file),
         *options, "--data-binary", "@-", url],
        input=body, capture_output=True, text=True, check=True,
    ).stdout


def sign_in(user, cookie_file):
    login = user["login"]
    cookie_file.touch(mode=0o600)
    status = post("http://localhost:18201/login", urlencode({
        "username": login, "password": user["password"], "return": "http://localhost:18300/",
    }), cookie_file, "--output", "/dev/null", "--write-out", "%{http_code}")
    if status != "302":
        raise ValueError(f"вход не подтверждён (HTTP {status})")


def check(user, cookie_file):
    login = user["login"]
    sign_in(user, cookie_file)
    for personal in (True, False):
        request = {"personal": personal, "includeDrafts": True, "filter": period}
        data = json.loads(post(schedule_url, json.dumps(request), cookie_file,
                               "--header", "Content-Type: application/json"))
        if any(v for k, v in data.items() if k.startswith("can")) or data.get("workloadDraftIds"):
            raise ValueError("выданы рабочие действия отдела")
        events = data.get("events", [])
        if any(e.get("status") in (1, "EVENT_STATUS_DRAFT") for e in events):
            raise ValueError("в личном расписании появился черновик")
        matches = [e for e in events if e["id"] == lesson_id]
        if login == "demo-student-2":
            if matches or any(e["id"] == lesson_id for e in data.get("transfers", [])):
                raise ValueError("видно занятие подгруппы 1")
            if not any(a.get("group") == group and not a.get("subgroup")
                       for e in events for a in e["details"].get("audiences", [])):
                raise ValueError("не найдено общее занятие группы")
        else:
            if len(matches) != 1:
                raise ValueError("контрольная пара отсутствует или дублируется")
            event = matches[0]
            details = event["details"]
            if (event["status"] not in (3, "EVENT_STATUS_CANCELLED")
                    or details["date"] != "2026-12-01" or details["startMinute"] != 720
                    or details["durationMinutes"] != 90 or details["roomId"] != "demo-room-214"
                    or not any(a.get("group") == group and a.get("subgroup") == "1"
                               for a in details.get("audiences", []))):
                raise ValueError("статус, время, аудитория или подгруппа не совпадают")


def seed(directory, cookie_file):
    sign_in(directory["admin"], cookie_file)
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
    for login, role, subgroup, book in [
        ("demo-biochemistry", "USER_ROLE_TEACHER", None, None),
        ("demo-student-1", "USER_ROLE_STUDENT", "1", "1026981"),
        ("demo-student-2", "USER_ROLE_STUDENT", "2", "1026982"),
    ]:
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
            assignment = {"recordBook": book, "group": group, "subgroup": subgroup,
                          "dateFrom": "2026-09-01", "dateTo": "2027-01-26"}
            post(schedule_url.rsplit("/", 1)[0] + "/CatalogSave",
                 json.dumps({"subgroupAssignment": assignment}), cookie_file,
                 "--header", "Content-Type: application/json")
        print(f"{login} — профиль и привязка готовы" +
              (f", {group}, подгруппа {subgroup}" if subgroup else ""))


def main():
    users = json.loads(Path(__file__).with_name("adfs-mock").joinpath("users.json").read_text())
    directory = {u["login"]: u for u in users}
    failed = False
    with tempfile.TemporaryDirectory() as tmp:
        if sys.argv[1:] == ["--seed"]:
            seed(directory, Path(tmp, "admin"))
            return 0
        for login in ("demo-biochemistry", "demo-student-1", "demo-student-2"):
            try:
                check(directory[login], Path(tmp, login))
                print(f"{login} — проверка пройдена")
            except (KeyError, ValueError, subprocess.CalledProcessError) as error:
                detail = error.stderr.strip() if isinstance(error, subprocess.CalledProcessError) else str(error)
                print(f"{login} — {detail}", file=sys.stderr)
                failed = True
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
