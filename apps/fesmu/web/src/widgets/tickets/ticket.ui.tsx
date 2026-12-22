import type { FC } from "react";
import { useState } from "react";
import { CheckIcon, PlusIcon, XIcon } from "lucide-react";
import type { Timestamp } from "@bufbuild/protobuf/wkt";

import { CommonFilterSelect } from "@/shared/components/filter";
import { CommonWrapper } from "@/shared/components/wrapper";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { CommonModal } from "@/shared/components/modal";
import { CommonPopover } from "@/shared/components/menu";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { Badge } from "@/shared/ui/badge";
import { formatDate } from "@/features/utils/date";

import { TicketStatus, TicketType } from "@fesmu/contract/tickets/enum/ticket.enum_pb";
import type { TicketBuild, TicketDormitory } from "@fesmu/contract/tickets/entity/ticket.entity_pb";

import { useBuildTicket, useDormitoryTicket } from "./ticket.fn";
import {
  extractLocationBuild,
  extractLocationDormitory,
  extractTicketStatus,
  extractTicketType,
} from "./ticket.utils";

type Option = { value: number; label: string };
const labelOf = (opts: Option[], value: number) =>
  opts.find((o) => o.value === value)?.label ?? "—";

const selectOptions = (options: Option[]) =>
  options.map(({ value, label }) => ({ value: String(value), label }));

const STATUS_STYLE: Record<number, string> = {
  [TicketStatus.PENDING]: "text-warning",
  [TicketStatus.APPROVED]: "text-success",
  [TicketStatus.REJECTED]: "text-destructive",
};

const TicketStatusBadge = ({ status }: { status: TicketStatus }) => (
  <Badge variant="secondary" className={STATUS_STYLE[status]}>
    {labelOf(extractTicketStatus, status)}
  </Badge>
);

// --- one ticket card -------------------------------------------------------

interface TicketCardProps {
  id: bigint;
  room: number;
  locationLabel: string;
  type: TicketType;
  status: TicketStatus;
  comment: string;
  createdAt?: Timestamp;
  onChangeStatus: (id: bigint, next: TicketStatus) => void;
}

const TicketCard: FC<TicketCardProps> = ({
  id,
  room,
  locationLabel,
  type,
  status,
  comment,
  createdAt,
  onChangeStatus,
}) => (
  <div className={cn(
    "flex min-w-0 flex-col gap-2 rounded-2xl border bg-card p-4 wrap-anywhere",
    status === TicketStatus.PENDING && "portal-action-card transition-colors",
  )}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0 flex-[1_1_10rem]">
        <p className="text-sm text-muted-foreground tabular-nums">Заявка № {String(id)}</p>
        <p className="font-semibold">
          {locationLabel} · комн. {room || "—"}
        </p>
        <p className="text-sm text-muted-foreground tabular-nums">
          {labelOf(extractTicketType, type)} · {formatDate("date", createdAt)}
        </p>
      </div>

      {status === TicketStatus.PENDING && (
        <CommonPopover
          items={[
            {
              label: "Одобрить",
              icon: <CheckIcon className="h-3.5 w-3.5" />,
              onClick: () => onChangeStatus(id, TicketStatus.APPROVED),
            },
            {
              label: "Отклонить",
              icon: <XIcon className="h-3.5 w-3.5" />,
              style: "text-destructive hover:text-destructive",
              onClick: () => onChangeStatus(id, TicketStatus.REJECTED),
            },
          ]}
        />
      )}
    </div>

    <TicketStatusBadge status={status} />

    {comment && <p className="text-sm text-muted-foreground">{comment}</p>}
  </div>
);

// --- create form ----------------------------------------------------------

interface TicketCreateFormProps {
  locations: Option[];
  onSubmit: (data: {
    room: number;
    location: number;
    type: TicketType;
    comment: string;
  }) => void | Promise<unknown>;
}

const TicketCreateForm: FC<TicketCreateFormProps> = ({ locations, onSubmit }) => {
  const [room, setRoom] = useState("");
  const [location, setLocation] = useState<number>(locations[0]?.value ?? 0);
  const [type, setType] = useState<TicketType>(extractTicketType[0]?.value ?? TicketType.PLUMBER);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(false);
    try {
      await onSubmit({ room: Number(room) || 0, location, type, comment });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4" aria-busy={busy}>
      <label className="grid gap-1 text-sm font-medium">
        Комната №
        <Input
          inputMode="numeric"
          value={room}
          onChange={(e) => setRoom(e.target.value.replace(/\D/g, ""))}
          placeholder="314"
        />
      </label>
      <CommonFilterSelect
        label="Локация"
        value={String(location)}
        onChange={(value) => setLocation(Number(value))}
        options={selectOptions(locations)}
        className="[&_button]:w-full [&_button]:text-left"
      />
      <CommonFilterSelect
        label="Тип"
        value={String(type)}
        onChange={(value) => setType(Number(value) as TicketType)}
        options={selectOptions(extractTicketType)}
        className="[&_button]:w-full [&_button]:text-left"
      />

      <label className="grid gap-1 text-sm font-medium">
        Комментарий
        <Textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Опишите проблему"
          rows={3}
        />
      </label>

      {error && <p role="alert" className="text-sm text-destructive">
        Не удалось подтвердить создание заявки. Проверьте список заявок перед повторной отправкой.
      </p>}
      <Button onClick={submit} disabled={busy} className="self-start">
        {busy ? "Создание…" : "Создать заявку"}
      </Button>
    </div>
  );
};

// --- boards --------------------------------------------------------------

interface BoardShellProps {
  title: string;
  loading: boolean;
  error: boolean;
  empty: boolean;
  retry: () => void;
  status: number | "all";
  onStatusChange: (v: number | "all") => void;
  canCreate: boolean;
  onCreate: () => void;
  children: React.ReactNode;
  modalOpen: boolean;
  onModalOpenChange: (o: boolean) => void;
  form: React.ReactNode;
}

const BoardShell: FC<BoardShellProps> = ({
  title,
  loading,
  error,
  empty,
  retry,
  status,
  onStatusChange,
  canCreate,
  onCreate,
  children,
  modalOpen,
  onModalOpenChange,
  form,
}) => (
  <CommonWrapper
    title={title}
    heading="h2"
    filter={{
      render: {
        children: (
          <CommonFilterSelect
            label="Статус заявки"
            allLabel="Все статусы"
            value={status === "all" ? undefined : String(status)}
            onChange={(value) => onStatusChange(value === undefined ? "all" : Number(value))}
            options={selectOptions(extractTicketStatus)}
          />
        ),
      },
    }}
    action={
      <Button disabled={!canCreate} onClick={onCreate}>
        <PlusIcon className="size-3.5" />
        Создать заявку
      </Button>
    }
  >
    <CommonControlState
      isLoading={loading}
      isError={error}
      isEmpty={empty}
      filtered={status !== "all"}
      error={<CommonServiceError service="задач" onRetry={retry} />}
    >
      <div className="grid gap-4 @min-[45rem]/page:grid-cols-2 @min-[64rem]/page:grid-cols-3">{children}</div>
    </CommonControlState>

    <CommonModal
      open={modalOpen}
      onOpenChange={onModalOpenChange}
      title="Новая заявка"
      description="Заявка уйдёт в сервис задач и появится в списке."
    >
      {form}
    </CommonModal>
  </CommonWrapper>
);

export const DormitoryTicketBoard = ({ userId }: { userId: bigint }) => {
  const { ticketRes, ticketModal } = useDormitoryTicket();
  const [status, setStatus] = useState<number | "all">("all");

  const applyStatus = (v: number | "all") => {
    setStatus(v);
    ticketRes.setFilter({ status: v === "all" ? undefined : (v as TicketStatus) });
  };

  return (
    <BoardShell
      title="Заявки по общежитиям"
      loading={ticketRes.loading}
      error={ticketRes.error}
      empty={ticketRes.empty}
      retry={ticketRes.refetch}
      status={status}
      onStatusChange={applyStatus}
      canCreate={userId > 0n}
      onCreate={() => ticketModal.openModal("create")}
      modalOpen={ticketModal.open}
      onModalOpenChange={ticketModal.onOpenChange}
      form={
        <TicketCreateForm
          locations={extractLocationDormitory}
          onSubmit={(d) =>
            ticketRes.createTicket({ userId, ...d })
          }
        />
      }
    >
      {ticketRes.list.map((t: TicketDormitory) => (
        <TicketCard
          key={t.id.toString()}
          id={t.id}
          room={t.room}
          locationLabel={labelOf(extractLocationDormitory, t.location)}
          type={t.type}
          status={t.status}
          comment={t.comment}
          createdAt={t.createdAt}
          onChangeStatus={ticketRes.changeStatus}
        />
      ))}
    </BoardShell>
  );
};

export const BuildTicketBoard = ({ userId }: { userId: bigint }) => {
  const { ticketRes, ticketModal } = useBuildTicket();
  const [status, setStatus] = useState<number | "all">("all");

  const applyStatus = (v: number | "all") => {
    setStatus(v);
    ticketRes.setFilter({ status: v === "all" ? undefined : (v as TicketStatus) });
  };

  return (
    <BoardShell
      title="Заявки по учебным корпусам"
      loading={ticketRes.loading}
      error={ticketRes.error}
      empty={ticketRes.empty}
      retry={ticketRes.refetch}
      status={status}
      onStatusChange={applyStatus}
      canCreate={userId > 0n}
      onCreate={() => ticketModal.openModal("create")}
      modalOpen={ticketModal.open}
      onModalOpenChange={ticketModal.onOpenChange}
      form={
        <TicketCreateForm
          locations={extractLocationBuild}
          onSubmit={(d) => ticketRes.createTicket({ userId, ...d })}
        />
      }
    >
      {ticketRes.list.map((t: TicketBuild) => (
        <TicketCard
          key={t.id.toString()}
          id={t.id}
          room={t.room}
          locationLabel={labelOf(extractLocationBuild, t.location)}
          type={t.type}
          status={t.status}
          comment={t.comment}
          createdAt={t.createdAt}
          onChangeStatus={ticketRes.changeStatus}
        />
      ))}
    </BoardShell>
  );
};
