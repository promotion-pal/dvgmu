import { EventType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { groupImportRows } from "./schedula-subject-import.utils";

const diffgramNamespace = "urn:schemas-microsoft-com:xml-diffgram-v1";
const datasetNamespace = "http://tempuri.org/dsMMISDB.xsd";
const maxPlxSize = 8 * 1024 * 1024;
const maxPlannedHours = 2 ** 31 - 1;
export const defaultCycleFromCourse = 4;
const classTypes = new Map([
    [101, EventType.LECTURE],
    [102, EventType.LAB],
    [103, EventType.CLASS],
    [104, EventType.CLASS],
    [141, EventType.CONSULTATION],
]);

type PlxDiscipline = {
    code: string;
    name: string;
    department: string;
    departmentNumber?: string;
    departmentAbbreviation?: string;
};

type PlxSubject = PlxDiscipline & {
    parent?: string;
    type: number;
    counted: boolean;
    optional: boolean;
};

export type PlxHours = PlxDiscipline & {
    sourceKey: string;
    kinds: readonly string[];
    type: EventType;
    cycleEligible?: boolean;
    plannedHours: number;
    requiresChoice: boolean;
};

export type PlxOption = {
    code: string;
    name: string;
    variants: { code: string; name: string; hours: PlxHours[] }[];
};

export type PlxSemester = {
    semester: number;
    dateFrom: string;
    dateTo?: string;
    lastCalendarDate: string;
    optional: PlxOption[];
    required: PlxHours[];
    assessments: { subject: string; kind: string; count: number }[];
};

export type PlxPlan = {
    course: number;
    faculty: string;
    program: string;
    programCode: string;
    cohort: number;
    academicYear: string;
    groupCount?: number;
    semesters: PlxSemester[];
};

function fail(message: string): never {
    throw new Error(message);
}

function value(element: Element, field: string) {
    const text = element.getAttribute(field)?.trim();
    return text || fail(`В таблице «${element.localName}» отсутствует поле «${field}».`);
}

function int(element: Element, field: string, min = 1, max = maxPlannedHours) {
    const text = value(element, field);
    const number = Number(text);
    if (!/^\d+$/.test(text) || !Number.isInteger(number) || number < min || number > max) {
        fail(`В таблице «${element.localName}» некорректное значение в поле «${field}».`);
    }
    return number;
}

function flag(element: Element, field: string) {
    const text = value(element, field);
    if (text !== "true" && text !== "false") fail(`В таблице «${element.localName}» некорректный признак «${field}».`);
    return text === "true";
}

function dateValue(element: Element, field: string, optional = false) {
    if (optional && !element.hasAttribute(field)) return undefined;
    const text = value(element, field);
    const date = text.slice(0, 10);
    const time = Date.parse(date);
    if (!/^\d{4}-\d{2}-\d{2}T00:00:00$/.test(text) || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) {
        fail(`В таблице «${element.localName}» некорректная дата «${field}».`);
    }
    return date;
}

type Tables = Map<string, Element[]>;

function readTable(data: Tables, name: string, optional = false) {
    const records = new Map<number, Element>();
    for (const element of data.get(name) ?? []) {
        if (element.namespaceURI !== datasetNamespace || element.children.length) fail(`Неизвестный формат таблицы «${name}».`);
        const id = int(element, "Код");
        if (records.has(id)) fail(`В таблице «${name}» повторяется код ${id}.`);
        records.set(id, element);
    }
    if (!optional && !records.size) fail(`В PLX отсутствует таблица «${name}».`);
    return records;
}

function related<T>(records: Map<number, T>, element: Element, field: string) {
    const item = records.get(int(element, field));
    if (!item) fail(`В таблице «${element.localName}» нет связанной записи для поля «${field}».`);
    return item;
}

function sourceData(bytes: ArrayBuffer) {
    if (bytes.byteLength > maxPlxSize) fail("Учебный план PLX больше 8 МБ.");
    const bom = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
    if (bom[0] !== 0xff || bom[1] !== 0xfe) fail("Выберите исходную выгрузку PLX в кодировке UTF-16LE.");
    let text: string;
    try {
        text = new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
    } catch {
        fail("Повреждена кодировка учебного плана PLX.");
    }
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) fail("Учебный план содержит неподдерживаемые объявления XML.");
    if (!/^<\?xml\s+version=["']1\.0["']\s+encoding=["']utf-16(?:le)?["']\s*\?>/i.test(text)) {
        fail("В файле PLX отсутствует объявление XML для UTF-16.");
    }
    const xml = new DOMParser().parseFromString(text, "application/xml");
    const root = xml.documentElement;
    if (xml.getElementsByTagNameNS("*", "parsererror").length) fail("Не удалось прочитать XML учебного плана.");
    const diffgram = root.firstElementChild;
    const dataset = diffgram?.firstElementChild;
    if (root.localName !== "Документ" || root.namespaceURI || root.getAttribute("Тип") !== "УЧЕБНЫЙ ПЛАН" ||
        root.getAttribute("СеместровНаКурсе") !== "2" || root.children.length !== 1 ||
        diffgram?.localName !== "diffgram" || diffgram.namespaceURI !== diffgramNamespace || diffgram.children.length !== 1 ||
        dataset?.localName !== "dsMMISDB" || dataset.namespaceURI !== datasetNamespace) {
        fail("Файл не соответствует структуре выгрузки учебного плана PLX.");
    }
    return groupImportRows(dataset.children, element => element.localName);
}

function subjectsOf(data: Tables, plan: Element) {
    const departmentRows = readTable(data, "Кафедры");
    const objectTypes = readTable(data, "СправочникТипОбъекта");
    const objectKinds = readTable(data, "СправочникВидОбъекта");
    const inputRows = readTable(data, "ПланыСтроки");
    const subjects = new Map<number, PlxSubject>();
    const codes = new Set<string>();
    const encoder = new TextEncoder();
    const planId = int(plan, "Код");
    const programId = int(plan, "КодООП");
    for (const [id, row] of inputRows) {
        if (int(row, "КодПлана") !== planId || int(row, "КодООП") !== programId) {
            fail("В PLX найдена строка другого учебного плана.");
        }
        const name = value(row, "Дисциплина");
        const code = value(row, "ДисциплинаКод");
        if (codes.has(code) || encoder.encode(code).length > 96) fail(`Некорректный или повторный код дисциплины «${code}».`);
        codes.add(code);
        const type = int(related(objectTypes, row, "ТипОбъекта"), "Код");
        related(objectKinds, row, "ВидОбъекта");
        const parent = row.hasAttribute("КодРодителя") ? related(inputRows, row, "КодРодителя") : undefined;
        if (parent?.hasAttribute("КодРодителя")) fail(`Неподдерживаемая вложенность у дисциплины «${name}».`);
        const department = row.hasAttribute("КодКафедры") ? related(departmentRows, row, "КодКафедры") : undefined;
        subjects.set(id, {
            code, name, type, counted: flag(row, "СчитатьВПлане"), optional: flag(row, "Факультатив"),
            parent: parent ? value(parent, "ДисциплинаКод") : undefined,
            department: department ? value(department, "Название") : "",
            departmentNumber: department?.getAttribute("Номер")?.trim(),
            departmentAbbreviation: department?.getAttribute("Сокращение")?.trim(),
        });
    }
    return subjects;
}

export function plxWorkType(code: string, workCode: number, course: number, cycleFromCourse = defaultCycleFromCourse) {
    if (workCode !== 103 && workCode !== 116) return classTypes.get(workCode);
    const block = code.split(".", 1)[0];
    if (block === "Б2") return EventType.PRACTICE;
    if (block === "Б3") return EventType.GIA;
    if (block === "Б1" && course >= cycleFromCourse) return EventType.CYCLE;
    return EventType.CLASS;
}

function semesterCalendar(data: Tables, graphId: number, course: number) {
    const entries = new Map<string, { dateFrom: string; dateTo?: string; days: Set<string>; lastCalendarDate: string }>();
    for (const row of readTable(data, "ПланыГрафикиСеместры").values()) {
        const key = `${int(row, "Курс")}:${int(row, "Семестр", 1, 2)}`;
        const dateFrom = dateValue(row, "ДатаНачала")!;
        const dateTo = dateValue(row, "ДатаОкончания", true);
        if (int(row, "КодГрафика") !== graphId || entries.has(key) || (dateTo && dateTo < dateFrom)) fail("Некорректные границы семестра в КУГ PLX.");
        entries.set(key, { dateFrom, dateTo, days: new Set<string>(), lastCalendarDate: "" });
    }
    for (const row of readTable(data, "ПланыГрафикиЯчейки").values()) {
        const key = `${int(row, "Курс")}:${int(row, "Семестр", 1, 2)}`;
        const entry = entries.get(key);
        const day = dateValue(row, "DateElementGYP")!;
        int(row, "КодВидаДеятельности");
        int(row, "КоличествоЧастейВНеделе");
        if (int(row, "КодГрафика") !== graphId || !entry || entry.days.has(day) ||
            day < entry.dateFrom || (entry.dateTo && day > entry.dateTo)) fail("Некорректная ячейка КУГ в файле PLX.");
        entry.days.add(day);
        if (day > entry.lastCalendarDate) entry.lastCalendarDate = day;
    }
    return [1, 2].map((semester): PlxSemester => {
        const entry = entries.get(`${course}:${semester}`);
        if (!entry?.lastCalendarDate) fail(`В PLX отсутствует КУГ для ${semester}-го семестра ${course}-го курса.`);
        const { dateFrom, dateTo, lastCalendarDate } = entry;
        return { semester, dateFrom, dateTo, lastCalendarDate, optional: [], required: [], assessments: [] };
    });
}

function readHours(data: Tables, subjects: Map<number, PlxSubject>, plan: PlxPlan, cycleFromCourse: number) {
    const works = new Map([...readTable(data, "СправочникВидыРабот")].map(([id, work]) => [id, {
        name: value(work, "Название"), audience: flag(work, "Аудиторный"), contact: flag(work, "Контактный"),
    }]));
    const { course, cohort, programCode, semesters } = plan;
    const hourTypes = readTable(data, "СправочникТипаЧасов");
    const bySemester = [new Map<string, PlxHours>(), new Map<string, PlxHours>()];
    const seen = new Set<string>();
    const parents = new Set([...subjects.values()].flatMap(subject => subject.parent ? [subject.parent] : []));
    for (const row of readTable(data, "ПланыНовыеЧасы").values()) {
        const subject = related(subjects, row, "КодОбъекта");
        const work = related(works, row, "КодВидаРаботы");
        related(hourTypes, row, "КодТипаЧасов");
        const workCode = int(row, "КодВидаРаботы");
        const hourType = int(row, "КодТипаЧасов");
        const inCourse = int(row, "Курс");
        const semester = int(row, "Семестр", 1, 2);
        const session = int(row, "Сессия", 0);
        const count = int(row, "Количество", 0);
        const credited = flag(row, "Переаттестовано");
        const source = `${subject.code}|${workCode}|${hourType}|${inCourse}|${semester}|${session}`;
        if (seen.has(source)) fail(`Повторяются часы по дисциплине «${subject.name}».`);
        seen.add(source);
        if (inCourse !== course || hourType !== 1 || credited || !count || parents.has(subject.code)) continue;
        const kind = work.name;
        const type = plxWorkType(subject.code, workCode, course, cycleFromCourse) ??
            (work.audience || work.contact ? EventType.UNSPECIFIED : undefined);
        if (type === undefined) {
            if (workCode <= 49 || workCode === 108) semesters[semester - 1].assessments.push({ subject: subject.name, kind, count });
            continue;
        }
        // Идентификатор прежнего импорта не зависит от порога и ручного выбора вида занятия.
        const sourceType = subject.type === 3 && work.audience ? workCode : classTypes.get(workCode) ?? workCode;
        const prefix = `plx-${programCode}-${cohort}-${subject.code}-`;
        const rows = bySemester[semester - 1];
        const key = prefix + sourceType;
        const sourceKey = rows.has(key) && rows.get(key)?.type !== type ? prefix + workCode : key;
        const cycleEligible = plxWorkType(subject.code, workCode, course, 1) === EventType.CYCLE;
        const previous = rows.get(sourceKey);
        if (previous) {
            previous.cycleEligible &&= cycleEligible;
            previous.plannedHours += count;
            if (previous.plannedHours > maxPlannedHours) fail(`Слишком большой объём часов по дисциплине «${subject.name}».`);
            previous.kinds = [...new Set([...previous.kinds, kind])];
        } else {
            rows.set(sourceKey, {
                code: subject.code, name: subject.name, department: subject.department,
                departmentNumber: subject.departmentNumber, departmentAbbreviation: subject.departmentAbbreviation,
                sourceKey, kinds: [kind], type, cycleEligible, plannedHours: count, requiresChoice: type === EventType.UNSPECIFIED,
            });
        }
    }
    const byCode = new Map([...subjects.values()].map(item => [item.code, item]));
    for (const [index, hours] of bySemester.entries()) {
        const options = new Map<string, PlxOption>();
        for (const hoursRow of hours.values()) {
            const subject = byCode.get(hoursRow.code)!;
            const parent = byCode.get(subject.parent ?? "");
            if (parent?.type === 5 || subject.optional || !subject.counted) {
                const source = parent?.type === 5 ? parent : subject;
                let choice = options.get(source.code);
                if (!choice) {
                    choice = { code: source.code, name: source.name, variants: [] };
                    options.set(choice.code, choice);
                }
                let variant = choice.variants.find(item => item.code === hoursRow.code);
                if (!variant) {
                    variant = { code: hoursRow.code, name: hoursRow.name, hours: [] };
                    choice.variants.push(variant);
                }
                variant.hours.push(hoursRow);
            } else {
                semesters[index].required.push(hoursRow);
            }
        }
        semesters[index].optional = [...options.values()];
    }
    if (!semesters.some(semester => semester.required.length || semester.optional.length)) fail("В учебном плане нет аудиторной или контактной нагрузки для текущего курса.");
}

export function parsePlx(bytes: ArrayBuffer, cycleFromCourse = defaultCycleFromCourse): PlxPlan {
    const data = sourceData(bytes);
    const planRows = readTable(data, "Планы");
    if (planRows.size !== 1) fail("Файл должен содержать один учебный план.");
    const plan = [...planRows.values()][0];
    const program = related(readTable(data, "ООП"), plan, "КодООП");
    const faculty = related(readTable(data, "Факультеты"), plan, "КодФакультета");
    const cohort = int(plan, "ГодНачалаПодготовки", 1900, 9998);
    const academicYear = value(plan, "УчебныйГод");
    const year = /^(\d{4})-(\d{4})$/.exec(academicYear);
    if (!year || Number(year[2]) !== Number(year[1]) + 1) fail("Некорректный учебный год в файле PLX.");
    const course = Number(year[1]) - cohort + 1;
    if (course < 1 || course > 6) fail("Учебный год и год набора в PLX не соответствуют курсу от 1 до 6.");
    const programCode = value(program, "Шифр");
    if (!/^\d{2}\.\d{2}\.\d{2}$/.test(programCode)) fail("Некорректный код специальности в файле PLX.");
    const planCount = [...readTable(data, "ПланыКонтингент", true).values()].find(row => int(row, "Курс") === course);
    const result = {
        course, faculty: value(faculty, "Факультет"), program: value(program, "Название"), programCode,
        cohort, academicYear, groupCount: planCount ? int(planCount, "ЧислоГрупп", 0) : undefined,
        semesters: semesterCalendar(data, int(related(readTable(data, "ПланыНовыеГрафики"), plan, "КодГрафика"), "Код"), course),
    };
    readHours(data, subjectsOf(data, plan), result, cycleFromCourse);
    return result;
}

export function readPlxFile(file: File, cycleFromCourse = defaultCycleFromCourse) {
    if (!file.name.toLowerCase().endsWith(".plx")) fail("Выберите файл с расширением .plx.");
    if (file.size > maxPlxSize) fail("Учебный план PLX больше 8 МБ.");
    return file.arrayBuffer().then(bytes => parsePlx(bytes, cycleFromCourse));
}
