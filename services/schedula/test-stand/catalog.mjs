import assert from "node:assert/strict";
import { createHash } from "node:crypto";

function id(prefix, key) {
    return prefix + "-" + createHash("sha256").update(key).digest("hex").slice(0, 20);
}

function departmentLookup(ui) {
    const options = ui.indexDepartments(ui.TEACHING_DEPARTMENT_OPTIONS);
    const fallback = {
        "16-фтскэ": 25, "48-оскхиэдпо": 29,
        "стоматологии хирургической": 21,
        "анестезиологии-реаниматологии, трансфузиологии": 3,
    };
    return row => {
        const choices = ui.sourceDepartmentChoices(row, options);
        return choices.length ? Math.min(...choices.map(option => option.value)) : fallback[ui.sourceDepartmentKey(row)];
    };
}

export function disciplines(ui, rows) {
    const department = departmentLookup(ui);
    const mapping = new Map(rows.map(row => [ui.sourceDepartmentKey(row), department(row)]));
    const medicine = rows.filter(row => row.plan.startsWith("310501-"));
    const priority = new Map(ui.subjectImportCandidates(medicine, [], mapping, new Map())
        .filter(row => row.departmentId).map(row => [row.key, row.departmentId]));
    const all = ui.subjectImportCandidates(rows, [], mapping, priority);
    const subjects = all.filter(row => row.status === "new").map(row => ({
        id: id("subject", row.key), name: row.name, departmentId: row.departmentId,
    }));
    const skipped = all.filter(row => row.status !== "new").map(row => ({
        name: row.name, departments: [...new Set(row.sources.map(s => s.department))], reason: row.status,
    }));
    return { subjects, skipped };
}

export function facilities(ui, columns) {
    const department = departmentLookup(ui);
    const sites = new Map();
    const rooms = [];
    // В военном госпитале у пульмонологии и ПТО на одном этаже указаны разные аудитории № 4.
    const normalized = columns.map(col => ({
        ...col, clinical: !!col.clinical, name: col.name ?? "", department: col.department ?? "",
        number: col.clinical && col.number === "4" && col.name?.includes("ПТО") ? "4 (ПТО)" : col.number ?? "",
        site: col.site ?? "", address: col.address ?? "",
    }));
    for (const row of ui.groupRooms(normalized, {})) {
        const col = row.columns[0];
        const siteId = id("site", row.location);
        const name = col.site || col.name;
        const address = col.address || /Воронежское шоссе, 164/u.exec(name)?.[0] || "Адрес уточняется";
        sites.set(siteId, { id: siteId, name, address, clinical: col.clinical });
        const owners = row.departments.map(departmentName => department({ department: departmentName, departmentCode: "" }));
        assert.ok(owners.length <= 1 && owners.every(Boolean), `Уточните кафедру ${col.source}: ${row.departments}`);
        const hall = col.kind === "lecture" && /№\s*(\d+)/u.exec(col.name);
        const room = {
            id: hall ? "hall-" + hall[1] : id("room", row.id), siteId, roomNumber: row.number,
            name: row.name || `Учебная комната · ${col.department} (${col.source.split("!").at(-1)})`,
            purpose: "ROOM_PURPOSE_TEACHING", ownership: col.clinical ? "ROOM_OWNERSHIP_EXTERNAL" : "ROOM_OWNERSHIP_UNIVERSITY",
            capacity: row.capacities.length === 1 ? row.capacities[0] : undefined,
            description: row.columns.map(c => c.source + (c.capacityText ? " · " + c.capacityText : "")).join(", "),
        };
        rooms.push({ room, placement: { siteId, roomNumber: row.number }, departmentId: owners[0] });
    }
    assert.equal(new Set(rooms.map(r => r.room.id)).size, rooms.length);
    return { sites: [...sites.values()], rooms };
}

const roomService = "facilities.service.RoomService";

export async function fetchFacilities(office, entity, field) {
    const records = [];
    let afterId;
    do {
        const page = await office(entity + "Fetch", { afterId, limit: 100 }, roomService);
        for (const record of page[field] ?? []) records.push(record.room ?? record);
        afterId = page.nextAfterId;
    } while (afterId);
    return records;
}

export async function saveFacilities(office, { sites, rooms }) {
    const knownSites = new Set((await fetchFacilities(office, "Site", "sites")).map(site => site.id));
    const knownRooms = new Set((await fetchFacilities(office, "Room", "rooms")).map(room => room.id));
    for (const site of sites) if (!knownSites.has(site.id)) await office("SiteSave", { site }, roomService);
    for (const input of rooms) if (!knownRooms.has(input.room.id)) await office("RoomSave", input, roomService);
}
