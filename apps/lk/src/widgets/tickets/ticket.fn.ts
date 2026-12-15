import { useCallback, useState } from "react";
import { createTask, listTasks, type TaskItem } from "@/widgets/tickets/ticket.api";
import { useRemoteList } from "@/shared/lib/remote-list.fn";
import { useUserProvider, userHasPermission } from "@/widgets/session";
import { UserPermission } from "@fesmu/contract/mdm/enum/user.enum_pb";

export function useTickets() {
  const user = useUserProvider((state) => state.user);
  const canRead = userHasPermission(user, UserPermission.TASK_READ);
  const canCreate = userHasPermission(user, UserPermission.TASK_CREATE);
  const loadTasks = useCallback(() => listTasks(), [user?.id]);
  const {
    items: tickets,
    loading,
    error,
    setItems,
    setError,
    reload: refetch,
  } = useRemoteList<TaskItem>(loadTasks, canRead && user !== null);
  const [saving, setSaving] = useState(false);

  const createTicket = async (title: string) => {
    if (!canCreate || !user) return null;
    setSaving(true);
    setError(false);
    try {
      const ticket = await createTask(title);
      setItems((current) => [ticket, ...current]);
      return ticket;
    } catch {
      setError(true);
      return null;
    } finally {
      setSaving(false);
    }
  };

  return { tickets, loading, saving, error, refetch, createTicket, canRead, canCreate };
}
