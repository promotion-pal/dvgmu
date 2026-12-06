import { DirectionAccessRole } from "@fesmu/contract/tasks/service/direction_access_service_pb";
import { useCallback } from "react";
import { directionAccess, listDirectionUsers, taskCallOptions } from "@/features/tasks/api";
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
];

export function DirectionAccess({ directionId }: { directionId: bigint }) {
  const directoryState = useAccessDirectory();

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {lists.map(({ role, title, description, emptyMessage }) => (
        <section key={role} aria-label={title} className="min-w-0 space-y-3 rounded-lg border p-3">
          <h3 className="font-semibold">{title}</h3>
          <p className="text-muted-foreground">{description}</p>
          <DirectionAccessList
            directionId={directionId}
            role={role}
            emptyMessage={emptyMessage}
            directoryState={directoryState}
          />
        </section>
      ))}
    </div>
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
  );
}
