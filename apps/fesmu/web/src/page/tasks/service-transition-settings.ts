import type { Status } from "@fesmu/contract/tasks/entity/status_pb";
import { taskServiceSettings } from "@/features/tasks/api";

export type Transition = { fromStatusId: bigint; toStatusId: bigint };
export const emptyTransition: Transition = { fromStatusId: 0n, toStatusId: 0n };

export const transitions = [
  {
    kind: "start",
    title: "Взятие в работу",
    terminal: false,
    read: taskServiceSettings.getStartTaskTransition,
    update: taskServiceSettings.updateStartTaskTransition,
  },
  {
    kind: "complete",
    title: "Завершение заявки",
    terminal: true,
    read: taskServiceSettings.getCompleteTaskTransition,
    update: taskServiceSettings.updateCompleteTaskTransition,
  },
] as const;

export type TransitionConfig = typeof transitions[number];
export type TransitionKind = TransitionConfig["kind"];
export type TransitionDraft = { fromStatusId?: bigint; toStatusId: bigint };
export type TransitionDrafts = Partial<Record<TransitionKind, TransitionDraft>>;
export type NewTransitionUpdate = {
  config: TransitionConfig;
  transition: Transition;
};

export function availableStatuses(statuses: Status[], terminal: boolean) {
  return statuses.filter((status) => status.active && Boolean(status.terminal) === terminal);
}

export function canSaveTransition({ fromStatusId, toStatusId }: Transition, fromStatuses: Status[], toStatuses: Status[]) {
  return fromStatusId !== toStatusId &&
    fromStatuses.some(({ id }) => id === fromStatusId) &&
    toStatuses.some(({ id }) => id === toStatusId);
}

export function resolveNewTransitions(drafts: TransitionDrafts, initialStatusId: bigint): Record<TransitionKind, Transition> {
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

export function prepareNewTransitions(values: Record<TransitionKind, Transition>, statuses: Status[], saved: TransitionKind[]) {
  const updates: NewTransitionUpdate[] = [];
  const fromStatuses = availableStatuses(statuses, false);
  for (const config of transitions) {
    const transition = values[config.kind];
    if (transition.toStatusId === 0n || saved.includes(config.kind)) continue;
    if (!canSaveTransition(transition, fromStatuses, availableStatuses(statuses, config.terminal))) {
      return { error: `«${config.title}». Выберите два разных подходящих статуса.` };
    }
    updates.push({ config, transition });
  }
  return { updates };
}
