import assert from "node:assert/strict";
import test from "node:test";
import { catalogCard } from "../src/page/tasks/catalog-card.ts";

test("catalog search includes only the delivery methods shown to the applicant", () => {
  for (const [paper, electronic] of [[true, true], [true, false], [false, true]]) {
    const card = catalogCard({ name: "Об обучении", description: "Для студента", certificateJournal: true, paper, electronic });
    assert.ok(card.matches(card.delivery));
    assert.ok(card.matches("об обучении"));
    assert.ok(card.matches("СТУДЕНТА"));
    assert.ok(card.matches("справк"));
    assert.equal(card.matches("БУМАЖНАЯ"), paper);
    assert.equal(card.matches("электронная"), electronic);
  }
  const ordinary = catalogCard({
    name: "Ремонт", description: "Опишите неисправность", certificateJournal: false, paper: false, electronic: false,
  });
  assert.ok(ordinary.matches("НЕИСПРАВНОСТЬ"));
  assert.ok(!ordinary.matches("электронная"));
});
