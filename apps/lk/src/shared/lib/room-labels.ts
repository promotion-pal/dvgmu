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

export function roomTitle(name: string, number: string, siteLabel?: string) {
    const label = number && numberKey(name.replace(/^(?:аудитория|ауд\.)\s*/iu, "")) !== numberKey(number)
        ? [`ауд. ${number}`, name].filter(Boolean).join(" · ")
        : number ? `ауд. ${number}` : name;
    return [siteLabel || "Площадка не выбрана", label || "Помещение не указано"].join(" · ");
}
