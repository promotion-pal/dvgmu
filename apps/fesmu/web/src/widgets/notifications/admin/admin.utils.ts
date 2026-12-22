import type { Audience, Facet, Person } from "@fesmu/contract/notification/service/center.service_pb";
import { departmentOptionLabel } from "@/shared/config/departments";

export function dateLabel(seconds: bigint) {
  return seconds ? new Date(Number(seconds) * 1000).toLocaleString("ru-RU", { dateStyle: "medium", timeStyle: "short" }) : "—";
}

export function seconds(value: string) {
  return value ? BigInt(Date.parse(value) / 1000) : 0n;
}

export const departmentName = (id: number) => departmentOptionLabel(id) || `Подразделение №${id}`;
export const personName = (person: Person) => [person.name || person.uuid, person.detail].filter(Boolean).join(" · ");
export const facetKey = (item: Facet) => [item.facultyCode, item.course, item.group].join(":");
export const facultyName = (item: Facet) => item.facultyName || `Факультет №${item.facultyCode}`;
export const facetName = (item: Facet) => [
  facultyName(item),
  item.course && `${item.course} курс`,
  item.group && `группа ${item.group}`,
].filter(Boolean).join(" · ");

export function studentChoices(facets: Facet[]) {
  const options = new Map<string, Facet>();
  for (const facet of facets) {
    if (!facet.facultyCode) continue;
    const faculty = { ...facet, course: 0, group: "" };
    options.set(facetKey(faculty), faculty);
    if (!facet.course) continue;
    const course = { ...facet, group: "" };
    options.set(facetKey(course), course);
    if (facet.group) options.set(facetKey(facet), facet);
  }
  return [...options.values()].sort((a, b) => facetName(a).localeCompare(facetName(b), "ru", { numeric: true }));
}

export function hasAudience(audience: Audience) {
  return !!(audience.everyone || audience.userUuids.length || audience.students.length || audience.departmentIds.length);
}
