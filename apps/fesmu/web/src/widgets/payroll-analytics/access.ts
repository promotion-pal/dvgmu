import { units, type Scenario, type RecordVersion } from "./model.ts";
import { active, restrict } from "./aggregate.ts";

export type Settings = { role: "rector" | "head"; assigned: string; details: string; scenario: Scenario };
export const initial: Settings = {
  role: "rector",
  assigned: "nursing",
  details: "none",
  scenario: "regular",
};
export const allowedUnits = (s: Settings) =>
  s.role === "rector" ? units : units.filter((u) => u.id === s.assigned);
export function canDetail(s: Settings, unit?: string) {
  return allowedUnits(s).some((u) => u.id === unit) && (s.details === "all" || s.details === unit);
}
export type View = { month: number; end: number; unit?: string; person?: string; trend?: boolean };
const validMonth = (text: string | null, fallback: number) =>
  text && /^(?:[1-9]|1[0-2])$/.test(text) ? Number(text) : fallback;
export function parseView(params: URLSearchParams): View {
  const month = validMonth(params.get("month"), 11);
  return {
    month,
    end: Math.max(month, validMonth(params.get("end"), month)),
    unit: params.get("unit") || undefined,
    person: params.get("person") || undefined,
    trend: params.get("view") === "trend",
  };
}
export function address(v: View) {
  const p = new URLSearchParams({ month: String(v.month) });
  if (v.end > v.month) p.set("end", String(v.end));
  if (v.unit) p.set("unit", v.unit);
  if (v.person) p.set("person", v.person);
  else if (v.trend) p.set("view", "trend");
  return "?" + p.toString();
}
// Validate history and direct links against the current in-memory settings, before rendering.
export function resolve(s: Settings, v: View, docs: RecordVersion[]) {
  const allowed = allowedUnits(s);
  const selected = allowed.find((u) => u.id === v.unit);
  const unit = selected ?? (s.role === "head" ? allowed[0] : undefined);
  const scoped = s.role === "head" && !unit ? [] : restrict(docs, unit?.id);
  const detail = canDetail(s, unit?.id);
  const person =
    selected && detail && v.person ? scoped.filter(active).find((d) => d.person === v.person) : undefined;
  const problem =
    v.unit && !selected
      ? "Подразделение недоступно для этого профиля."
      : v.person && !person
        ? !detail || !selected
          ? "Детализация по сотрудникам недоступна для этого профиля."
          : "За этот месяц начисления сотрудника недоступны."
        : "";
  return {
    unit,
    detail,
    person,
    problem,
    scoped: person ? scoped.filter((d) => d.person === person.person) : scoped,
  };
}
