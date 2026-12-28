import assert from "node:assert/strict";
import test from "node:test";
import { catalogCard } from "../src/page/tasks/catalog-card.ts";

test("catalog search uses the same label and description as the applicant card", () => {
  const types = new Map([[42, { label: "Об обучении" }]]);
  const sample = {
    name: "Служебное название", description: "Внутренний текст", certificateType: 42, registrationOnly: false,
  };
  const card = catalogCard(sample, types);
  assert.equal(card.name, "Об обучении");
  for (const term of ["об обучении", "БУМАЖНАЯ", "электронная", "справк"]) {
    assert.ok(card.matches(term), term);
  }
  assert.ok(!card.matches("внутренний"));
  assert.ok(!catalogCard({ ...sample, registrationOnly: true }, types).matches("электронная"));
  const ordinary = { name: "Ремонт", description: "Опишите неисправность", registrationOnly: false };
  assert.ok(catalogCard(ordinary, types).matches("НЕИСПРАВНОСТЬ"));
});
