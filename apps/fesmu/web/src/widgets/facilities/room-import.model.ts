import { RoomOwnership, RoomPurpose, type RoomRecord, type RoomType, type Site } from "@fesmu/contract/facilities/service/room.service_pb";
import { TEACHING_DEPARTMENT_OPTIONS, teachingDepartmentLabel } from "@/shared/config/departments";

export type RoomSource = {
    source: string;
    site: string;
    address: string;
    number: string;
    name: string;
    department: string;
    capacity?: number;
    capacityText: string;
    clinical: boolean;
    kind: string;
};

export type RoomImportRow = {
    id: string;
    location: string;
    columns: RoomSource[];
    name: string;
    number: string;
    departments: string[];
    capacities: number[];
    kinds: string[];
};

export type RoomLocation = Pick<Site, "id" | "name" | "address" | "clinical" | "archived">;

export function normalize(value: string) {
    return value.replace(/\p{White_Space}+/gu, " ").trim().toLowerCase().replaceAll("ё", "е");
}

export function siteName(value: string) {
    const name = normalize(value);
    const building = /^(?:учебный )?корпус\s*(?:(?:№|no\.?)\s*)?(\d+)(?:\s*\([^)]*\))?$/u.exec(name);
    return building ? `корпус ${building[1]}` : name;
}

export function numberKey(value: string) {
    return normalize(value).replace(/^(?:№|no\.?) *(?=\d)/u, "");
}

const unique = <T>(values: T[]) => [...new Set(values)];

export function locationKey(column: RoomSource) {
    return column.site || column.address ? JSON.stringify([column.clinical, siteName(column.site), normalize(column.address)]) : column.source;
}

export function proposedSite(column: RoomSource, sites: Site[]) {
    const address = normalize(column.address);
    const name = siteName(column.site);
    const candidates = sites.filter(site => !site.archived && site.clinical === column.clinical &&
        (name || address) && (!name || siteName(site.name) === name) && (!address || normalize(site.address) === address));
    return candidates.length === 1 ? candidates[0].id : "";
}

export function groupRooms(columns: RoomSource[], siteIds: Readonly<Record<string, string>>) {
    const groups = new Map<string, RoomSource[]>();
    for (const column of columns) {
        const location = locationKey(column);
        const place = siteIds[location] || location;
        const identity = column.number ? ["number", numberKey(column.number)] : column.name ? ["name", normalize(column.name)] : ["source", column.source];
        const id = JSON.stringify([place, ...identity]);
        const group = groups.get(id);
        if (group) group.push(column);
        else groups.set(id, [column]);
    }
    return [...groups.entries()].map(([id, columns]): RoomImportRow => {
        const first = columns[0];
        return {
            id, location: locationKey(first), columns,
            name: columns.find(column => column.name)?.name ?? (first.number
                ? `${columns.some(column => column.kind === "computer") ? "Компьютерный класс" : "Аудитория"} №${first.number}`
                : ""),
            number: first.number,
            departments: unique(columns.map(column => column.department).filter(Boolean)),
            capacities: unique(columns.flatMap(column => column.capacity === undefined ? [] : [column.capacity])),
            kinds: unique(columns.map(column => column.kind).filter(Boolean)),
        };
    });
}

export function importSiteLabel(site: RoomLocation | undefined, labels: ReadonlyMap<string, string>, source: RoomSource) {
    if (!site) return source.address || source.site;
    return labels.get(site.id) || site.address;
}

export function roomTitle(name: string, number: string, siteLabel?: string) {
    const label = number && numberKey(name.replace(/^(?:аудитория|ауд\.)\s*/iu, "")) !== numberKey(number)
        ? [`ауд. ${number}`, name].filter(Boolean).join(" · ")
        : number ? `ауд. ${number}` : name;
    return [siteLabel || "Площадка не выбрана", label || "Помещение не указано"].join(" · ");
}

export function matchRoom(rooms: RoomRecord[], site: RoomLocation | undefined, number: string, name: string) {
    const onSite = site ? rooms.filter(({ room }) => room && room.siteId === site.id &&
        (site.id || normalize(room.location) === normalize(site.address))) : [];
    const exact = onSite.filter(({ room }) => room && (number
        ? room.roomNumber && numberKey(room.roomNumber) === numberKey(number)
        : name && normalize(room.name) === normalize(name)));
    const legacy = number && !exact.length ? onSite.filter(({ room }) => room && !room.roomNumber &&
        (normalize(room.name) === normalize(name) || numberKey(room.name.replace(/^(?:аудитория|ауд\.|кабинет|зал)\s*/iu, "")) === numberKey(number))) : [];
    return { onSite, exact, legacy };
}

export function unavailableRoom(record: RoomRecord) {
    if (record.archived) return "Помещение в архиве";
    if (record.room?.purpose === RoomPurpose.UNSPECIFIED) return "Назначение помещения не уточнено";
    if (record.room?.purpose !== RoomPurpose.TEACHING) return "Помещение неучебное";
    return "";
}

export type RoomImportChoice = {
    roomId?: string;
    number?: string;
    name?: string;
    capacity?: string;
    department?: number;
    typeCode?: string;
    ownership?: RoomOwnership;
};

export const departmentOptions = [{ value: "0", label: "Без закрепления" }, ...TEACHING_DEPARTMENT_OPTIONS.map(({ value, label }) => ({ value: String(value), label }))];
export const newRoomChoice = "__room_import_create__";

const typeNames: Record<string, string> = { lecture: "лекционный зал", computer: "компьютерный класс" };

function suggestedDepartment(row: RoomImportRow) {
    if (!row.departments.length) return 0;
    if (row.departments.length > 1 || row.columns.some(column => column.kind && !column.department)) return undefined;
    const expected = normalize(row.departments[0]);
    const matches = departmentOptions.filter(option => normalize(option.label).replace(/ \(код mdm \d+\)$/u, "") === expected);
    return matches.length === 1 ? Number(matches[0].value) : undefined;
}

export function roomAction(row: RoomImportRow, choice: RoomImportChoice, site: RoomLocation | undefined, rooms: RoomRecord[], types: RoomType[],
    canEditRoom: boolean, previewSite?: RoomLocation) {
    const name = (choice.name ?? row.name).trim();
    const number = (choice.number ?? row.number).trim();
    const capacityText = choice.capacity ?? (row.capacities.length === 1 ? String(row.capacities[0]) : "");
    const capacity = capacityText === "" ? undefined : Number(capacityText);
    const defaultTypes = types.filter(type => row.kinds.length === 1 && typeNames[row.kinds[0]] === normalize(type.name));
    const typeCode = choice.typeCode ?? (defaultTypes.length === 1 ? defaultTypes[0].code : "");
    const department = choice.department ?? suggestedDepartment(row);
    const { onSite, exact, legacy } = matchRoom(rooms, site, number, name);
    const roomId = choice.roomId ?? (exact.length === 1 ? exact[0].room!.id : "");
    const record = onSite.find(item => item.room?.id === roomId);
    const existing = record?.room;
    const existingDepartments = existing?.departments?.ids ?? [];
    const capacityConflict = row.capacities.length > 1 || row.columns.some(column => column.capacityText && column.capacity === undefined);
    const next = {
        name, number, capacity, capacityText, department, typeCode, onSite, record, roomId,
        ownership: choice.ownership ?? RoomOwnership.UNSPECIFIED, capacityConflict,
    };
    const invalid = (status: string) => ({ ...next, status, action: undefined });
    const ready = (action: "create" | "fill" | "attach", status: string) => ({ ...next, status, action });
    if (!site || site.archived || row.columns.some(column => column.clinical !== site.clinical)) return invalid("Выберите действующую площадку подходящего типа");
    if (previewSite && (previewSite.id !== site.id || previewSite.name !== site.name || previewSite.address !== site.address)) {
        return invalid("Площадка изменилась");
    }
    if (choice.roomId === undefined && (exact.length > 1 || legacy.length)) return invalid("Выберите карточку помещения");
    if (roomId && roomId !== newRoomChoice && !record) return invalid("Выберите карточку помещения");
    if (!name && !record) return invalid("Укажите помещение");
    if (capacity !== undefined && (!Number.isInteger(capacity) || capacity < 1 || capacity > 2147483647)) return invalid("Проверьте вместимость");
    if (record && existing) {
        const unavailable = unavailableRoom(record);
        if (unavailable) return invalid(unavailable);
        if (existing.roomNumber && number && numberKey(existing.roomNumber) !== numberKey(number)) return invalid("Номер карточки отличается от номера в файле");
        if (department && existingDepartments.length && (existingDepartments.length !== 1 || existingDepartments[0] !== department)) {
            return invalid(`Текущая привязка · ${existingDepartments.map(teachingDepartmentLabel).join(", ")}`);
        }
        if (department === undefined && !existingDepartments.length) return invalid("Подтвердите кафедру");
        if (exact.some(item => item.room?.id !== existing.id) && !existing.roomNumber) return invalid("Номер уже есть у другой карточки этого корпуса");
        if (capacityConflict && canEditRoom && existing.capacity === undefined && choice.capacity === undefined) return invalid("Подтвердите вместимость");
        const fill = !existing.roomNumber && !!number || existing.capacity === undefined && capacity !== undefined ||
            !existing.typeCode && !!typeCode;
        if (fill && canEditRoom) return ready("fill", "Дополнить карточку");
        if (department && !existingDepartments.length) return ready("attach", "Закрепить за кафедрой");
        return invalid("Карточка уже в реестре");
    }
    if (exact.length) return invalid("Для этого корпуса и номера уже есть карточка");
    if (!canEditRoom) return invalid("Создание помещения требует права на реестр");
    if (department === undefined) return invalid("Подтвердите кафедру");
    if (capacityConflict && choice.capacity === undefined) return invalid("Подтвердите вместимость");
    return ready("create", "Создать помещение");
}
