import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dispatchers, executors } from "./access.mjs";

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
    function employee(login, department, position, title, permissionGroups = [], roles = [2]) {
        const user = { ...person(login, personIndex++), department, position, title, roles, permissionGroups, permissions: [] };
        users.push(user);
        return user;
    }

    employee("admin", 1, 2, "Администратор баз данных", [dispatchers, executors], [4, 2]);
    employee("staff", 70, 126, "Оператор ЭВМ", ["Закупки: заявители"]);
    employee("staff2", 70, 94, "Инженер");
    employee("audit", 47, 59, "Главный бухгалтер");
    employee("accounting", 98, 12, "Ведущий бухгалтер");
    employee("rector", 46, 1, "Ректор", ["Закупки: ректорат"]);
    employee("head", 70, 120, "Начальник отдела", ["Закупки: руководители отделов"]);
    employee("vice-rector", 46, 144, "Проректор", ["Закупки: кураторы направлений"]);
    employee("economist", 80, 21, "Ведущий экономист", ["Закупки: экономисты"]);
    employee("commission", 80, 120, "Начальник планово-экономического отдела", ["Закупки: бюджетная комиссия"]);
    employee("contract", 51, 19, "Ведущий специалист по закупкам", ["Закупки: контрактная служба"]);
    employee("supplier", 70, 155, "Специалист по закупкам", ["Закупки: исполнители"]);
    employee("inventory", 55, 94, "Инженер", ["Закупки: приёмка", "Инвентарь: ответственные за учёт"]);
    employee("facilities", 49, 94, "Инженер", ["Помещения: администраторы", "Инвентарь: ответственные за учёт"]);
    employee("library", 71, 11, "Ведущий библиотекарь", ["Библиотека: редакторы"]);
    employee("analytics", 78, 4, "Аналитик", ["Опросы: организаторы"]);
    employee("vaccination", 85, 110, "Медицинская сестра", ["Вакцинация: регистраторы"]);
    employee("task-dispatch", 1, 70, "Диспетчер", [dispatchers]).uuid = "10000000-0000-4000-8000-000000000001";
    employee("task-executor", 1, 94, "Инженер", [executors]).uuid = "10000000-0000-4000-8000-000000000002";

    for (const n of [1, 2]) {
        employee("office-" + n, 53, 161 + n, "Специалист отдела расписания",
            ["Расписание: отдел расписания", "Расписание: редакторы учебного расписания"]);
    }
    employee("testing", 48, 162, "Специалист отдела тестирования", ["Отдел тестирования", "Тестирование: редакторы банков", "Расписание: отдел тестирования"]);
    for (const [id, name] of chairCodes) {
        if (id !== firstCode.get(name)) {
            // Сохраняем ФИО остальных пользователей при исключении трёх профилей дубля.
            personIndex += 3;
            continue;
        }
        employee("chair-" + id, id, 82, "Заведующий кафедрой", ["Расписание: заведующий кафедрой", "Расписание: согласование переносов"]);
        employee("teacher-" + id + "-1", id, 138, "Преподаватель", ["Преподаватель текущего контроля"], [3, 2]);
        employee("teacher-" + id + "-2", id, 74, "Доцент", ["Преподаватель текущего контроля"], [3, 2]);
    }

    const year = date.getFullYear();
    const deanGroups = ["Деканат: студенты и справки", "Расписание: согласование переносов", "Расписание: отзывы о занятиях"];
    for (const [faculty, department] of [[10, 64], [20, 66], [30, 67], [40, 68], [71, 65]]) {
        employee(faculty === 10 ? "dean" : "dean-" + faculty, department, 66, "Декан", deanGroups);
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
            users.push({ ...student, roles: [1], permissions: [], group, book: prefix + number,
                permissionGroups: student.object_guid ? ["Общежитие: запись на дежурство"] : [],
                birthday: (start - 18) + "-05-" + String(1 + number % 28).padStart(2, "0"),
                education: 1 + number % 3, dormitory: index % 2 === 0 });
        }
    }

    employee("dean-60", 54, 68, "Директор колледжа", ["Деканат: студенты и справки"]);
    employee("approval", 48, 162, "Специалист отдела тестирования", ["Тестирование: утверждение результатов"]);
    employee("warden", 144, 103, "Комендант", ["Общежитие: коменданты"]);
    employee("clinic", 85, 148, "Редактор", ["Клиника: редакторы"]);
    const parallel = { 32: 5, 35: 10, 39: 4, 40: 5, 41: 6, 42: 5, 44: 4, 45: 4 };
    for (const id of chairs) {
        for (let i = 3; i <= (parallel[id] ?? 2); i++) {
            employee("teacher-" + id + "-" + i, id, 138, "Преподаватель", ["Преподаватель текущего контроля"], [3, 2]);
        }
    }
    employee("admin-review", 1, 2, "Согласующий доступ в Salaria");
    return users;
}

export function accounts(users) {
    return users.filter(u => u.object_guid).map(({ login, object_guid, email, first_name, last_name }) =>
        ({ login, object_guid, email, first_name, last_name, password: login + "123" }));
}
