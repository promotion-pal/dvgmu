import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const contract = read("../../services/mdm/api/contract/mdm/enum/user.enum.proto");
const chairCodes = Array.from(contract.matchAll(/\/\/ ([^\r\n]+)\s+USER_EMPLOYEE_DEPARTMENT_KAFEDRA_\w+\s*=\s*(\d+);/g),
    ([, name, id]) => [Number(id), name.toLowerCase().replace("языковов", "языков")]);
const firstCode = new Map();
for (const [id, name] of chairCodes) {
    if (!firstCode.has(name) || firstCode.get(name) > id) firstCode.set(name, id);
}
export const chairs = [...firstCode.values()];
const profiles = JSON.parse(read("../salaria/users.json"));
const payroll = { staff: 1, staff2: 2, audit: 4, admin: 5, rector: 7, head: 8, accounting: 10 };
const studentLogins = new Set([
    "10101-1", "10101-2", "10102-1", "10503-11", "10601-1", "20101-1", "30101-1", "40101-1",
    "55101-1", "56301-1", "57101-1", "60101-1", "62101-1", "64101-1", "71101-1",
]);
const surnames = "Савельев Тихонов Лукин Орлов Крылов Лавров Миронов Фомин Беляев Зотов Игнатов Соколов Петров Зайцев Власов Макаров Белов Громов Астафьев Серов Кузнецов Быков Павлов Ковалёв Осипов Демидов Волков Дроздов Киселёв Леонов Карпов Головин".split(" ");
const names = "Андрей Пётр Михаил Егор Сергей Алексей Павел Денис Илья Роман Максим Фёдор".split(" ");
const femaleNames = "Елена Юлия Марина Анна Вера Ирина Полина Алёна Виктория Алиса Ольга Татьяна".split(" ");
const middle = "Александров Сергеев Дмитриев Викторов Павлов Иванов Романов Петров Олегов Игорев Андреев Михайлов".split(" ");

function person(login, index = 0) {
    const n = Math.floor(index / 2) * 997;
    const female = index % 2;
    const id = payroll[login];
    const profile = profiles.find(p => p.login === login);
    if (id && !profile) throw Error("Нет профиля Salaria " + login);
    const hash = createHash("sha256").update("test-seed/" + login).digest();
    const uuid = id ? "00000000-0000-4000-8000-" + String(id).padStart(12, "0")
        : hash.subarray(0, 16).toString("hex").replace(/^(........)(....)(....)(....)(.*)$/, "$1-$2-$3-$4-$5");
    return {
        login, uuid, object_guid: profile?.object_guid ?? uuid,
        email: login + "@fesmu.local",
        last_name: profile?.last_name ?? (surnames[n % surnames.length] + (female ? "а" : "")),
        first_name: profile?.first_name ?? (female ? femaleNames : names)[Math.floor(n / surnames.length) % names.length],
        patronymic: profile ? null : middle[Math.floor(n / (surnames.length * names.length)) % middle.length] + (female ? "на" : "ич"),
    };
}

export function people(date = new Date()) {
    const users = [];
    let personIndex = 0;
    function employee(login, department, position, title, rights = "", roles = [2]) {
        const user = { ...person(login, personIndex++), department, position, title, roles, permissions: rights.split(" ").filter(Boolean) };
        users.push(user);
        return user;
    }

    employee("admin", 1, 2, "Администратор баз данных", "", [4, 2]);
    employee("staff", 70, 126, "Оператор ЭВМ", "purchase_request.post purchase.request_create");
    employee("staff2", 70, 94, "Инженер");
    employee("audit", 47, 59, "Главный бухгалтер");
    employee("accounting", 98, 12, "Ведущий бухгалтер");
    employee("rector", 46, 1, "Ректор", "purchase.view_all purchase.view_plan purchase.view_activity");
    const head = "purchase_head.post purchase.request_head_review purchase.view_department purchase.lot_manage";
    employee("head", 70, 120, "Начальник отдела", head);
    employee("vice-rector", 46, 144, "Проректор", "purchase_vice_rector.post purchase.request_curator_review purchase.lot_curator_review purchase.view_direction");
    employee("economist", 80, 21, "Ведущий экономист", "purchase_economist.post purchase.lot_economist");
    employee("commission", 80, 120, "Начальник планово-экономического отдела", "purchase_commission.post purchase.lot_commission");
    employee("contract", 51, 19, "Ведущий специалист по закупкам", "purchase.lot_contract_service purchase.lot_procurement");
    employee("supplier", 70, 155, "Специалист по закупкам", "purchase.lot_prepare");
    employee("inventory", 55, 94, "Инженер", "inventory.post purchase.lot_acceptance purchase.lot_inventory");
    employee("facilities", 49, 94, "Инженер", "infrastructure.post inventory.post halls.post computer_classes.post");
    employee("library", 71, 11, "Ведущий библиотекарь", "library.post manuals.post");
    employee("analytics", 78, 4, "Аналитик", "analytics.post");
    employee("vaccination", 85, 110, "Медицинская сестра", "vaccination.post");
    employee("task-dispatch", 1, 70, "Диспетчер").uuid = "10000000-0000-4000-8000-000000000001";
    employee("task-executor", 1, 94, "Инженер").uuid = "10000000-0000-4000-8000-000000000002";

    for (const n of [1, 2]) {
        employee("office-" + n, 53, 161 + n, "Специалист отдела расписания",
            "schedule.post schedule_drafts.post schedule_publication.post schedule_catalog.post schedule_changes.post schedule_reports.fetch");
    }
    employee("testing", 48, 162, "Специалист отдела тестирования", "tests.post exam_tests.post schedule_testing.fetch");
    for (const [id, name] of chairCodes) {
        if (id !== firstCode.get(name)) {
            // Сохраняем ФИО остальных пользователей при исключении трёх профилей дубля.
            personIndex += 3;
            continue;
        }
        employee("chair-" + id, id, 82, "Заведующий кафедрой", "schedule_assignments.post schedule_transfer_review.post");
        employee("teacher-" + id + "-1", id, 138, "Преподаватель", "", [3, 2]);
        employee("teacher-" + id + "-2", id, 74, "Доцент", "", [3, 2]);
    }

    const year = date.getFullYear();
    const deanRights = "deanery.post certificate.post schedule_transfer_review.post schedule_feedback.fetch";
    for (const [faculty, department] of [[10, 64], [20, 66], [30, 67], [40, 68], [71, 65]]) {
        employee(faculty === 10 ? "dean" : "dean-" + faculty, department, 66, "Декан", deanRights);
    }

    const sequences = new Map();
    const members = new Map();
    for (const [group, faculty, count] of JSON.parse(read("./groups.json"))) {
        const start = year - Number(group[2]) + 1;
        const prefix = faculty + String(start).slice(-2);
        for (let i = 0; i < count; i++) {
            const index = (members.get(group) ?? 0) + 1;
            members.set(group, index);
            const number = (sequences.get(prefix) ?? 1000) - 1;
            sequences.set(prefix, number);
            const student = person("student-" + group + "-" + index, personIndex++);
            if (!studentLogins.has(group + "-" + index)) student.object_guid = null;
            users.push({ ...student, roles: [1], permissions: student.object_guid ? ["dormitory.register"] : [], group, book: prefix + number,
                birthday: (start - 18) + "-05-" + String(1 + number % 28).padStart(2, "0"),
                education: 1 + number % 3, dormitory: index % 2 === 0 });
        }
    }

    employee("dean-60", 54, 68, "Директор колледжа", "deanery.post certificate.post");
    employee("approval", 48, 162, "Специалист отдела тестирования", "test.results_approve");
    employee("warden", 144, 103, "Комендант", "dormitory.view dormitory.manage dormitory.edit dormitory.generate_docs");
    employee("clinic", 85, 148, "Редактор", "clinic.content_manage");
    return users;
}

export function accounts(users) {
    return users.filter(u => u.object_guid).map(({ login, object_guid, email, first_name, last_name }) =>
        ({ login, object_guid, email, first_name, last_name, password: login + "123" }));
}
