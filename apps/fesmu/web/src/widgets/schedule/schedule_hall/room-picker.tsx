import { useId, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { ConnectError } from "@connectrpc/connect";
import { fetchRooms } from "@/widgets/facilities/facilities.api";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import type { Hall, HallBookingSchema } from "./schedule_hall.schema";
import type { buildHallOptions } from "./schedule_hall.utils";
import { hallApi } from "./schedule_hall.api";

const select = "mt-1 block min-h-11 w-full min-w-0 rounded-md border border-input bg-background p-2 text-base aria-invalid:border-destructive dark:bg-muted";
export function RoomPicker({ options }: { options: ReturnType<typeof buildHallOptions> }) {
    const { control, setValue, formState } = useFormContext<HallBookingSchema>();
    const errorId = useId();
    const id = useWatch({ control, name: "hallId" });
    const [building, site] = useState("");
    const [capacity, seats] = useState("");
    const [equipment, item] = useState("");
    const rooms = options.filter(o => !o.hall.unavailable);
    const filtered = rooms.filter(({ hall }) => (!building || hall.building === building)
        && (!capacity || (hall.capacity ?? 0) >= Number(capacity))
        && (!equipment || hall.equipment?.includes(equipment)));
    function choose(value: string) {
        setValue("hallId", value, { shouldValidate: !!value });
        setValue("equipment", []);
        setValue("timeStart", "");
        setValue("timeEnd", "");
    }
    return <div className="grid min-w-0 grid-cols-1 gap-3 text-sm">
        <details className="rounded-xl bg-muted px-3 open:pb-3"><summary className="portal-action-row -mx-3 cursor-pointer rounded-xl px-3 py-3 font-medium text-brand">Подобрать помещение</summary>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3">
                <label>Корпус<select className={select} value={building} onChange={e => { site(e.target.value); choose(""); }}>
                    <option value="">Все</option>{[...new Set(rooms.map(o => o.hall.building).filter(Boolean))].map(s => <option key={s}>{s}</option>)}
                </select></label>
                <label>Минимум мест<Input className="mt-1 bg-background" type="number" min={1} value={capacity} onChange={e => { seats(e.target.value); choose(""); }} /></label>
                <label>Оснащение<select className={select} value={equipment} onChange={e => { item(e.target.value); choose(""); }}>
                    <option value="">Любое</option>{[...new Set(rooms.flatMap(o => o.hall.equipment ?? []))].map(s => <option key={s}>{s}</option>)}
                </select></label>
            </div>
        </details>
        <label className="font-medium">Помещение<select className={select} aria-invalid={!!formState.errors.hallId} aria-describedby={formState.errors.hallId ? errorId : undefined} value={id} onChange={e => choose(e.target.value)}>
            <option value="">{filtered.length ? "Выберите помещение" : "Нет подходящих помещений"}</option>
            {filtered.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select></label>
        {formState.errors.hallId && <p id={errorId} role="alert" className="text-destructive">{formState.errors.hallId.message}</p>}
    </div>;
}

export function LinkRoom({ reload }: { reload: () => Promise<void> }) {
    const [halls, setHalls] = useState<Hall[]>([]);
    const [rooms, setRooms] = useState<{id: string; label: string}[]>();
    const [busy, setBusy] = useState(false);
    const [message, show] = useState("");
    async function load() {
        setBusy(true);
        show("");
        try {
            const [data, links] = await Promise.all([fetchRooms({ archived: false }, AbortSignal.timeout(20000)), hallApi.fetchLinks()]);
            setHalls(links);
            setRooms(data.rooms.flatMap(({room}) => room?.profile?.bookable && !links.some(h => h.roomId === room.id)
                ? [{id: room.id, label: [room.name, room.location, room.roomNumber].filter(Boolean).join(" · ")}] : []));
        } catch { show("Не удалось загрузить доступные помещения."); }
        finally { setBusy(false); }
    }
    return <details className="mb-4 rounded-xl border px-4 text-sm wrap-anywhere open:pb-4">
        <summary className="portal-action-row -mx-4 cursor-pointer rounded-xl px-4 py-3 text-base font-semibold text-brand">Связать календарь с реестром помещений</summary>
        <p className="my-2">Выберите существующий зал для сохранения его броней. Новый календарь создавайте только для помещения без календаря. После привязки помещение будет доступно в том числе гостям. Проверяйте соответствие перед сохранением.</p>
        <Button type="button" disabled={busy} onClick={load} variant="outline">Загрузить помещения</Button>
        {!!halls.length && <ul className="my-2">{halls.filter(h => h.roomId).map(h =>
            <li key={h.id}>{h.name} · {h.building} {h.classRoom && "· Класс " + h.classRoom} {h.unavailable && "· Недоступно для бронирования"}</li>)}</ul>}
        {rooms?.length === 0 && <p>Нет свободных привязок. Проверьте разрешение на бронирование в реестре.</p>}
        {!!rooms?.length && <form className="mt-3 grid grid-cols-1 gap-3" onSubmit={async e => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            if (!window.confirm("Подтвердить привязку? Изменить её через интерфейс после сохранения нельзя.")) return;
            setBusy(true);
            try {
                await hallApi.linkRoom(BigInt(String(data.get("hall"))), String(data.get("room")), String(data.get("class")).trim());
                setRooms(undefined);
                await reload();
                show("Помещение связано с календарём.");
            } catch (error) { show(ConnectError.from(error).rawMessage); }
            finally { setBusy(false); }
        }}>
            <label>Календарь<select className={select} name="hall" required>
                <option value="">Выберите календарь</option>
                {halls.filter(h => !h.roomId).map(h => <option key={h.id} value={h.id}>{h.name} · {h.building}</option>)}
                <option value="0">Создать новый календарь</option>
            </select></label>
            <label>Помещение реестра<select name="room" required className={select}>
                <option value="">Выберите помещение</option>{rooms.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select></label>
            <label>Для компьютерного класса укажите точное название из расписания занятий<Input name="class" /></label>
            <Button disabled={busy}>Связать помещение</Button>
        </form>}
        <p role="status">{message}</p>
    </details>;
}
