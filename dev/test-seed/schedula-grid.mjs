import assert from "node:assert/strict";

const anatomy = "Анатомия", chemistry = "Химия", biology = "Биология", physics = "Физика, математика";
const org = "Основы российской государственности", care = "Основы общего ухода за больными";
const history = "История России", medicine = "История медицины", sport = "Спортивные игры";
const latin = "Латинский язык", language = "Иностранный язык";
const stream = Array.from({ length: 10 }, (_, i) => i + 1);
export const grid = [];

// Даты лекций из C20, C26, C33, C37 имеют приоритет над днём недели строки.
function lecture(subject, start, dates) {
    for (const day of dates.split(" ")) {
        grid.push({ subject, type: 1, groups: stream, date: "2026-" + day, start, hours: 2 });
    }
}
lecture(chemistry, 510, "09-15 09-29 10-13 10-27 11-10 11-24");
lecture(physics, 510, "09-08 09-22 10-06 10-20 11-03 11-17");
lecture(org, 510, "12-01 12-08 12-15 12-22");
lecture(org, 510, "09-09 09-23 10-14 10-28 11-18 12-02");
lecture(biology, 510, "09-10 09-24 10-07 10-21 11-11 11-25 12-09 12-16 12-23");
lecture(anatomy, 640, "09-02 09-16 09-30 10-08 10-22 11-05 11-19 12-03 12-17");
lecture(medicine, 640, "09-03 09-17 10-15 10-29 11-12 12-24");
lecture(care, 640, "09-11 11-26 12-10");
lecture(history, 640, "09-04 09-18 09-25 10-02 10-09 10-16 10-23 10-30 11-06 11-13 11-20 11-27 12-04 12-11 12-18");

const dates = Array.from({ length: 115 }, (_, i) => new Date(Date.UTC(2026, 8, 1 + i)))
    .filter(day => day.toISOString().slice(0, 10) !== "2026-11-04");
function classes(subject, groups, weekday, start, count, hours, weeks = () => true) {
    const days = dates.filter(day => day.getUTCDay() === weekday).filter(weeks).slice(0, count);
    assert.equal(days.length, count);
    const type = [chemistry, physics].includes(subject) ? 3 : 2;
    for (const day of days) {
        const date = day.toISOString().slice(0, 10);
        for (const group of groups) grid.push({ subject, type, groups: [group], date, start, hours });
    }
}

// ООУ по числителю, остальные десять недель в совмещённых ячейках занимает ОРГ.
function numerator(day) {
    const week = Math.floor((day - Date.UTC(2026, 7, 31)) / 604800000);
    return week < 14 && week % 2 === 0;
}
function shared(groups, day, start) {
    classes(care, groups, day, start, 6, 4, numerator);
    const selected = dates.filter(date => date.getUTCDay() === day && numerator(date)).slice(0, 6);
    classes(org, groups, day, start, 10, 2, date => !selected.includes(date));
}
classes(anatomy, stream.slice(0, 8), 1, 510, 16, 4);
classes(sport, [10], 1, 640, 15, 2);
shared([1, 2], 1, 770);
classes(physics, [3, 4], 1, 770, 16, 3);
classes(chemistry, [5, 6, 7], 1, 770, 14, 3);
classes(latin, [8, 9, 10], 1, 770, 16, 2);
classes(org, [5, 6], 1, 940, 10, 2);
classes(sport, [8], 1, 885, 15, 2);
classes(medicine, [9, 10], 1, 885, 16, 3);

classes(biology, [1, 2, 3, 4], 2, 640, 15, 3);
classes(latin, [5, 7], 2, 640, 16, 2);
classes(sport, [6], 2, 640, 15, 2);
classes(chemistry, [8, 9, 10], 2, 640, 14, 3);
classes(history, [1, 2], 2, 820, 15, 2);
classes(language, [3, 4], 2, 795, 16, 2);
classes(language, [5], 2, 770, 16, 2);
classes(latin, [6], 2, 770, 16, 2);
classes(sport, [7], 2, 770, 15, 2);
shared([9, 10], 2, 820);
classes(org, [3, 4], 2, 910, 10, 2);

classes(sport, [1, 2, 5], 3, 640, 15, 2);
classes(history, [3, 4], 3, 640, 15, 2);
classes(language, [6, 7, 8], 3, 640, 16, 2);
classes(biology, [9, 10], 3, 640, 15, 3);
classes(latin, [1, 2], 3, 770, 16, 2);
classes(sport, [4], 3, 770, 15, 2);
classes(care, [5, 6], 3, 770, 6, 4, numerator);
classes(physics, [7, 8, 9, 10], 3, 820, 16, 3);
classes(medicine, [1, 2], 3, 885, 16, 3);

classes(sport, [1, 2, 9, 10], 4, 510, 15, 2);
classes(latin, [3, 4], 4, 510, 16, 2);
classes(chemistry, [1, 2], 4, 770, 14, 3);
classes(sport, [3, 4], 4, 770, 15, 2);
classes(physics, [5, 6], 4, 770, 16, 3);
shared([7, 8], 4, 770);
classes(anatomy, [9, 10], 4, 770, 16, 4);
classes(org, [1, 2], 4, 930, 10, 2);
classes(medicine, [3, 4], 4, 885, 16, 3);
classes(medicine, [5, 6], 4, 930, 16, 3);

classes(chemistry, [3, 4], 5, 480, 14, 3);
classes(biology, [5, 6, 7, 8], 5, 480, 15, 3);
classes(language, [9, 10], 5, 510, 16, 2);
classes(language, [1, 2], 5, 770, 16, 2);
classes(care, [3, 4], 5, 770, 6, 4, numerator);
classes(sport, [5, 6, 7, 8], 5, 770, 15, 2);
classes(history, [9, 10], 5, 770, 15, 2);
classes(org, [5, 6], 5, 885, 10, 2);

classes(physics, [1, 2], 6, 480, 16, 3);
classes(sport, [3], 6, 510, 15, 2);
classes(history, [7, 8], 6, 510, 15, 2);
classes(org, [9, 10], 6, 510, 10, 2);
classes(org, [3, 4, 7, 8], 6, 640, 10, 2);
classes(history, [5, 6], 6, 640, 15, 2);
classes(sport, [9], 6, 640, 15, 2);
classes(medicine, [7, 8], 6, 770, 16, 3);

// В дни, когда лекция встала на место практики, сдвигаем практики этой группы в пределах дня.
grid.sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start || a.type - b.type);
for (const group of stream) {
    let date, next;
    for (const event of grid.filter(e => e.groups.includes(group))) {
        if (date !== event.date) {
            date = event.date;
            next = 480;
        }
        if (event.type === 1) assert.ok(event.start >= next);
        event.start = Math.max(event.start, next);
        next = event.start + [0, 0, 100, 145, 185][event.hours] + 10;
        assert.ok(next <= 1210);
    }
}
