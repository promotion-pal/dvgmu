import { documents, employee } from "../payslips/demo-data.ts";
import { isPaidInFull } from "../payslips/model.ts";
import type { Sample } from "../../widgets/payroll-analytics/index";

// Copy only the fields displayed in analytics. No payments, tax details, questions or PDF source.
export const sample: Sample = (month, scenario) =>
  documents(month, scenario === "zero" || scenario === "waiting" ? "regular" : scenario).map((d) => {
    const identity = {
      month,
      id: d.id,
      person: "anna",
      name: employee,
      unit: d.id.startsWith("Б-") ? "it" : "nursing",
      job: d.job,
    };
    if (d.revoked === true) return { ...identity, revoked: true, ver: 1 };
    return {
      ...identity,
      ver: d.ver,
      updated: !!d.updated,
      add: d.add,
      take: d.take,
      due: d.due,
      paidInFull: isPaidInFull(d),
      items: d.rows.add.map(({ label, amount, part, note, change }) => ({
        label,
        amount,
        part,
        note,
        change,
      })),
    };
  });
