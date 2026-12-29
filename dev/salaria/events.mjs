// Build an internal feed exclusively from fictional source documents.
import { documents, employee } from "../../apps/fesmu/web/src/page/payslips/demo-data.ts";
const date = (v) => v?.split(".").reverse().join("-");
const event = (d) => {
  const { id, month, ver, job, department, received, formed, updated, rows, ...rest } = d;
  const second = id.startsWith("Б");
  return {
    Key: id + "-" + ver,
    Person: "person-a",
    Assignment: second ? "second" : "main",
    Unit: second ? "it" : "nursing",
    Approved: true,
    Kind: "publish",
    File: id + "-v" + ver + ".pdf",
    Document: {
      id,
      version: ver,
      period: "2026-" + String(month).padStart(2, "0"),
      job,
      department,
      received: date(received),
      slip: {
        employee,
        ...rest,
        formed: date(formed),
        updated: date(updated),
        earnings: rows.add,
        deductions: rows.take,
        payments: rows.paid,
      },
    },
  };
};
const regular = [9, 10, 11].flatMap((m) => documents(m, "regular").map(event));
const correction = event(documents(11, "updated")[0]);
const orlov = {
  Key: "orlov-1",
  Person: "person-b",
  Assignment: "main",
  Unit: "it",
  Approved: true,
  Kind: "publish",
  File: "В-1026-v1.pdf",
  Document: {
    id: "В-1026",
    version: 1,
    period: "2026-10",
    received: "2026-11-09",
    job: "Инженер",
    department: "Отдел информационно-технического сопровождения",
    slip: {
      employee: "Орлов Илья",
      formed: "2026-11-06",
      salary: 5500000,
      add: 5500000,
      take: 700000,
      paid: 2000000,
      due: 2800000,
      balanceDue: 2800000,
      before: 0,
      after: 0,
      earnings: [
        { id: "salary", label: "Должностной оклад", amount: 5500000, days: 22, hours: 176, paid: "22 дн." },
      ],
      deductions: [{ id: "tax", label: "НДФЛ", amount: 700000 }],
      payments: [{ id: "advance", label: "За первую половину месяца", amount: 2000000 }],
    },
  },
};
const archive = (period) => ({
  ...orlov,
  Key: period,
  File: "",
  Document: {
    ...orlov.Document,
    period,
    id: "В-" + period,
    received: period === "2025-12" ? "2026-01-10" : "2026-02-10",
    slip: {
      employee: "Орлов Илья",
      take: 0,
      paid: 0,
      earnings: [{ id: "salary", label: "Должностной оклад" }],
    },
  },
});
const novemberOrlov = {
  ...orlov,
  Key: "analytics-november-orlov",
  File: "",
  Document: {
    ...orlov.Document,
    id: "В-1126",
    period: "2026-11",
    received: "2026-12-08",
    slip: { ...orlov.Document.slip, formed: "2026-12-07" },
  },
};
const januaryArchive = archive("2026-01");
const archived = [archive("2025-12"), januaryArchive];
function fictionalSlip(employee, formed, salary, bonus = 0) {
  const add = (salary + bonus) * 100;
  const take = Math.round((salary + bonus) * 0.13) * 100;
  const paid = Math.round((salary + bonus) * 0.4) * 100;
  const earnings = [{ id: "salary", label: "Должностной оклад", amount: salary * 100 }];
  if (bonus) earnings.push({ id: "bonus", label: "Стимулирующая выплата", amount: bonus * 100 });
  return {
    employee, formed, salary: salary * 100, add, take, paid,
    due: add - take - paid, before: 0, after: 0, earnings,
    deductions: [{ id: "tax", label: "НДФЛ", amount: take }],
    payments: [{ id: "advance", label: "За первую половину месяца", amount: paid }],
  };
}

// Separate profile IDs keep the roster independent of the portal login fixtures.
const additionalStaff = [
  [101, "nursing", "Киселёва Марина", "Доцент", 68000],
  [102, "nursing", "Павлова Елена", "Ассистент", 48000],
  [103, "nursing", "Морозова Ирина", "Старший преподаватель", 56000],
  [104, "nursing", "Никитин Андрей", "Лаборант", 38000],
  [105, "nursing", "Тихонова Ольга", "Преподаватель", 52000],
  [106, "it", "Фомин Максим", "Системный администратор", 69000],
  [107, "it", "Котова Дарья", "Программист", 65000],
  [108, "it", "Савельев Дмитрий", "Инженер", 54000],
  [109, "it", "Андреева Юлия", "Специалист поддержки", 46000],
  [110, "it", "Егоров Иван", "Оператор ЭВМ", 40000],
  [111, "it", "Зорин Виктор", "Начальник отдела", 82000],
  [112, "it", "Белова Ирина", "Заместитель начальника отдела", 74000],
  [113, "nursing", "Лапина Ольга", "Старший научный сотрудник", 68000],
  [114, "nursing", "Грачёв Денис", "Научный сотрудник", 61000],
].map(([number, unit, name, job, salary]) => ({
  number, unit, name, job, salary,
  owner: "00000000-0000-4000-8000-" + String(number).padStart(12, "0"),
  person: "local-payroll-" + number,
}));
const staffPayroll = additionalStaff.flatMap(({ number, unit, name, job, salary, person }) =>
  [2500, 3600, 4100, 5300, 6200, 4000, 1600, 2200, 4900, 5700, 7200].map((monthlyBonus, index) => {
    const period = "2026-" + String(index + 1).padStart(2, "0");
    const received = "2026-" + String(index + 2).padStart(2, "0") + "-05";
    const id = "Л-" + number + "-" + period;
    const department = unit === "nursing" ? regular[0].Document.department : orlov.Document.department;
    return {
      Key: id + "-1", Person: person, Assignment: "main", Unit: unit, Approved: true, Kind: "publish", File: "",
      Document: {
        id, version: 1, period, received, job, department,
        slip: fictionalSlip(name, received, salary, monthlyBonus + (number % 5) * 350),
      },
    };
  }),
);
const historicalPayroll = [
  // Month, assistant, computer operator, engineer. Amounts are in rubles.
  ["01", 51000, 16400, 43500],
  ["02", 54000, 17500, 44000],
  ["03", 57000, 18000, 48000],
  ["04", 58400, 19200, 50000],
  ["05", 62000, 20350, 52000],
  ["06", 60000, 19000, 48500],
  ["07", 56000, 17800, 47000],
  ["08", 58000, 18200, 49700],
  ["09", null, null, 55000],
].flatMap(([month, ...salaries]) => {
  const period = "2026-" + month;
  const received = "2026-" + String(Number(month) + 1).padStart(2, "0") + "-05";
  const templates = [regular[0], regular.at(-1), month === "01" ? januaryArchive : orlov];
  return salaries.flatMap((salary, index) => {
    if (salary === null) return [];
    const template = templates[index];
    const isCorrection = template === januaryArchive;
    const id = isCorrection ? template.Document.id : template.Document.id[0] + "-" + month + "26";
    return [{
      ...template,
      Key: "historical-" + id,
      File: "",
      Document: {
        ...template.Document,
        id,
        version: isCorrection ? 2 : 1,
        period,
        received,
        slip: fictionalSlip(template.Document.slip.employee, received, salary),
      },
    }];
  });
});

const settledPayroll = [...regular, ...historicalPayroll, ...staffPayroll, orlov]
  .filter(({ Document: { period, slip } }) => period >= "2026-01" && period <= "2026-10" && slip.due > 0)
  .map((source) => {
    const { id, version, period, slip } = source.Document;
    const nextMonth = String(Number(period.slice(5)) + 1).padStart(2, "0");
    const paidOn = `2026-${nextMonth}-10`;
    return {
      ...source,
      Key: `settled-${id}-${version + 1}`,
      File: source.File ? `${id}-v${version + 1}.pdf` : "",
      Document: {
        ...source.Document,
        version: version + 1,
        received: paidOn,
        slip: {
          ...slip,
          updated: paidOn,
          paid: slip.paid + slip.due,
          due: 0,
          balanceDue: slip.balanceDue === undefined ? undefined : 0,
          payments: [...slip.payments, {
            id: "balance",
            label: "Зарплата за месяц",
            amount: slip.due,
            note: `Учебная выплата от 10.${nextMonth}.2026`,
          }],
        },
      },
    };
  });

const decemberAnna = {
  ...correction,
  Document: { id: "А-1226", period: "2026-12" },
};
const status = (e, kind, period, version = 1, expected = "") => ({
  ...e,
  Key: kind + period,
  Kind: kind,
  File: "",
  Document: { period, version, expected },
});
const reject = (Person, Approved = true) => ({
  ...regular[0],
  Key: "test-" + Person,
  Person,
  Approved,
  File: "",
  Document: { ...regular[0].Document, id: "Проверка-" + Person },
});
const revoke = {
  ...correction,
  File: "",
  Kind: "revoke",
  Key: "withdrawal",
  Document: { ...correction.Document, version: 3, received: "2026-12-04", slip: undefined },
};
const replace = {
  ...correction,
  Key: "replacement",
  File: "",
  Document: {
    ...correction.Document,
    version: 4,
    received: "2026-12-05",
    slip: { ...correction.Document.slip, updated: "2026-12-05" },
  },
};
// Only used by the disposable browser test.
const sample = regular[2];
const august = {
  ...sample,
  Key: "reg-august",
  File: "",
  Document: {
    ...sample.Document,
    id: "Тест-08",
    period: "2026-08",
    slip: {
      ...sample.Document.slip,
      earnings: [0, 3, 1, 4, 2, 5].map((i) => sample.Document.slip.earnings[i]),
    },
  },
};
const regression = [
  { ...correction, Key: "reg-old-pdf", File: sample.File },
  {
    ...status(august, "awaiting", "2026-08"),
    Assignment: "extra",
    Document: {
      period: "2026-08",
      version: 1,
      expected: "2026-09-15",
      job: "Доцент",
    },
  },
  { ...august, Key: "reg-month", Document: { ...august.Document, period: "2026-13" } },
  { ...august, Key: "reg-broken", Document: { version: "error" } },
  { ...august, Key: "reg-no-file", File: "missing.pdf" },
  august,
];

const batches = {
  seed: [
    ...regular,
    ...archived,
    ...historicalPayroll,
    ...staffPayroll,
    orlov,
    ...settledPayroll,
    status(novemberOrlov, "awaiting", "2026-11", 1, "2026-12-08"),
    novemberOrlov,
    status(decemberAnna, "pending", "2026-12"),
    reject("unknown"),
    reject("ambiguous"),
    reject("person-a", false),
  ],
  regression,
  correct: [correction],
  revoke: [revoke],
  replace: [replace],
  delay: [status(correction, "delayed", "2026-11")],
  recover: [status(correction, "ok", "2026-11", 2)],
  replay: [{ ...regular[2], Key: "old-replay" }],
  "analytics-receive": [novemberOrlov],
};

// Coverage is defined by the fixture source, independent of delivery and approval.
const expected = [...regular, archived[0], ...historicalPayroll, ...staffPayroll, orlov, novemberOrlov, decemberAnna];
const expectedRows = expected.map(({ Unit, Person, Assignment, Document }) => [
  Unit, Document.period, Person, Assignment, Document.id,
]);
const periodKeys = new Set(expectedRows.map(([unit, period]) => `${unit}/${period}`));
const csv = (rows) =>
  rows.map((row) => row.map((field) => '"' + field.replaceAll('"', '""') + '"').join(",")).join("\n");

switch (process.argv[2]) {
  case "--directory": {
    const appointments = [regular[0], regular.at(-1), orlov,
      ...staffPayroll.filter(({ Document }) => Document.period === "2026-01")];
    const numbers = new Map(additionalStaff.map(({ person, number }) => [person, String(number).padStart(5, "0")]));
    numbers.set("person-a", "00001");
    numbers.set("person-b", "00002");
    console.log(csv(appointments.map(({ Person, Assignment, Unit, Document }) => [
      numbers.get(Person), Person, Assignment, Unit, Document.department, Document.job,
    ])));
    break;
  }
  case "--staff":
    console.log(csv(additionalStaff.map(({ owner, name, person, unit }) => [owner, name, person, unit])));
    break;
  case "--expected-periods":
    console.log(csv([...periodKeys].sort().map((key) => key.split("/"))));
    break;
  case "--expected-documents":
    console.log(csv(expectedRows));
    break;
  case undefined:
    console.log(JSON.stringify(batches));
    break;
  default:
    throw new Error("Unknown output format");
}
