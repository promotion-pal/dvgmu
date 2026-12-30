import { useId, useState, type ReactElement } from "react";
import { MapPinIcon, SearchIcon, XIcon } from "lucide-react";
import type { CallOptions } from "@connectrpc/connect";
import {
  ServiceRoomMode,
  type GetServiceRoomsResponse,
  type ServiceRoom,
} from "@fesmu/contract/tasks/service/service_settings_service_pb";
import { handleOptionKeys } from "@/shared/components/filter/option-keys";
import { CommonError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { listTaskServiceRooms } from "./api";
import { useTaskRequest } from "./use-task-request";

const loadRooms = (_: string, { signal }: CallOptions) => listTaskServiceRooms(signal);
type RoomChoice = Pick<ServiceRoom, "id" | "name"> & { location?: string };
type PickerProps = {
  bookableOnly?: boolean;
  roomTypeCodes?: string[];
  policy?: GetServiceRoomsResponse;
  onPick: (room: ServiceRoom) => void;
};

export function RoomPicker({ children, ...props }: PickerProps & { children: ReactElement }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      {open && <RoomSearch {...props} />}
    </Dialog>
  );
}

function RoomSearch({ roomTypeCodes, bookableOnly, policy, onPick }: PickerProps) {
  const [search, setSearch] = useState("");
  const { state, retry } = useTaskRequest(loadRooms, "");
  const terms = search.toLocaleLowerCase("ru").split(/\s+/).filter(Boolean);
  const allowed = policy?.mode === ServiceRoomMode.SELECTED ? new Set(policy.rooms.map((r) => r.id)) : undefined;
  const rooms =
    state.status === "ready"
      ? state.data.filter((room) => {
          if (roomTypeCodes?.length && !roomTypeCodes.includes(room.typeCode)) return false;
          if (bookableOnly && !room.bookable) return false;
          if (allowed && !allowed.has(room.id)) return false;
          const text = [room.name, room.location, room.id].join(" ").toLocaleLowerCase("ru");
          return terms.every((term) => text.includes(term));
        })
      : [];
  return (
    <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Выберите помещение</DialogTitle>
      </DialogHeader>
      {state.status === "loading" && <p role="status">Загружаем помещения…</p>}
      {(state.status === "error" || state.status === "missing") && (
        <CommonError title="Не удалось загрузить помещения" onRetry={retry} />
      )}
      {state.status === "ready" && (
        <div className="grid min-w-0 gap-3" onKeyDown={handleOptionKeys}>
          <label>
            <Input
              type="search"
              autoFocus
              aria-label="Поиск помещения"
              placeholder="Номер, название или корпус"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          {!rooms.length ? (
            <p role="status" className="text-sm text-muted-foreground">
              {terms.length
                ? "Помещения не найдены. Проверьте номер или название корпуса."
                : bookableOnly
                  ? "Нет помещений с разрешённым бронированием, подходящих под условия услуги."
                  : "Нет доступных помещений для выбора."}
            </p>
          ) : (
            <ul className="max-h-[min(45dvh,22rem)] divide-y overflow-y-auto rounded-xl border p-1">
              {rooms.map((room) => (
                <li key={room.id}>
                  <DialogClose asChild>
                    <button
                      type="button"
                      data-option
                      className="portal-action-row grid min-h-11 w-full cursor-pointer gap-0.5 rounded-lg px-3 py-2 text-left wrap-anywhere hover:bg-muted focus-visible:bg-muted"
                      onClick={() => onPick(room)}
                    >
                      <span className="font-medium">{room.name}</span>
                      {room.location && <span className="text-sm text-muted-foreground">{room.location}</span>}
                    </button>
                  </DialogClose>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </DialogContent>
  );
}

export function TaskRoomField({
  name,
  label,
  required,
  roomTypeCodes,
  bookableOnly,
  initial,
  policy,
  error,
  onChange,
}: {
  name: string;
  label: string;
  required: boolean;
  initial?: RoomChoice;
  bookableOnly?: boolean;
  roomTypeCodes?: string[];
  policy?: GetServiceRoomsResponse;
  error?: string;
  onChange?: (name?: string, id?: string) => void;
}) {
  const [room, setRoom] = useState(initial);
  const id = useId();
  const update = (room?: RoomChoice) => {
    setRoom(room);
    onChange?.(room?.name, room?.id);
  };
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="font-medium wrap-anywhere">
        {label}
        {required && " *"}
      </label>
      <div className="flex min-w-0 items-center gap-1">
        <RoomPicker roomTypeCodes={roomTypeCodes} bookableOnly={bookableOnly} policy={policy} onPick={update}>
          <button
            id={id}
            type="button"
            name={name}
            aria-invalid={!!error}
            aria-describedby={error ? id + "-error" : undefined}
            className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive"
          >
            <MapPinIcon className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 wrap-anywhere">
              {room?.name || "Выбрать помещение"}
              {room?.location && <span className="block text-sm text-muted-foreground">{room.location}</span>}
            </span>
            <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </RoomPicker>
        {room && !required && (
          <Button
            aria-label="Очистить помещение"
            variant="ghost"
            type="button"
            size="icon"
            onClick={() => update()}
          >
            <XIcon />
          </Button>
        )}
      </div>
      <input type="hidden" name={name} value={room?.id ?? ""} />
      {error && (
        <p role="alert" id={id + "-error"} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
