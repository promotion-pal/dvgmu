import { dataset } from "../../apps/fesmu/web/src/widgets/payroll-analytics/demo-data.ts";
import { scenarios, units } from "../../apps/fesmu/web/src/widgets/payroll-analytics/model.ts";
import { sample } from "../../apps/fesmu/web/src/page/payroll-analytics/sample.ts";

const csv = (rows) => rows.map((row) =>
  row.map((field) => '"' + String(field).replaceAll('"', '""') + '"').join(","),
).join("\n");

const months = [];
const documents = [];
for (const scenario of Object.keys(scenarios)) {
  for (let month = 1; month <= 12; month++) {
    const period = "2026-" + String(month).padStart(2, "0");
    const { waiting, docs } = dataset(month, scenario, sample);
    months.push([scenario, period, waiting]);
    for (const doc of docs) documents.push([scenario, period, doc.unit, doc.id, doc.person, JSON.stringify(doc)]);
  }
}

switch (process.argv[2]) {
  case "units": console.log(csv(units.map(({ id, label }) => [id, label]))); break;
  case "months": console.log(csv(months)); break;
  case "documents": console.log(csv(documents)); break;
  default: throw new Error("Expected units, months, or documents");
}
