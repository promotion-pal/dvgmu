import subprocess
import tempfile
import time
import unittest
from contextlib import redirect_stdout
from datetime import date
from io import StringIO
from pathlib import Path

from transfer import ROOT, run, sql


class TransferTest(unittest.TestCase):
    def setUp(self):
        self.container = subprocess.check_output([
            "docker", "run", "--rm", "-d", "--network", "none", "--label", "campus-dormitory-local=true",
            "-e", "POSTGRES_HOST_AUTH_METHOD=trust", "postgres:17-alpine",
        ], text=True).strip()
        self.addCleanup(subprocess.run, ["docker", "stop", "-t", "1", self.container], stdout=subprocess.DEVNULL, check=True)
        for _ in range(60):
            if subprocess.run(["docker", "exec", self.container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"],
                              stdout=subprocess.DEVNULL).returncode == 0:
                break
            time.sleep(0.5)
        else:
            self.fail("PostgreSQL не запущен")
        self.db("postgres", "CREATE DATABASE dormitory; CREATE DATABASE mdm; CREATE DATABASE fesmu_infrastructure;")
        base = ROOT.parents[1]
        mdm = base / "services/mdm/api/migrations/user"
        sources = {
            "dormitory": sorted((base / "services/dormitory/api/db/migrations/dormitory").glob("*.sql")),
            "mdm": [next(mdm.glob(prefix + "*.sql")) for prefix in ("00001", "00008", "00009")],
            "fesmu_infrastructure": sorted((base / "apps/fesmu/api/migrations/infrastructure").glob("*_campus*.sql")),
        }
        for database, paths in sources.items():
            self.db(database, "\n".join(p.read_text().split("-- +goose Down")[0] for p in paths))
        self.db("dormitory", """
            INSERT INTO users(id, phone, record_book) VALUES (102, 'test', '1024012');
            INSERT INTO dormitory_registrations(user_id, record_book, room, floor, duty_date, by_admin)
            VALUES (101, '1024011', 305, 3, '2026-12-01', false),
                   (102, '1024012', 401, 4, '2026-12-15', false),
                   (102, '', 401, 4, '2026-12-25', true);
        """)
        self.db("mdm", """
            INSERT INTO users(id, first_name, last_name, email) VALUES
                (2, 'A', 'Test', 'a@example.invalid'), (3, 'B', 'Test', 'b@example.invalid');
            INSERT INTO students(user_id, record_book, status, education_form)
            VALUES (2,'1024012',1,1), (3,'1024013',4,1), (3,'1024012',2,1);
        """)
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.roster = Path(directory.name) / "residents.csv"
        self.roster.write_text("record_book,room\n1024012,401\n1024013,503\n")

    def db(self, database, query):
        return sql(self.container, database, query)

    def transfer(self, mode):
        with redirect_stdout(StringIO()):
            run(self.container, self.roster, mode, date(2026, 12, 15))

    def test_cutover(self):
        target = "fesmu_infrastructure"
        self.db("mdm", """INSERT INTO students(user_id,record_book,status,education_form,"group")
                           VALUES (2,'1024012',1,1,'10501');""")
        with self.assertRaisesRegex(SystemExit, "MDM"):
            self.transfer("check")
        self.db("mdm", """DELETE FROM students WHERE user_id=2 AND "group"='10501';""")
        self.db("mdm", "UPDATE students SET status=1 WHERE status=2;")
        with self.assertRaisesRegex(SystemExit, "MDM"):
            self.transfer("check")
        self.db("mdm", "UPDATE students SET status=2 WHERE user_id=3 AND record_book='1024012';")
        self.db("dormitory", "UPDATE dormitory_registrations SET room=402 WHERE id=2;")
        with self.assertRaisesRegex(SystemExit, "комнату"):
            self.transfer("transfer")
        self.db("dormitory", "UPDATE dormitory_registrations SET room=401 WHERE id=2;")
        self.transfer("check")
        self.db("dormitory", "UPDATE users SET record_book='1024013' WHERE id=102;")
        with self.assertRaisesRegex(SystemExit, "зачётку"):
            self.transfer("transfer")
        self.db("dormitory", "UPDATE users SET record_book='1024012' WHERE id=102;")
        self.db("dormitory", "UPDATE dormitory_registrations SET floor=3 WHERE id=3;")
        with self.assertRaisesRegex(SystemExit, "этаж"):
            self.transfer("transfer")
        self.db("dormitory", "UPDATE dormitory_registrations SET floor=4 WHERE id=3;")
        self.db(target, "INSERT INTO campus_residences VALUES (3,3,'333');")
        with self.assertRaisesRegex(SystemExit, "расходятся"):
            self.transfer("transfer")
        self.db(target, "DELETE FROM campus_residences WHERE user_id=3;")
        self.db(target, """INSERT INTO dormitory_registrations(user_id,building,room,floor,duty_date)
                           VALUES (2,2,401,4,'2026-12-10');""")
        with self.assertRaisesRegex(SystemExit, "расходятся"):
            self.transfer("transfer")
        self.db(target, "DELETE FROM dormitory_registrations WHERE user_id=2;")
        self.transfer("check")
        self.assertEqual(self.db(target, "SELECT count(*) FROM campus_residences;"), "0")
        with self.assertRaisesRegex(SystemExit, 'не закрыт'):
            self.transfer("enable")
        self.transfer("transfer")
        self.transfer("transfer")
        self.assertEqual(self.db(target, "SELECT user_id, room FROM campus_residences ORDER BY user_id;"), "2|401\n3|503")
        self.assertEqual(self.db(target, "SELECT user_id, room, floor, duty_date, by_admin FROM dormitory_registrations ORDER BY duty_date;"),
                         "2|401|4|2026-12-15|f\n2|401|4|2026-12-25|t")
        self.assertEqual(self.db(target, "SELECT enabled FROM campus_duty_settings WHERE building=2;"), "f")
        self.db("dormitory", """
            CREATE OR REPLACE TRIGGER campus_read_only BEFORE INSERT ON dormitory_registrations
                FOR EACH STATEMENT EXECUTE FUNCTION campus_read_only();
            ALTER TABLE dormitory_registrations ENABLE ALWAYS TRIGGER campus_read_only;
        """)
        with self.assertRaisesRegex(SystemExit, "не закрыт"):
            self.transfer("enable")
        self.transfer("transfer")
        self.db(target, "UPDATE campus_residences SET room='504' WHERE user_id=3;")
        with self.assertRaisesRegex(SystemExit, "расходятся"):
            self.transfer("enable")
        self.db(target, "UPDATE campus_residences SET room='503' WHERE user_id=3;")
        self.transfer("enable")
        self.assertEqual(self.db(target, "SELECT enabled FROM campus_duty_settings WHERE building=2;"), "t")
        with self.assertRaisesRegex(SystemExit, "выключена"):
            self.transfer("transfer")
        for statement in ["INSERT INTO dormitory_registrations DEFAULT VALUES", "UPDATE dormitory_registrations SET room=1",
                          "DELETE FROM dormitory_registrations", "TRUNCATE dormitory_registrations"]:
            with self.assertRaisesRegex(SystemExit, "перенесена"):
                self.db("dormitory", statement)
        self.assertEqual(self.db("dormitory", "SELECT count(*) FROM dormitory_registrations;"), "3")


if __name__ == "__main__":
    unittest.main()
