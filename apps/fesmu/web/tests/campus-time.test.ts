import assert from "node:assert/strict";
import test from "node:test";
import { campusTime } from "../src/widgets/overview/campus-time.ts";

test("campus lights follow 20:00–07:00 in Khabarovsk in winter and summer", () => {
  for (const month of ["01", "07"]) {
    const evening = Date.parse(`2026-${month}-12T10:00:00Z`);
    const morning = Date.parse(`2026-${month}-12T21:00:00Z`);
    assert.equal(campusTime(evening - 1).night, false);
    assert.equal(campusTime(evening - 1).nextChange, evening);
    assert.equal(campusTime(evening).night, true);
    assert.equal(campusTime(morning - 1).night, true);
    assert.equal(campusTime(morning - 1).nextChange, morning);
    assert.equal(campusTime(morning).night, false);
  }
});

test("the welcome date and greeting update at local midnight without turning the lights off", () => {
  const midnight = Date.parse("2026-12-31T14:00:00Z");
  const before = campusTime(midnight - 1);
  const after = campusTime(midnight);
  assert.equal(before.nextChange, midnight);
  assert.equal(before.greeting, "Добрый вечер");
  assert.match(before.date, /31 декабря/);
  assert.equal(after.greeting, "Доброй ночи");
  assert.match(after.date, /1 января/);
  assert.equal(after.night, true);
  assert.equal(after.nextChange, Date.parse("2026-12-31T19:00:00Z"));
});
