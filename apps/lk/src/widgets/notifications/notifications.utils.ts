import { ROUTER } from "@/shared/config/path";

export function schedulePath(targetId: string, day: string) {
  if (day) {
    const params = new URLSearchParams({ from: day, to: day, day });
    const hash = targetId === "day" ? "" : "#" + new URLSearchParams({ event: targetId });
    return ROUTER.SCHEDULA + "?" + params + hash;
  }
  if (targetId === "requests" || targetId === "department-requests") {
    return ROUTER.SCHEDULA + "?tab=" + targetId;
  }
  const department = /^transfers:([1-9]\d*)$/.exec(targetId)?.[1];
  return department ? ROUTER.SCHEDULA_PLANNER + "?stage=department&tab=transfers&department=" + department : ROUTER.SCHEDULA;
}
