import type { Service } from "@fesmu/contract/tasks/entity/service_pb";

type CatalogService = Pick<Service, "name" | "description" | "registrationOnly" | "certificateType">;

export function catalogCard<T extends { label: string }>(service: CatalogService, types: ReadonlyMap<number, T>) {
  const kind = service.certificateType !== undefined && !service.registrationOnly
    ? types.get(service.certificateType)
    : undefined;
  const name = kind?.label ?? service.name;
  const description = kind ? "Бумажная или электронная справка" : service.description;
  const text = [name, description, kind && "Справки"].join(" ").toLocaleLowerCase("ru");
  return { kind, name, description, matches: (query: string) => text.includes(query.toLocaleLowerCase("ru")) };
}
