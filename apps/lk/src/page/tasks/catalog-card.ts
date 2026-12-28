import type { Service } from "@fesmu/contract/tasks/entity/service_pb";

type CatalogService = Pick<Service, "name" | "description" | "certificateJournal" | "paper" | "electronic">;

export function catalogCard(service: CatalogService) {
  const { name, description, certificateJournal, paper, electronic } = service;
  const delivery = !certificateJournal ? "" : paper && electronic ? "Бумажная или электронная справка"
    : paper ? "Бумажная справка" : electronic ? "Электронная справка" : "";
  const text = [name, description, delivery, delivery && "Справки"].join(" ").toLocaleLowerCase("ru");
  return { delivery, matches: (query: string) => text.includes(query.toLocaleLowerCase("ru")) };
}
