export interface HolidayDate {
    date: string;
    name: string;
}

// XMLCalendar publishes explicit exceptions to the ordinary working week.
export async function productionHolidays(year: number, signal: AbortSignal): Promise<HolidayDate[]> {
    const response = await fetch(`https://raw.githubusercontent.com/xmlcalendar/data/master/ru/${year}/calendar.xml`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]), credentials: "omit", referrerPolicy: "no-referrer",
    });
    if (!response.ok) throw new Error(`Календарь за ${year} год недоступен`);
    const xml = new DOMParser().parseFromString(await response.text(), "application/xml");
    const root = xml.documentElement;
    // Earlier Russian editions omit country. The feed path already selects Russia.
    const country = root.getAttribute("country");
    if (root.tagName !== "calendar" || (country && country !== "ru") || root.getAttribute("year") !== String(year) || !root.querySelector("days")) {
        throw new Error("Не удалось прочитать производственный календарь");
    }
    const names = new Map(Array.from(root.querySelectorAll("holidays > holiday"), (node) =>
        [node.getAttribute("id"), node.getAttribute("title")]));
    const days: HolidayDate[] = [];
    for (const node of root.querySelectorAll('days > day[t="1"]')) {
        const day = node.getAttribute("d");
        if (!day || !/^\d{2}\.\d{2}$/.test(day)) throw new Error("Некорректная дата в производственном календаре");
        const name = names.get(node.getAttribute("h")) || (node.hasAttribute("f") ? "Перенесённый выходной" : "Нерабочий день");
        days.push({ date: `${year}-${day.replace(".", "-")}`, name });
    }
    return days;
}
