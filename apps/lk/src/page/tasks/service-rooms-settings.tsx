import type { CallOptions } from "@connectrpc/connect";
import { ServiceRoomMode, type GetServiceRoomsResponse, type ServiceRoom } from "@fesmu/contract/tasks/service/service_settings_service_pb";
import { useState } from "react";
import { toast } from "sonner";
import { listTaskServiceRooms, taskCallOptions, taskServiceSettings } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { dictionaryCard, selectClass } from "./dictionary-shared";
import { useTaskAction } from "./use-task-action";
import { useTaskRequest } from "./use-task-request";

const loadSavedRooms = (id: string, options: CallOptions) => taskServiceSettings.getServiceRooms({ serviceId: BigInt(id) }, options);
const loadCatalog = (_: string, { signal }: CallOptions) => listTaskServiceRooms(signal);
const maxRooms = 100;

export function ServiceRoomsSettings({ serviceId, inline }: { serviceId: bigint; inline: boolean }) {
  const { state, retry } = useTaskRequest(loadSavedRooms, String(serviceId));
  return (
    <section className={`${dictionaryCard} space-y-3`} aria-labelledby="service-rooms-heading">
      <h2 id="service-rooms-heading" className="text-xl font-semibold">Доступные помещения</h2>
      {state.status === "loading" && <p role="status">Загружаем настройки…</p>}
      {state.status === "ready" && <RoomsEditor inline={inline} serviceId={serviceId} initial={state.data} />}
      {(state.status === "error" || state.status === "missing") && (
        <CommonError title="Не удалось загрузить доступные помещения" onRetry={retry} />
      )}
    </section>
  );
}

function RoomsEditor({ serviceId, initial, inline }: { inline: boolean; serviceId: bigint; initial: GetServiceRoomsResponse }) {
  const [saved, setSaved] = useState(initial);
  const [mode, setMode] = useState(initial.mode || ServiceRoomMode.NONE);
  const [selected, setSelected] = useState(initial.rooms);
  const needsSelection = mode === ServiceRoomMode.SELECTED;
  const { error, pending, run } = useTaskAction(() => {});
  const selectedIds = new Set(selected.map(({ id }) => id));
  const dirty = saved.mode !== mode || (needsSelection && (
    saved.rooms.length !== selectedIds.size || saved.rooms.some(({ id }) => !selectedIds.has(id))
  ));

  function save() {
    void run(async () => {
      const result = await taskServiceSettings.updateServiceRooms({
        serviceId, mode, roomIds: needsSelection ? [...selectedIds] : [],
      }, taskCallOptions);
      setSaved(result);
      setSelected(result.rooms);
      toast.success("Настройки помещений сохранены.");
    }, "Не удалось сохранить помещения. Проверьте доступность справочника и попробуйте ещё раз.");
  }

  return (
    <div className="space-y-4">
      <label className="grid gap-1.5 text-sm font-medium">
        Режим помещения
        <select className={selectClass} value={mode} disabled={pending} onChange={(event) => setMode(Number(event.currentTarget.value))}>
          <option value={ServiceRoomMode.NONE}>{inline ? "Как в форме заявки" : "Без помещения"}</option>
          <option value={ServiceRoomMode.ANY}>{inline ? "Обязательно выбрать любое помещение" : "Любое помещение"}</option>
          <option value={ServiceRoomMode.SELECTED}>Только выбранные помещения</option>
        </select>
      </label>
      {inline && <p className="text-sm text-muted-foreground">
        В режиме «Как в форме заявки» обязательность задаётся у поля. Ограничение списка делает выбор обязательным.
      </p>}
      {needsSelection && <RoomPicker serviceId={serviceId} selected={selected} onChange={setSelected} pending={pending} />}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="button" disabled={!dirty || pending || (needsSelection && !selected.length)} onClick={save}>
        {pending ? "Сохраняем…" : "Сохранить помещения"}
      </Button>
    </div>
  );
}

function RoomPicker({ serviceId, selected, onChange, pending }: {
  serviceId: bigint;
  selected: ServiceRoom[];
  onChange: (rooms: ServiceRoom[]) => void;
  pending: boolean;
}) {
  const [search, setSearch] = useState("");
  const catalog = useTaskRequest(loadCatalog, String(serviceId));
  const selectedIds = new Set(selected.map(({ id }) => id));
  const query = search.trim().toLocaleLowerCase("ru");
  const available = catalog.state.status === "ready" ? catalog.state.data.filter(({ id, name, location }) =>
    !selectedIds.has(id) && [name, location, id].join(" ").toLocaleLowerCase("ru").includes(query),
  ) : [];

  return (
    <div className="space-y-4">
      {selected.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-xl border" aria-label="Выбранные помещения">
          {selected.map((room) => (
            <li key={room.id} className="portal-action-row flex min-w-0 flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm wrap-anywhere">
              <span className="min-w-0 wrap-anywhere">{[room.name, room.location].filter(Boolean).join(" · ")}</span>
              <Button type="button" size="sm" variant="ghost" disabled={pending}
                aria-label={`Убрать ${room.name}`} onClick={() => onChange(selected.filter(({ id }) => id !== room.id))}>
                Убрать
              </Button>
            </li>
          ))}
        </ul>
      )}
      {catalog.state.status === "loading" && <p role="status">Загружаем справочник помещений…</p>}
      {catalog.state.status === "ready" && (
        <div className="space-y-2">
          <label className="grid gap-1.5 text-sm font-medium">
            Поиск помещения
            <Input value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
          </label>
          {available.length ? (
            <ul className="max-h-56 divide-y overflow-auto rounded-xl border" aria-label="Справочник помещений">
              {available.map((room) => (
                <li key={room.id} className="portal-action-row flex min-w-0 flex-wrap items-center justify-between gap-3 px-3 py-2 text-sm wrap-anywhere">
                  <span className="min-w-0 wrap-anywhere">{[room.name, room.location].filter(Boolean).join(" · ")}</span>
                  <Button type="button" size="sm" variant="outline" disabled={pending || selectedIds.size >= maxRooms}
                    aria-label={`Добавить ${room.name}`} onClick={() => onChange([...selected, room])}>
                    Добавить
                  </Button>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">Нет помещений для добавления.</p>}
        </div>
      )}
      {(catalog.state.status === "error" || catalog.state.status === "missing") && (
        <CommonError title="Справочник помещений недоступен" onRetry={catalog.retry} />
      )}
      {selectedIds.size >= maxRooms && <p className="text-sm text-muted-foreground">Можно выбрать до {maxRooms} помещений.</p>}
    </div>
  );
}
