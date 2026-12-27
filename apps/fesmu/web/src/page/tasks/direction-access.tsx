import { GroupAccess } from "./group-access";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/shared/ui/accordion";
import { useAccessDirectory } from "./use-access-directory";

const lists = [
  {
    role: "registry_reader",
    title: "Просмотр в общем реестре",
    description: "Показывает заявки направления в разделе «Все заявки». Нужен также просмотр соответствующей очереди. Конфиденциальные обращения исключены.",
  },
  {
    role: "registry_export",
    title: "Выгрузка реестра в Excel",
    description: "Разрешает выгружать доступные записи этого направления. Без просмотра реестра и очереди не действует.",
  },
  {
    role: "assigner",
    title: "Диспетчеры",
    description: "Могут назначать исполнителей на заявки этого направления.",
  },
  {
    role: "executor",
    title: "Исполнители",
    description: "Доступны для назначения на заявки этого направления.",
  },
  {
    role: "registrar",
    title: "Регистраторы",
    description: "Могут регистрировать заявки от имени сотрудников в этом направлении.",
  },
  {
    role: "priority_editor",
    title: "Изменение приоритета",
    description: "Могут менять приоритет заявок направления в доступных очередях.",
  },
  {
    role: "deadline_editor",
    title: "Изменение срока",
    description: "Могут назначать и снимать срок заявок направления в доступных очередях.",
  },
];

export function DirectionAccess({ directionId, initialRole = "assigner" }: { directionId: bigint; initialRole?: "assigner" | "executor" }) {
  const directoryState = useAccessDirectory();

  return (
    <Accordion type="single" collapsible defaultValue={initialRole}>
      {lists.map(({ role, title, description }) => (
        <AccordionItem key={role} value={role} className="min-w-0">
          <AccordionTrigger className="items-center gap-3 rounded-xl px-3 text-lg font-semibold wrap-anywhere hover:bg-muted hover:no-underline aria-expanded:bg-muted">
            {title}
          </AccordionTrigger>
          <AccordionContent className="flex min-w-0 flex-col gap-4 px-1 pt-3 [&_p:not(:last-child)]:mb-0">
            <p className="text-muted-foreground">{description}</p>
            <GroupAccess scope={String(directionId)} role={role} directoryState={directoryState} />
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  );
}
