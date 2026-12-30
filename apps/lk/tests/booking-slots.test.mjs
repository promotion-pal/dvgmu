import assert from "node:assert/strict";
import test from "node:test";
import { bookingPeriods } from "../src/features/tasks/booking-slots.ts";

test("closed and empty days", () => {
  assert.deepEqual(bookingPeriods(480, 0, []), []);
  assert.deepEqual(bookingPeriods(480, 1200, []), [{ start: 480, end: 1200, state: "free" }]);
});

test("clips to working hours and merges adjacent and overlapping bookings", () => {
  const periods = bookingPeriods(480, 1200, [
    { start: 720, end: 810, pending: true },
    { start: 450, end: 540, pending: false },
    { start: 540, end: 600, pending: false },
    { start: 750, end: 780, pending: false },
    { start: 1140, end: 1230, pending: true },
  ]);
  assert.deepEqual(periods.map(p => [p.start, p.end, p.state]), [
    [480, 600, "busy"], [600, 720, "free"], [720, 750, "pending"],
    [750, 780, "busy"], [780, 810, "pending"], [810, 1140, "free"], [1140, 1200, "pending"],
  ]);
});
