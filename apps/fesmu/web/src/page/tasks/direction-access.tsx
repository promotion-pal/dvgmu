import { GroupAccess } from "./group-access";
import { DirectionAccessRole } from "@fesmu/contract/tasks/service/direction_access_service_pb";
import { useCallback } from "react";
import { directionAccess, listDirectionUsers, taskCallOptions } from "@/features/tasks/api";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/shared/ui/accordion";
import { UserAccessList } from "./user-access-list";
import { useAccessDirectory } from "./use-access-directory";

const lists = [
  {
    role: DirectionAccessRole.ASSIGNER,
    title: "Диспетчеры",
    description: "Могут назначать исполнителей на заявки этого направления.",
    emptyMessage: "Диспетчеры ещё не добавлены.",
  },
  {
    role: DirectionAccessRole.EXECUTOR,
    title: "Исполнители",
    description: "Доступны для назначения на заявки этого направления.",
    emptyMessage: "Исполнители ещё не добавлены.",
  },
  {
    role: DirectionAccessRole.REGISTRAR,
    title: "Регистраторы",
    description: "Могут регистрировать заявки от имени сотрудников в этом направлении.",
    emptyMessage: "Регистраторы ещё не добавлены.",
  },
  {
    role: DirectionAccessRole.PRIORITY_EDITOR,
    title: "Изменение приоритета",
    description: "Могут менять приоритет заявок направления в доступных очередях.",
    emptyMessage: "Право изменения приоритета пока никому не выдано.",
  },
  {
    role: DirectionAccessRole.DEADLINE_EDITOR,
    title: "Изменение срока",
    description: "Могут назначать и снимать срок заявок направления в доступных очередях.",
    emptyMessage: "Право изменения срока пока никому не выдано.",
  },
];

export function DirectionAccess({ directionId }: { directionId: bigint }) {
  const directoryState = useAccessDirectory();

  return (
    <Accordion type="single" collapsible defaultValue={String(DirectionAccessRole.ASSIGNER)}>
      {lists.map(({ role, title, description, emptyMessage }) => (
        <AccordionItem key={role} value={String(role)} className="min-w-0">
          <AccordionTrigger className="items-center gap-3 px-3 font-semibold hover:bg-muted/50 hover:no-underline aria-expanded:bg-muted">
            {title}
          </AccordionTrigger>
          <AccordionContent className="space-y-3 px-3 pt-3">
            <p className="text-muted-foreground">{description}</p>
            <DirectionAccessList
              directionId={directionId}
              role={role}
              emptyMessage={emptyMessage}
              directoryState={directoryState}
            />
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  );
}

function DirectionAccessList({ directionId, role, emptyMessage, directoryState }: {
  directionId: bigint;
  role: DirectionAccessRole;
  emptyMessage: string;
  directoryState: ReturnType<typeof useAccessDirectory>;
}) {
  const load = useCallback(
    (signal: AbortSignal) => listDirectionUsers(directionId, role, signal),
    [directionId, role],
  );

  return (
    <>
    {(role === DirectionAccessRole.ASSIGNER || role === DirectionAccessRole.EXECUTOR) && <GroupAccess scope={String(directionId)} role={role === DirectionAccessRole.ASSIGNER ? "assigner" : "executor"} />}
    <UserAccessList
      directoryState={directoryState}
      title="Пользователи с доступом"
      emptyMessage={emptyMessage}
      load={load}
      change={(userUuid, action) => {
        const request = { directionId, role, userUuid };
        return action === "grant"
          ? directionAccess.grantDirectionAccess(request, taskCallOptions)
          : directionAccess.revokeDirectionAccess(request, taskCallOptions);
      }}
    />
    </>
  );
}
