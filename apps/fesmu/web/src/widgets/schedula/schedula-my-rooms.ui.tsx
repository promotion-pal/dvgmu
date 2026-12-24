import { useMemo, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import type { TeachingRoom } from "@fesmu/contract/schedula/service/schedula.service_pb";
import { CommonFilterSelect, CommonSearchInput } from "@/shared/components/filter";
import { CommonServiceError } from "@/shared/components/state";
import { teachingDepartmentLabel } from "@/shared/config/departments";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Input } from "@/shared/ui/input";
import { roomTitle } from "@/shared/lib/room-labels";
import { filterRooms, roomRows, selectionChanges, siteLabel, type RoomChoice, type RoomEdits } from "./my-rooms.model";
import { schedulaClient } from "./schedula.api";
import { usePlannerQuery } from "./schedula-planner.fn";
import { SchedulaSelect } from "./schedula-select.ui";

const statuses = [
    { value: "all", label: "Все аудитории" },
    { value: "mine", label: "Мои закреплённые" },
    { value: "shared", label: "Межкафедральные" },
    { value: "free", label: "Без закрепления" },
    { value: "unknown", label: "Без вместимости" },
];

type Props = {
    department: number;
    first: boolean;
    departmentPicker?: {
        options: { value: number; label: string }[];
        onChange: (id: number) => void;
    };
    onClose: (saved: boolean) => void;
};

export function SchedulaMyRooms(props: Props) {
    const [version, setVersion] = useState(0);
    const query = usePlannerQuery(schedulaClient.myRoomsFetch, { departmentId: props.department }, version);
    const reload = () => setVersion(v => v + 1);
    if (!query || query.version !== version) return <p role="status">Загружаем аудитории…</p>;
    if (!query.data) return <div className="grid gap-3">
        <CommonServiceError service="schedula" hint={query.error} onRetry={reload} />
        <Button variant="outline" onClick={() => props.onClose(false)}>К шахматке</Button>
    </div>;
    return <RoomSelection {...props} rooms={query.data.rooms} reload={reload} />;
}

function RoomSelection({ department, first, rooms, reload, onClose, departmentPicker }: Props & { rooms: TeachingRoom[]; reload: () => void }) {
    const [edits, setEdits] = useState<RoomEdits>(() => new Map());
    const [query, setQuery] = useState("");
    const [site, setSite] = useState("");
    const [status, setStatus] = useState(() => !first && rooms.some(r => r.departmentIds.includes(department)) ? "mine" : "all");
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<ConnectError>();
    const sites = useMemo(() => [{ value: "", label: "Все корпуса и базы" },
        ...Array.from(new Set(rooms.map(siteLabel))).sort((a, b) => a.localeCompare(b, "ru", { numeric: true }))
            .map(value => ({ value, label: value }))], [rooms]);
    const rows = useMemo(() => roomRows(rooms, department, edits), [rooms, department, edits]);
    const selected = rows.filter(r => r.choice.assigned).length;
    const visible = filterRooms(rows, query, site, status);
    const { changes, invalid } = selectionChanges(rooms, department, edits);
    const stale = failure?.code === Code.Aborted || failure?.code === Code.FailedPrecondition;
    const reset = () => { setStatus("all"); setSite(""); setQuery(""); };
    function change(id: string, choice: RoomChoice) {
        setEdits(current => new Map(current).set(id, choice));
    }
    async function save() {
        setBusy(true);
        setFailure(undefined);
        try {
            await schedulaClient.myRoomsSave({ departmentId: department, changes });
            onClose(true);
        } catch (cause) {
            setFailure(ConnectError.from(cause));
            setBusy(false);
        }
    }

    return <section aria-label="Закрепление аудиторий" className="grid min-w-0 grid-cols-1 gap-4">
        <div className="grid gap-1">
            <h1>{first ? "Выберите аудитории кафедры" : "Мои закреплённые аудитории"}</h1>
            {departmentPicker ? <SchedulaSelect label="Кафедра" value={department} options={departmentPicker.options}
                disabled={busy} onChange={id => {
                    if (id === department) return;
                    if ((changes.length || invalid.size) && !window.confirm("Сменить кафедру и сбросить несохранённые изменения?")) return;
                    departmentPicker.onChange(id);
                }} /> : <strong>{teachingDepartmentLabel(department)}</strong>}
            <p>Отметьте все аудитории, которыми пользуется кафедра. Другие кафедры сохранят свои закрепления. Вместимость общая для всех.</p>
        </div>
        <div className="portal-filters grid min-w-0 items-end gap-3 @4xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
            <CommonSearchInput className="w-full" value={query} onChange={setQuery} placeholder="Номер, название, адрес или кафедра" />
            <CommonFilterSelect compact searchable label="Корпус или база" value={site} options={sites} onChange={value => setSite(value ?? "")} />
            <CommonFilterSelect compact searchable label="Показать" value={status} options={statuses} onChange={value => setStatus(value ?? "all")} />
            <Button variant="ghost" className="text-brand" onClick={reset} disabled={!site && !query && status === "all"}>Сбросить</Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm tabular-nums" aria-live="polite">
            <span>Показано {visible.length} из {rooms.length}</span>
            <strong>Выбрано {selected}</strong>
        </div>
        <ul className="max-h-[52dvh] divide-y overflow-y-auto rounded-xl border" aria-label="Учебные аудитории">
            {visible.map(({ room, choice, labels, site }) => {
                const title = roomTitle(room.name, room.number, site);
                return <li key={room.id} className="portal-action-row relative grid min-w-0 gap-2 p-3 data-[selected=true]:bg-brand/5 @xl:grid-cols-[minmax(0,1fr)_9rem] @xl:items-center"
                    data-selected={choice.assigned} aria-disabled={busy}>
                    <label className="flex min-w-0 items-start gap-3 after:absolute after:inset-0 has-enabled:cursor-pointer">
                        <Checkbox className="z-10 mt-1 size-5" checked={choice.assigned} aria-label={title} disabled={busy}
                            onCheckedChange={value => change(room.id, { ...choice, assigned: value === true })} />
                        <span className="grid min-w-0 gap-1 text-sm">
                            <strong className="text-base">{title}</strong>
                            <span className="text-muted-foreground">
                                {labels.length > 1 && <span className="font-semibold text-brand">Межкафедральная · </span>}
                                {labels.join(" · ") || "За кафедрами не закреплена"}
                            </span>
                        </span>
                    </label>
                    {choice.assigned ? <label className="relative grid gap-1 pl-8 text-xs @xl:pl-0">Вместимость, мест
                        <Input type="number" min={1} max={2147483647} step={1} inputMode="numeric" placeholder="Не указана"
                            aria-label={`Вместимость, мест · ${title}`} value={choice.capacity} disabled={busy} aria-invalid={invalid.has(room.id)}
                            onChange={event => change(room.id, { ...choice, capacity: event.target.value })} />
                    </label> : <span className="pl-8 text-sm text-muted-foreground @xl:pl-0">{room.capacity ? `Мест — ${room.capacity}` : "Вместимость не указана"}</span>}
                </li>;
            })}
            {!visible.length && <li className="grid justify-items-center gap-2 p-6 text-center">
                {rooms.length ? <>По этим условиям аудиторий нет.<Button variant="outline" onClick={reset}>Показать все аудитории</Button></> : "Нет действующих учебных аудиторий."}
            </li>}
        </ul>
        {!!invalid.size && <div role="alert" className="text-sm text-destructive">Укажите целое положительное число мест. Проверьте аудитории {rooms.filter(r => invalid.has(r.id)).map(r => r.number || r.name).join(", ")}.</div>}
        {failure && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
            {failure.rawMessage || "Не удалось сохранить закрепления."}
            <Button variant="outline" onClick={reload}>Сбросить изменения и обновить список</Button>
        </div>}
        <div className="flex flex-wrap items-center justify-end gap-2">
            {!!changes.length && <span className="mr-auto text-sm">Изменено аудиторий — {changes.length}</span>}
            <Button disabled={busy} variant="outline" onClick={() => onClose(false)}>{first ? "Позже" : "Отмена"}</Button>
            <Button disabled={busy || stale || !!invalid.size || (!first && !changes.length)} onClick={save}>
                {busy ? "Сохраняем…" : first ? "Подтвердить выбор" : "Сохранить изменения"}
            </Button>
        </div>
    </section>;
}
