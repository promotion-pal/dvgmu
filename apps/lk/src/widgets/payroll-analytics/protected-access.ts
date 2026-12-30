import type { PayrollGrant, ProtectedGroup, ProtectedRight } from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";

export function summaryGrantKey(grants: Pick<PayrollGrant, "permission" | "unitId">[]) {
  return JSON.stringify(grants.map(({ permission, unitId }) => [permission, unitId]));
}

export type Right = Pick<ProtectedRight, "permission" | "unitId">;
export type Assignment = Pick<ProtectedGroup, "id" | "name" | "members" | "expiresAt" | "individual"> & { rights: Right[] };

export const scopeNames: Record<string, string> = {
  analytics: "Аналитика",
  monitor: "Мониторинг обмена",
  audit: "Аудит",
  payslip_import: "Загрузка расчётных листков",
  payslip_question: "Обращения по листкам",
};

export const permissionNames: Record<string, string> = {
  university_summary: "Сводка университета",
  unit_summary: "Сводка подразделения",
  unit_detail: "Персональная детализация",
  monitor: "Просмотр обмена",
  audit: "Просмотр аудита",
  payslip_import: "Публикация листков из Excel",
  payslip_question: "Обработка обращений",
};

export const sameRight = (a: Right, b: Right) => a.permission === b.permission && a.unitId === b.unitId;

export function activeAssignment(group: Assignment, now: number) {
  return !group.expiresAt || Date.parse(group.expiresAt) > now;
}

function expandsRights(a: Assignment, b: Assignment) {
  return b.rights.some((right) => !a.rights.some((other) => sameRight(right, other))) ||
    Boolean(a.expiresAt && (!b.expiresAt || Date.parse(b.expiresAt) > Date.parse(a.expiresAt)));
}

export function benefits(actor: string, before: Assignment | undefined, after: Assignment) {
  return after.members.includes(actor) && (!before?.members.includes(actor) || expandsRights(before, after));
}

export function changeKind(before: Assignment | undefined, after: Assignment) {
  if (!before) return "extend";
  const adds = (a: Assignment, b: Assignment) =>
    b.members.some((id) => !a.members.includes(id)) || expandsRights(a, b);
  if (adds(before, after)) return adds(after, before) ? "mixed" : "extend";
  if (adds(after, before)) return "reduce";
  return before.name === after.name ? "same" : "rename";
}

export function personalRights(groups: Assignment[], profile: string, now: number) {
  const list: { right: Right; sources: Assignment[] }[] = [];
  for (const group of groups) {
    if (!activeAssignment(group, now) || !group.members.includes(profile)) continue;
    for (const right of group.rights) {
      const match = list.find((item) => sameRight(item.right, right));
      if (match) match.sources.push(group);
      else list.push({ right, sources: [group] });
    }
  }
  return list.map(({ right, sources }) => ({
    right, sources,
    needsSummary: right.permission === "unit_detail" &&
      !list.some(({ right: other }) => other.permission === "unit_summary" && other.unitId === right.unitId),
  }));
}
