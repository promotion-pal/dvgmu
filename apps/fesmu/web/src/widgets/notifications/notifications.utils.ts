import { ROUTE } from "@/shared/config/path";

export function schedulePath(targetId: string, day: string) {
  if (day) {
    const params = new URLSearchParams({ from: day, to: day, day });
    const hash = targetId === "day" ? "" : "#" + new URLSearchParams({ event: targetId });
    return ROUTE.SCHEDULA + "?" + params + hash;
  }
  if (targetId === "requests" || targetId === "department-requests") {
    return ROUTE.SCHEDULA + "?tab=" + targetId;
  }
  const department = /^transfers:([1-9]\d*)$/.exec(targetId)?.[1];
  return department ? ROUTE.SCHEDULA_PLANNER + "?stage=department&tab=transfers&department=" + department : ROUTE.SCHEDULA;
}
