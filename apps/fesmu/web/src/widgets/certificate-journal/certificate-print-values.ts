import type { JsonObject, JsonValue } from "@bufbuild/protobuf";
import type { DocumentField } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { asJson } from "../../shared/components/document/document-values.ts";

export type PrintValues = { manual: JsonObject; versionId: bigint };

export function printDefaults(fields: DocumentField[]): JsonObject {
    return Object.fromEntries(fields.map(field => [field.name, asJson(field.defaultValue) ?? null]));
}

export function emptyPrintValue(value: JsonValue) {
    return value == null || (typeof value === "string" && !value.trim()) || (Array.isArray(value) && !value.length);
}
