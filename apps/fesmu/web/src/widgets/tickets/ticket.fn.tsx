import { useCallback, useEffect, useRef, useState } from "react";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { createClient } from "@connectrpc/connect";
import { toast } from "sonner";

import { connectTransport } from "@/shared/config/api";
import { useFetchState } from "@/features/lib/fetch";
import { useCommonModal } from "@/shared/components/modal";

import type { TicketBuild, TicketDormitory } from "@fesmu/contract/tickets/entity/ticket.entity_pb";
import type { TicketStatus } from "@fesmu/contract/tickets/enum/ticket.enum_pb";
import {
  TicketBuildService,
  TicketBuildCreateRequestSchema,
  type TicketBuildFetchRequestSchema,
  TicketDormitoryService,
  TicketDormitoryCreateRequestSchema,
  type TicketDormitoryFetchRequestSchema,
} from "@fesmu/contract/tickets/service/ticket.service_pb";

const dormitoryClient = createClient(TicketDormitoryService, connectTransport);
const buildClient = createClient(TicketBuildService, connectTransport);

const fetchDormitoryTickets = async (query: MessageInitShape<typeof TicketDormitoryFetchRequestSchema>, signal: AbortSignal) =>
  (await dormitoryClient.ticketDormitoryFetch(query, { signal })).tickets;

const fetchBuildTickets = async (query: MessageInitShape<typeof TicketBuildFetchRequestSchema>, signal: AbortSignal) =>
  (await buildClient.ticketBuildFetch(query, { signal })).tickets;

function useTicketList<Q, T>(initialFilter: Q, request: (query: Q, signal: AbortSignal) => Promise<T[]>) {
  const [filter, setFilter] = useState(initialFilter);
  const { list, loading, error, empty, setList, setLoading, setError } = useFetchState<T>();
  const pending = useRef<AbortController | null>(null);

  const fetch = useCallback(async (query: Q = filter) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError(false);
    try {
      const tickets = await request(query, controller.signal);
      if (!controller.signal.aborted) setList(tickets);
    } catch (error) {
      if (!controller.signal.aborted) {
        console.error("Ошибка при получении заявок:", error);
        setError(true);
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [filter, request, setList, setLoading, setError]);

  useEffect(() => {
    void fetch();
    return () => pending.current?.abort();
  }, [fetch]);

  return { list, loading, error, empty, filter, setFilter, fetch, refetch: () => fetch() };
}

const useDormitoryTicket = () => {
  const tickets = useTicketList({}, fetchDormitoryTickets);
  const singleState = useFetchState<TicketDormitory>();
  const modal = useCommonModal({});

  const fetchByID = async (id: bigint) => {
    singleState.setActiveId(id);
    singleState.setLoading(true);
    singleState.setError(false);
    try {
      const res = await dormitoryClient.ticketDormitoryByID({ id });
      singleState.setItem(res.entity);
      return res.entity;
    } catch (error) {
      console.error("Ошибка при получении заявки:", error);
      singleState.setError(true);
      toast.error("Не удалось загрузить заявку");
    } finally {
      singleState.setLoading(false);
    }
  };

  const createTicket = async (
    payload: MessageInitShape<typeof TicketDormitoryCreateRequestSchema>,
  ) => {
    const res = await dormitoryClient.ticketDormitoryCreate(
      create(TicketDormitoryCreateRequestSchema, payload),
    );
    if (!res.success) {
      toast.error(res.message || "Не удалось создать заявку");
      return null;
    }
    toast.success("Заявка создана");
    modal.closeModal();
    await tickets.refetch();
    return res;
  };

  const changeStatus = async (id: bigint, newStatus: TicketStatus) => {
    const res = await dormitoryClient.ticketDormitoryChangeStatus({ id, newStatus });
    if (!res.success) {
      toast.error(res.message || "Не удалось изменить статус");
      return;
    }
    toast.success("Статус обновлён");
    await tickets.refetch();
  };

  return {
    ticketRes: {
      ...tickets,

      item: singleState.item,
      activeId: singleState.activeId,
      loadingSingle: singleState.loading,
      errorSingle: singleState.error,
      fetchByID,

      createTicket,
      changeStatus,
    },
    ticketModal: modal,
  };
};

const useBuildTicket = () => {
  const tickets = useTicketList({}, fetchBuildTickets);
  const singleState = useFetchState<TicketBuild>();
  const modal = useCommonModal({});

  const fetchByID = async (id: bigint) => {
    singleState.setActiveId(id);
    singleState.setLoading(true);
    singleState.setError(false);
    try {
      const res = await buildClient.ticketBuildByID({ id });
      singleState.setItem(res.entity);
      return res.entity;
    } catch (error) {
      console.error("Ошибка при получении заявки:", error);
      singleState.setError(true);
      toast.error("Не удалось загрузить заявку");
    } finally {
      singleState.setLoading(false);
    }
  };

  const createTicket = async (
    payload: MessageInitShape<typeof TicketBuildCreateRequestSchema>,
  ) => {
    const res = await buildClient.ticketBuildCreate(
      create(TicketBuildCreateRequestSchema, payload),
    );
    if (!res.success) {
      toast.error(res.message || "Не удалось создать заявку");
      return null;
    }
    toast.success("Заявка создана");
    modal.closeModal();
    await tickets.refetch();
    return res;
  };

  const changeStatus = async (id: bigint, newStatus: TicketStatus) => {
    const res = await buildClient.ticketBuildChangeStatus({ id, newStatus });
    if (!res.success) {
      toast.error(res.message || "Не удалось изменить статус");
      return;
    }
    toast.success("Статус обновлён");
    await tickets.refetch();
  };

  return {
    ticketRes: {
      ...tickets,

      item: singleState.item,
      activeId: singleState.activeId,
      loadingSingle: singleState.loading,
      errorSingle: singleState.error,
      fetchByID,

      createTicket,
      changeStatus,
    },
    ticketModal: modal,
  };
};

export { useDormitoryTicket, useBuildTicket };
