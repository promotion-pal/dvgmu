import { useId, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { ConnectError } from "@connectrpc/connect";
import { fetchRooms, fetchSites } from "@/widgets/facilities/facilities.api";
import { SearchableFilterSelect } from "@/shared/components/filter";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import type { HallBookingSchema } from "./schedule_hall.schema";
import { buildRoomOptions, buildHallOptions } from "./schedule_hall.utils";
import { hallApi } from "./schedule_hall.api";

const select = "mt-1 block min-h-11 w-full min-w-0 rounded-md border border-input bg-background p-2 text-base aria-invalid:border-destructive dark:bg-muted";
export function RoomPicker({ options, modal }: { options: ReturnType<typeof buildHallOptions>; modal?: boolean }) {
    const { control, setValue, formState } = useFormContext<HallBookingSchema>();
    const errorId = useId();
    const pickerId = useId();
    const id = useWatch({ control, name: "hallId" });
    const [building, site] = useState("");
    const [capacity, seats] = useState("");
    const [equipment, item] = useState("");
    const rooms = options.filter(o => !o.hall.unavailable);
    const filtered = rooms.filter(({ hall, buildingLabel }) => (!building || buildingLabel === building)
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
                    <option value="">Все</option>{[...new Set(rooms.map(o => o.buildingLabel).filter(Boolean))].map(s => <option key={s}>{s}</option>)}
                </select></label>
                <label>Минимум мест<Input className="mt-1 bg-background" type="number" min={1} value={capacity} onChange={e => { seats(e.target.value); choose(""); }} /></label>
                <label>Оснащение<select className={select} value={equipment} onChange={e => { item(e.target.value); choose(""); }}>
                    <option value="">Любое</option>{[...new Set(rooms.flatMap(o => o.hall.equipment ?? []))].map(s => <option key={s}>{s}</option>)}
                </select></label>
            </div>
        </details>
        <div className="grid min-w-0 grid-cols-1 gap-1">
            <label htmlFor={pickerId} className="font-medium">Помещение</label>
            <SearchableFilterSelect id={pickerId} label="Помещение" wrap modal={modal} options={filtered}
                allLabel={filtered.length ? "Выберите помещение" : "Нет подходящих помещений"}
                values={id ? [id] : []} onChange={([next = ""]) => { if (next !== id) choose(next); }}
                fieldErrorId={formState.errors.hallId ? errorId : undefined} />
        </div>
        {formState.errors.hallId && <p id={errorId} role="alert" className="text-destructive">{formState.errors.hallId.message}</p>}
    </div>;
}

function LinkField({ name, label, placeholder, options, disabled }: {
    name: string; label: string; placeholder: string; options: { value: string; label: string }[]; disabled: boolean;
}) {
    const id = useId();
    const [values, setValues] = useState<string[]>([]);
    return <div className="grid min-w-0 grid-cols-1 content-start gap-1">
        <label htmlFor={id} className="font-medium">{label}</label>
        <SearchableFilterSelect id={id} name={name} label={label} emptyLabel={placeholder} wrap required disabled={disabled}
            options={options} values={values} onChange={setValues} />
    </div>;
}

export function LinkRoom({ reload }: { reload: () => Promise<void> }) {
    const [halls, setHalls] = useState<ReturnType<typeof buildHallOptions>>([]);
    const [rooms, setRooms] = useState<{id: string; label: string}[]>();
    const [busy, setBusy] = useState(false);
    const [message, show] = useState("");
    const linked = halls.filter(option => option.hall.roomId);
    async function load() {
        setBusy(true);
        show("");
        setRooms(undefined);
        setHalls([]);
        try {
            const signal = AbortSignal.timeout(20000);
            const [data, sites, links] = await Promise.all([fetchRooms({ archived: false }, signal), fetchSites(signal), hallApi.fetchLinks()]);
            signal.throwIfAborted();
            setHalls(buildHallOptions(links));
            setRooms(buildRoomOptions(data.rooms, sites, links));
        } catch { show("Не удалось загрузить доступные помещения."); }
        finally { setBusy(false); }
    }
    return <details className="mb-4 rounded-2xl border border-divider px-4 text-sm wrap-anywhere open:pb-4">
        <summary className="portal-action-row -mx-4 cursor-pointer rounded-xl px-4 py-3 text-base font-semibold text-brand">Связать календарь с реестром помещений</summary>
        <p className="mb-3 max-w-prose text-muted-foreground">Выберите существующий зал для сохранения его броней. Новый календарь создавайте только для помещения без календаря. После привязки помещение будет доступно в том числе гостям. Проверяйте соответствие перед сохранением.</p>
        <Button type="button" disabled={busy} onClick={load} variant="outline">{busy && !rooms ? "Загрузка…" : "Загрузить помещения"}</Button>
        {!!linked.length && <section className="mt-4 rounded-xl bg-muted p-3">
            <h3 className="font-medium">Связанные помещения · {linked.length}</h3>
            <ul className="mt-1 grid gap-1 text-muted-foreground">{linked.map(({ hall, title }) =>
                <li key={hall.id}>{title} {hall.classRoom && "· Класс " + hall.classRoom}
                    {hall.unavailable && <span className="text-warning"> · Недоступно для бронирования</span>}</li>)}</ul>
        </section>}
        {rooms?.length === 0 && <p>Нет свободных привязок. Проверьте разрешение на бронирование в реестре.</p>}
        {!!rooms?.length && <form className="mt-4 grid grid-cols-1 gap-4" onSubmit={async e => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const hall = halls.find(item => item.value === data.get("hall"));
            const room = rooms.find(item => item.id === data.get("room"));
            if (!room || (!hall && data.get("hall") !== "0")) return;
            if (!window.confirm(`Связать ${hall ? "календарь «" + hall.title + "»" : "новый календарь"} с помещением «${room.label}»? Изменить привязку через интерфейс после сохранения нельзя.`)) return;
            setBusy(true);
            try {
                await hallApi.linkRoom(BigInt(hall?.value ?? "0"), room.id, String(data.get("class")).trim());
                setRooms(undefined);
                setHalls([]);
                await reload();
                show("Помещение связано с календарём.");
            } catch (error) { show(ConnectError.from(error).rawMessage); }
            finally { setBusy(false); }
        }}>
            <div className="portal-pair">
                <LinkField name="hall" label="Календарь" placeholder="Выберите календарь" disabled={busy}
                    options={[...halls.filter(o => !o.hall.roomId).map(({ value, title }) => ({ value, label: title })),
                        { value: "0", label: "Создать новый календарь" }]} />
                <LinkField name="room" label="Помещение реестра" placeholder="Выберите помещение" disabled={busy}
                    options={rooms.map(({ id, label }) => ({ value: id, label }))} />
            </div>
            <label className="grid min-w-0 grid-cols-1 gap-1 font-medium">Для компьютерного класса укажите точное название из расписания занятий<Input name="class" /></label>
            <Button className="justify-self-start" disabled={busy}>Связать помещение</Button>
        </form>}
        <p role="status" className="mt-3 empty:hidden">{message}</p>
    </details>;
}
