type Slot = { start: number; end: number; pending: boolean };
type Period = { start: number; end: number; state: "free" | "pending" | "busy" };

export function bookingPeriods(open: number, close: number, occupied: Slot[]): Period[] {
  const periods: Period[] = [];
  if (open >= close) return periods;
  // Sweep boundaries so overlapping lessons and reservations never expose a false gap.
  const changes = new Map<number, { busy: number; pending: number }>();
  function mark(time: number, pending: boolean, delta: number) {
    const change = changes.get(time) ?? { busy: 0, pending: 0 };
    change[pending ? "pending" : "busy"] += delta;
    changes.set(time, change);
  }
  for (const slot of occupied) {
    const start = Math.max(open, slot.start);
    const end = Math.min(close, slot.end);
    if (start >= end) continue;
    mark(start, slot.pending, 1);
    mark(end, slot.pending, -1);
  }
  mark(close, false, 0);
  let start = open, busy = 0, pending = 0;
  for (const [end, delta] of [...changes].sort(([a], [b]) => a - b)) {
    const state = busy ? "busy" : pending ? "pending" : "free";
    const last = periods.at(-1);
    if (last?.state === state) last.end = end;
    else if (start < end) periods.push({ start, end, state });
    start = end;
    busy += delta.busy;
    pending += delta.pending;
  }
  return periods;
}
