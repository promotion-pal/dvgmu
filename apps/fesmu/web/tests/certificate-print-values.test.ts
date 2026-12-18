import assert from "node:assert/strict";
import test from "node:test";
import { create } from "@bufbuild/protobuf";
import { DocumentDraftSchema } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { asValue } from "../src/shared/components/document/document-values.ts";
import { emptyPrintValue, printDefaults } from "../src/widgets/certificate-journal/certificate-print-values.ts";

test("печать подставляет значения опубликованных полей любого имени и игнорирует примеры", () => {
    const { fields } = create(DocumentDraftSchema, { fields: [
        { name: "newField", type: "text", example: asValue("Тест") },
        { name: "counter", type: "number", defaultValue: asValue(0) },
        { name: "signed", type: "boolean", defaultValue: asValue(false) },
        { name: "items", type: "multi", defaultValue: asValue(["a", "b"]) },
        { name: "issued", type: "date", defaultValue: asValue("2026-12-18") },
    ] });
    const defaults = printDefaults(fields);
    assert.deepEqual(defaults, { newField: null, counter: 0, signed: false, items: ["a", "b"], issued: "2026-12-18" });
    defaults.newField = "Печать";
    assert.equal(printDefaults(fields).newField, null);
});

test("обязательные поля допускают ноль и ответ «нет», но не пустой выбор или пробелы", () => {
    for (const value of [false, 0, ["item"], "value"]) assert.equal(emptyPrintValue(value), false);
    for (const value of [null, "", "  ", []]) assert.equal(emptyPrintValue(value), true);
});
