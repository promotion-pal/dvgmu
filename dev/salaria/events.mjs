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
const archived = [archive("2025-12"), archive("2026-01")];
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
// Only used by the disposable browser test. Ordinary seed data is unchanged.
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
    orlov,
    status(novemberOrlov, "awaiting", "2026-11", 1, "2026-12-08"),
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
// In July both units confirm an empty list. June is deliberately unconfirmed.
const expected = [...regular, ...archived, orlov, novemberOrlov, decemberAnna];
const expectedRows = expected.map(({ Unit, Person, Assignment, Document }) => [
  Unit, Document.period, Person, Assignment, Document.id,
]);
const periodKeys = new Set([
  ...expectedRows.map(([unit, period]) => `${unit}/${period}`),
  "nursing/2026-07",
  "it/2026-07",
]);
const csv = (rows) =>
  rows.map((row) => row.map((field) => '"' + field.replaceAll('"', '""') + '"').join(",")).join("\n");

switch (process.argv[2]) {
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
