"""Read-only local smoke test after make dev-up and make dev-seed."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from schedule_client import request, sign_in


def check():
    users = json.loads((Path(__file__).parent / "adfs-mock/users.json").read_text())
    staff = next(user for user in users if user["login"] == "staff")
    with TemporaryDirectory() as folder:
        cookies = Path(folder) / "cookies"
        sign_in(staff, cookies)

        def call(method, body=None, expected=200):
            status, data = request(
                "http://localhost:18200/contract.fesmu.salaria.v1.SalariaService/" + method,
                json.dumps(body or {}), cookies, "-H", "Content-Type: application/json",
            )
            assert status == expected, (method, status)
            return json.loads(data)

        assert call("Overview")["latest"] == "2026-11"
        period = {"period": "2026-11"}
        documents = call("Month", period)["documents"]
        assert len(documents) == 2
        assert all(doc["slip"]["employee"] == "Сотрудников Пётр" for doc in documents)
        assert len(call("PayrollAnalyticsFetch", period)["comparison"]) == 2
        for unit in ("nursing", "it"):
            query = {**period, "unitId": unit}
            assert call("PayrollAnalyticsFetch", query)["series"]
            call("PayrollAnalyticsFetch", {**query, "roster": True}, expected=403)


if __name__ == "__main__":
    check()
    print("Portal payroll OK")
