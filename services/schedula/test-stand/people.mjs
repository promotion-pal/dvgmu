import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { root } from "./stand.mjs";
import { teachers } from "./teachers.mjs";

const office = ["schedule_drafts.post", "schedule_publication.post", "schedule_catalog.post",
    "schedule_changes.post", "schedule_reports.fetch"];
const chair = ["schedule_assignments.post", "schedule_transfer_review.post"];

const surnames = "Савельев Тихонов Лукин Орлов Крылов Лавров Миронов Фомин Беляев Зотов Игнатов Соколов Петров Зайцев Власов Макаров Белов Громов Астафьев Серов Кузнецов Быков Павлов Ковалёв Осипов Демидов Волков Дроздов Киселёв Леонов Карпов Головин Гордеев Морозов Максимов Никитин".split(" ");
const first = [
    "Андрей Пётр Михаил Егор Сергей Алексей Павел Денис Илья Роман Максим Фёдор".split(" "),
    "Елена Юлия Марина Анна Вера Ирина Полина Алёна Виктория Алиса Ольга Татьяна".split(" "),
];
const middle = "Александров Сергеев Дмитриев Викторов Павлов Иванов Романов Петров Олегов Игорев Андреев Михайлов".split(" ");

function person(login, role, fields) {
    const hash = createHash("sha256").update("schedula-test/" + login).digest();
    const female = hash[0] % 2;
    const stem = middle[hash[3] % middle.length];
    const guid = hash.subarray(0, 16).toString("hex");
    return {
        login, role, email: login + "@example.invalid",
        object_guid: guid.replace(/^(........)(....)(....)(....)(.*)$/, "$1-$2-$3-$4-$5"),
        last_name: surnames[hash[1] % surnames.length] + (female ? "а" : ""),
        first_name: first[female][hash[2] % first[female].length],
        patronymic: stem + (female ? "на" : "ич"),
        ...fields,
    };
}

function staff() {
    return [
        ["office-1", 53, 162, office], ["office-2", 53, 163, office],
        ["anatomy", 35, 82, chair], ["chemistry", 42, 82, chair],
        ["dean", 64, 66, ["schedule_transfer_review.post", "schedule_feedback.fetch"]],
        ["testing", 48, 162, ["schedule_testing.fetch"]],
    ].map(([login, department, position, permissions]) => person(login, 2, { department, position, permissions }));
}

function roster(name) {
    return JSON.parse(execFileSync("python3", ["-c", `
import csv, json, sys
with open(sys.argv[1], encoding="utf-8-sig", newline="") as source:
    json.dump(list(csv.DictReader(source)), sys.stdout, ensure_ascii=False)
`, root + "services/mdm/api/seeds/" + name + "-roster.csv"], { encoding: "utf8" }));
}

function students(plan) {
    assert.equal(plan.programCode, "31.05.01");
    assert.equal(plan.course, 1);
    const rows = roster("student").filter(row => /^101\d{2}$/.test(row.group) && row.status === "USER_STUDENT_STATUS_STUDYING");
    const byGroup = Map.groupBy(rows, row => row.group);
    const codes = [...byGroup.keys()].sort();
    assert.equal(codes.length, plan.groupCount, "Число групп первого курса в CSV и PLX различается");
    const year = String(new Date().getUTCFullYear()).slice(-2);
    return codes.flatMap(group => {
        const members = byGroup.get(group).sort((a, b) => a.record_book.localeCompare(b.record_book));
        const books = new Set();
        return members.map((row, i) => {
            const [last_name, first_name, ...rest] = row.full_name.trim().split(/\s+/u);
            const book = "10" + year + row.record_book.slice(4);
            assert.ok(first_name && /^1026\d{3}$/.test(row.record_book) && !books.has(book),
                `Проверьте студента в строке ${row.source_row}`);
            books.add(book);
            return person(`student-${group}-${i + 1}`, 1, {
                last_name, first_name, patronymic: rest.join(" "), birthday: row.birthday,
                group, subgroup: String(i % 2 + 1), book,
            });
        });
    });
}

export function directory(plan, ui) {
    const departments = ui.TEACHING_DEPARTMENT_OPTIONS.map(row => row.value).filter(id => id >= 2 && id <= 45);
    return [...staff(), ...teachers(roster("employee"), departments, person), ...students(plan)];
}
