import json
import subprocess
import time
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request, build_opener


group = "115-ЛД"
second_group = "116-ЛД"
teacher = "demo-biochemistry"
biochemistry_department = 30
other_teacher = "demo-instructor-2"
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
