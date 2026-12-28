import { create, fromJson, toJson, type JsonValue } from "@bufbuild/protobuf";
import { ValueSchema, type Value } from "@bufbuild/protobuf/wkt";
import { DocumentOptionSchema } from "@fesmu/contract/tasks/service/document_template_service_pb";

export const asJson = (value?: Value) => value && toJson(ValueSchema, value);
export const asValue = (value?: JsonValue) => value == null ? undefined : fromJson(ValueSchema, value);

export const option = (code: string, label: string) => create(DocumentOptionSchema, { code, label });
export const booleanOptions = [option("true", "Да"), option("false", "Нет")];
