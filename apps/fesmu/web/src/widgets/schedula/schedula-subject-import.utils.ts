export interface SubjectImportSource {
    source: string;
    plan: string;
    code: string;
    name: string;
    department: string;
    departmentCode: string;
    faculty: string;
    program: string;
}

export type Department = { value: number; label: string };
type CatalogSubject = { id: string; name: string; departmentId: number };

const departmentAliases: Record<string, string> = {
    "1-аиг": "акушерства и гинекологии",
    "2-гт": "госпитальной терапии",
    "3-оикх": "общей и клинической хирургии",
    "4-нитаскох": "нормальной и топографической анатомии с курсом оперативной хирургии",
    "5-ибиэ": "инфекционных болезней и эпидемиологии",
    "6-ия": "иностранных языков",
    "7-ктиэм": "клинической токсикологии и экстремальной медицины",
    "8-нин": "неврологии и нейрохирургии",
    "9-нипф": "нормальной и патологической физиологии",
    "11-лор": "оториноларингологии",
    "12-паисм": "патологической анатомии и судебной медицины",
    "13-пин": "психиатрии и наркологии",
    "14-тио": "травматологии и ортопедии",
    "15-уин": "урологии и нефрологии",
    "17-бхиклд": "биологической химии и клинической лабораторной диагностики",
    "18-биг": "биологии и генетики",
    "20-дхтио": "детской хирургии, травматологии и ортопедии",
    "21-мвии": "микробиологии, вирусологии и иммунологии",
    "22-пвбскф": "пропедевтики внутренних болезней с курсом фтизиатрии",
    "23-тписф": "терапии педиатрического и стоматологического факультетов",
    "24-ф": "философии",
    "25-д": "дерматовенерологии",
    "26-схичх": "стоматологии хирургической и челюстно-лицевой хирургии",
    "27-со": "стоматологии ортопедической",
    "28-сдв": "стоматологии детского возраста",
    "29-ст": "стоматологии терапевтической",
    "30-фвиз": "физического воспитания и здоровья",
    "31-оиэф": "организации и экономики фармации",
    "32-фмии": "физики, математики и информатики",
    "33-фиф": "фармации и фармакологии",
    "34-хим": "химии",
    "35-пип": "педагогики и психологии",
    "36-сдсксд": "сестринского дела с курсом социальных дисциплин",
    "37-атисмп": "анестезиологии-реаниматологии, трансфузиологии и скорой медицинской помощи",
    "41-гциэ": "гистологии, эмбриологии и цитологии",
    "42-гифпскпдб": "госпитальной и факультетской педиатрии с курсом пропедевтики детских болезней",
    "43-ппскдиб": "поликлинической педиатрии с курсом детских инфекционных болезней",
    "44-озиз": "общественного здоровья и здравоохранения",
    "45-гиг": "гигиены",
    "49-вбгиид": "внутренних болезней, гериатрии и инструментальной диагностики",
    "50-пнипскнм": "педиатрии, неонатологии и перинатологии с курсом неотложной медицины",
    "51-фирм": "физической и реабилитационной медицины",
    "52-фиптскэ": "факультетской и поликлинической терапии с курсом эндокринологии",
};

export const subjectDisplayName = (name: string) => name.normalize("NFC").trim().replace(/\s+/gu, " ");
export const subjectImportName = (name: string) => subjectDisplayName(name).toLocaleLowerCase("ru");

const normalizeDepartment = (value: string) => subjectImportName(value).replaceAll("ё", "е")
    .replace(/^кафедра /u, "").replace(/ \(код mdm \d+\)$/u, "");

type SourceDepartment = Pick<SubjectImportSource, "department" | "departmentCode">;

function sourceDepartment(source: SourceDepartment) {
    const label = normalizeDepartment(source.department.replace(/^\d+\s*[-–—]\s*/u, ""));
    const key = source.departmentCode ? `${source.departmentCode}-${label}` : label;
    return { key, name: Object.hasOwn(departmentAliases, key) ? departmentAliases[key] : label };
}

export const sourceDepartmentKey = (source: SourceDepartment) => sourceDepartment(source).key;
export const indexDepartments = (options: Department[]) => groupImportRows(options, option => normalizeDepartment(option.label));

export function sourceDepartmentChoices(source: SourceDepartment, options: Map<string, Department[]>) {
    return options.get(sourceDepartment(source).name) ?? [];
}

export function suggestSourceDepartments(sources: SubjectImportSource[], options: Department[]) {
    const departments = new Map<string, { key: string; label: string; candidates: Department[] }>();
    const byName = indexDepartments(options);
    for (const source of sources) {
        const { key, name } = sourceDepartment(source);
        if (departments.has(key)) continue;
        departments.set(key, { key, label: source.department, candidates: byName.get(name) ?? [] });
    }
    return [...departments.values()].sort((a, b) => a.label.localeCompare(b.label, "ru", { numeric: true }));
}

type SubjectImportStatus = "new" | "exists" | "unmapped" | "conflict";

export interface SubjectImportCandidate {
    key: string;
    name: string;
    sources: SubjectImportSource[];
    departmentId?: number;
    departmentChoices: number[];
    current: CatalogSubject[];
    status: SubjectImportStatus;
}

export function groupImportRows<T>(rows: Iterable<T>, keyOf: (row: T) => string) {
    const groups = new Map<string, T[]>();
    for (const row of rows) {
        const key = keyOf(row);
        const group = groups.get(key);
        if (group) group.push(row);
        else groups.set(key, [row]);
    }
    return groups;
}

export function subjectImportCandidates(sources: SubjectImportSource[], subjects: CatalogSubject[], departments: ReadonlyMap<string, number>,
    overrides: ReadonlyMap<string, number>): SubjectImportCandidate[] {
    const sourceGroups = groupImportRows(sources, row => subjectImportName(row.name));
    const existing = groupImportRows(subjects, row => subjectImportName(row.name));
    return [...sourceGroups].map(([key, rows]): SubjectImportCandidate => {
        const current = existing.get(key) ?? [];
        const fromSources = rows.map(row => departments.get(sourceDepartmentKey(row)));
        const departmentChoices = [...new Set(fromSources.filter((value): value is number => !!value))];
        const mapped = fromSources.every(value => !!value);
        const override = overrides.get(key);
        const departmentId = mapped && departmentChoices.length === 1 ? departmentChoices[0]
            : mapped && current.length === 0 && override && departmentChoices.includes(override) ? override : undefined;
        let status: SubjectImportStatus = "unmapped";
        if (current.length > 1 || current.length === 1 && departmentChoices.some(value => value !== current[0].departmentId)) status = "conflict";
        else if (departmentId) status = current.length ? "exists" : "new";
        else if (mapped) status = "conflict";
        return { key, name: subjectDisplayName(rows[0].name), sources: rows, current, departmentChoices, departmentId, status };
    }).sort((a, b) => a.name.localeCompare(b.name, "ru"));
}
