import { createHash } from "node:crypto";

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

function teachers(departments) {
    return [...new Set(departments)].flatMap(department => [145, 74, 7].map((position, i) =>
        person(`teacher-${department}-${i + 1}`, 3, { department, position })));
}

export function groups({ course, groupCount }) {
    return Array.from({ length: groupCount }, (_, i) => (course * 100 + i + 1) + "-ЛД");
}

function students(plan) {
    const { course, groupCount, count } = plan;
    if (!Number.isInteger(count) || count < groupCount || count > 999 || !groupCount) {
        throw new Error(`Проверьте контингент ${course}-го курса`);
    }
    const codes = groups(plan);
    const year = String(new Date().getUTCFullYear() - course + 1).slice(-2);
    return Array.from({ length: count }, (_, i) => {
        const group = codes[i % groupCount];
        const n = Math.floor(i / groupCount) + 1;
        return person(`student-${group.slice(0, 3)}-${n}`, 1, {
            group, subgroup: String((n - 1) % 2 + 1),
            book: `10${year}${String(i + 1).padStart(3, "0")}`,
        });
    });
}

export function directory(plans, ui) {
    const departments = ui.TEACHING_DEPARTMENT_OPTIONS.map(row => row.value).filter(id => id >= 2 && id <= 45);
    return [...staff(), ...teachers(departments), ...plans.flatMap(students)];
}
