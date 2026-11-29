import { timestampFromDate } from "@bufbuild/protobuf/wkt";

function readId(params: URLSearchParams, key: string) {
  const value = params.get(key);
  if (!value || !/^[1-9]\d{0,18}$/.test(value)) return undefined;
  const id = BigInt(value);
  return id <= 9223372036854775807n ? id : undefined;
}

function readDate(params: URLSearchParams, key: string, exclusive = false) {
  const value = params.get(key);
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(value + "T00:00:00");
  if (Number.isNaN(date.getTime())) return undefined;
  if (exclusive) date.setDate(date.getDate() + 1);
  return timestampFromDate(date);
}

export function readTaskFilters(query: string) {
  const params = new URLSearchParams(query);
  return {
    serviceId: readId(params, "serviceId"),
    statusId: readId(params, "statusId"),
    priorityId: readId(params, "priorityId"),
    createdFrom: readDate(params, "createdFrom"),
    createdBefore: readDate(params, "createdTo", true),
  };
}
