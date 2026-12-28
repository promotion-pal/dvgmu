import type { Status } from "@fesmu/contract/tasks/entity/status_pb";

export type Transition = { fromStatusId: bigint; toStatusId: bigint };

export const transitions = [
  {
    kind: "start",
    title: "Взятие в работу",
    terminal: false,
  },
  {
    kind: "complete",
    title: "Завершение заявки",
    terminal: true,
  },
] as const;

export type TransitionKind = (typeof transitions)[number]["kind"];
export type TransitionDraft = { fromStatusId?: bigint; toStatusId: bigint };
export type TransitionDrafts = Partial<Record<TransitionKind, TransitionDraft>>;

export function availableStatuses(statuses: Status[], terminal: boolean) {
  return statuses.filter((status) => status.active && Boolean(status.terminal) === terminal);
}

export function disputeReturnStatuses(statuses: Status[], processing?: Partial<Record<TransitionKind, Transition>>) {
  const { start, complete } = processing ?? {};
  const sources = availableStatuses(statuses, false);
  if (!complete || !canSaveTransition(complete, sources, availableStatuses(statuses, true))) return [];
  return sources.filter(({ id }) =>
    id === complete.fromStatusId || (id === start?.fromStatusId && start.toStatusId === complete.fromStatusId),
  );
}

export function canSaveTransition(
  { fromStatusId, toStatusId }: Transition,
  fromStatuses: Status[],
  toStatuses: Status[],
) {
  return (
    fromStatusId !== toStatusId &&
    fromStatuses.some(({ id }) => id === fromStatusId) &&
    toStatuses.some(({ id }) => id === toStatusId)
  );
}

export function resolveNewTransitions(
  drafts: TransitionDrafts,
  initialStatusId: bigint,
): Record<TransitionKind, Transition> {
  const startTarget = drafts.start?.toStatusId ?? 0n;
  return {
    start: {
      fromStatusId: drafts.start?.fromStatusId ?? initialStatusId,
      toStatusId: startTarget,
    },
    complete: {
      fromStatusId: drafts.complete?.fromStatusId ?? (startTarget || initialStatusId),
      toStatusId: drafts.complete?.toStatusId ?? 0n,
    },
  };
}

export function transitionProblem(values: Record<TransitionKind, Transition>, statuses: Status[]) {
  const sources = availableStatuses(statuses, false);
  for (const { kind, title, terminal } of transitions) {
    const value = values[kind];
    if (value.toStatusId && !canSaveTransition(value, sources, availableStatuses(statuses, terminal))) {
      return "«" + title + "». Выберите два разных подходящих статуса.";
    }
  }
  return "";
}
