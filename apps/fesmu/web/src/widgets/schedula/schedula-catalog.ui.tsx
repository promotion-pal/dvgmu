import { useId, useState, type FormEvent, type ReactNode } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { Catalog } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import type { PeriodType } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { CalendarIcon } from "lucide-react";
import { ru } from "react-day-picker/locale";
import { toast } from "sonner";
import { Button } from "@/shared/ui/button";
import { Calendar } from "@/shared/ui/calendar";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { schedulaClient } from "./schedula.api";
import { SchedulaSelect } from "./schedula-select.ui";
import { periodTypes, readTime, today } from "./schedula.utils";

const kinds = {
    membership: "Назначить студенту подгруппу",
    term: "Семестр", site: "Корпус или клиническая база", room: "Площадка",
    period: "Учебный период группы", holiday: "Праздник", travel: "Норматив перехода", booking: "Бронь",
};

type Kind = keyof typeof kinds;

export function SchedulaCatalog({ catalog, section, onClose, onSaved }: { catalog?: Catalog; section?: Kind; onClose: () => void; onSaved: () => void }) {
    const [kind, setKind] = useState<Kind>(section ?? "term");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const hasEndDate = kind === "term" || kind === "period" || kind === "membership";
    const hasStartDate = hasEndDate || kind === "holiday" || kind === "booking";
    const startDateLabel = hasEndDate ? "Дата начала" : "Дата";
    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const text = (key: string) => String(data.get(key) ?? "").trim();
        const id = text("id");
        const name = text("name");
        const dateFrom = text("from");
        const dateTo = text("to");
        if ((hasStartDate && !dateFrom) || (hasEndDate && !dateTo)) {
            const missing = !dateFrom ? "from" : "to";
            setError(`Заполните поле «${missing === "from" ? startDateLabel : "Дата окончания"}».`);
            event.currentTarget.querySelector<HTMLButtonElement>(`button[data-date-field="${missing}"]`)?.focus();
            return;
        }
        const roomId = text("room");
        const dates = { dateFrom, dateTo };
        const payload = {
            terms: kind === "term" ? [{ id, name, ...dates }] : [],
            sites: kind === "site" ? [{ id, name, address: text("address"), meetingPoint: text("point"), clinical: data.has("clinical") }] : [],
            rooms: kind === "room" ? [{
                id, name, site: { id: text("site") }, capacity: Number(text("capacity")),
                equipment: text("equipment").split(",").map((item) => item.trim()).filter(Boolean),
                opensAt: readTime(text("opens")), closesAt: readTime(text("closes")),
            }] : [],
            periods: kind === "period" ? [{
                id, termId: text("term"), type: Number(text("periodType")) as PeriodType, ...dates,
                audience: { group: text("group"), subgroup: text("subgroup"), course: Number(text("course")) },
            }] : [],
            holidays: kind === "holiday" ? [{ name, date: dateFrom }] : [],
            travelTimes: kind === "travel" ? [{ fromSiteId: text("site"), toSiteId: text("destination"), minutes: Number(text("minutes")) }] : [],
            bookings: kind === "booking" ? [{
                id, roomId, date: dateFrom, title: name, startMinute: readTime(text("opens")),
                durationMinutes: Number(text("minutes")), cancelled: data.has("cancelled"),
            }] : [],
        };
        setBusy(true);
        setError("");
        try {
            if (kind === "membership") {
                await schedulaClient.catalogSave({ subgroupAssignment: {
                    recordBook: text("recordBook"), group: text("group"), subgroup: text("subgroup"), ...dates,
                } });
            } else {
                const result = await schedulaClient.catalogSave({ catalog: payload });
                if (result.facilitiesWarning) toast.warning(result.facilitiesWarning);
            }
            onSaved();
        } catch (cause) {
            setError(ConnectError.from(cause).rawMessage);
        } finally {
            setBusy(false);
        }
    };

    return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
        <DialogContent>
            <DialogHeader><DialogTitle>Справочники</DialogTitle></DialogHeader>
            <form className="grid gap-3" onSubmit={submit}>
                {!section && <SchedulaSelect label="Раздел" value={kind} disabled={busy}
                    options={Object.entries(kinds).map(([value, label]) => ({ value: value as Kind, label }))}
                    onChange={(value) => { setKind(value); setError(""); }} />}
                <fieldset key={kind} disabled={busy} className="grid gap-3">
                    {kind !== "membership" && kind !== "holiday" && kind !== "travel" && <Field label="Код записи"><Input name="id" required maxLength={128} /></Field>}
                    {kind !== "membership" && kind !== "period" && kind !== "travel" && <Field label="Название"><Input name="name" required /></Field>}
                    {kind === "membership" && <>
                        <Field label="Номер зачётной книжки"><Input name="recordBook" inputMode="numeric" pattern="[0-9]{7}" maxLength={7} title="Семь цифр" required /></Field>
                        <Field label="Учебная группа"><Input name="group" maxLength={128} required /></Field>
                        <Field label="Подгруппа"><Input name="subgroup" maxLength={128} required /></Field>
                        <p className="text-sm text-muted-foreground">Обе даты входят в период назначения. Чтобы исправить назначение, укажите ту же дату начала.</p>
                    </>}
                    {hasStartDate && <CatalogDateField label={startDateLabel} name="from" />}
                    {hasEndDate && <CatalogDateField label="Дата окончания" name="to" />}
                    {kind === "site" && <>
                        <Field label="Адрес"><Input name="address" required /></Field>
                        <Field label="Точка сбора"><Input name="point" /></Field>
                        <label className="flex items-center gap-2"><input name="clinical" type="checkbox" />Клиническая база</label>
                    </>}
                    {(kind === "room" || kind === "travel") && <ResourceSelect label={kind === "travel" ? "Откуда" : "Корпус"} name="site" rows={catalog?.sites} />}
                    {kind === "room" && <>
                        <Field label="Вместимость"><Input name="capacity" type="number" min={1} required /></Field>
                        <Field label="Оборудование через запятую"><Input name="equipment" /></Field>
                        <Field label="Открытие"><Input name="opens" type="time" defaultValue="08:00" required /></Field>
                        <Field label="Закрытие"><Input name="closes" type="time" defaultValue="19:00" required /></Field>
                    </>}
                    {kind === "period" && <>
                        <ResourceSelect label="Семестр" name="term" rows={catalog?.terms} />
                        <SchedulaSelect label="Тип периода" name="periodType" required
                            defaultValue={Object.keys(periodTypes)[1]} options={Object.entries(periodTypes).slice(1).map(([value, label]) => ({ value, label }))} />
                        <Field label="Группа"><Input name="group" required /></Field>
                        <Field label="Подгруппа"><Input name="subgroup" /></Field>
                        <Field label="Курс"><Input name="course" type="number" min={1} max={6} required /></Field>
                    </>}
                    {kind === "travel" && <>
                        <ResourceSelect label="Куда" name="destination" rows={catalog?.sites} />
                        <Field label="Норматив, мин"><Input name="minutes" type="number" min={0} max={1440} required /></Field>
                    </>}
                    {kind === "booking" && <>
                        <ResourceSelect label="Площадка" name="room" rows={catalog?.rooms} />
                        <Field label="Начало брони"><Input name="opens" type="time" required /></Field>
                        <Field label="Длительность, мин"><Input name="minutes" type="number" min={1} max={1440} required /></Field>
                        <label className="flex items-center gap-2"><input name="cancelled" type="checkbox" />Бронь отменена</label>
                    </>}
                    {error && <p role="alert" className="text-destructive">{error}</p>}
                    <Button type="submit" className="justify-self-start" disabled={busy}>Сохранить запись</Button>
                </fieldset>
            </form>
        </DialogContent>
    </Dialog>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return <label className="grid gap-1 text-sm font-medium">{label}{children}</label>;
}

function ResourceSelect({ label, name, rows }: { label: string; name: string; rows?: { id: string; name: string }[] }) {
    return <SchedulaSelect label={label} name={name} required placeholder="Выберите запись"
        options={rows?.map((item) => ({ value: item.id, label: item.name })) ?? []} />;
}

const formDate = new Intl.DateTimeFormat("sv-SE");
const displayDate = new Intl.DateTimeFormat("ru-RU");

function CatalogDateField({ label, name }: { label: string; name: string }) {
    const id = useId();
    const [date, setDate] = useState<Date>();
    const [open, setOpen] = useState(false);
    const currentDay = new Date(`${today()}T00:00:00`);

    return <div className="grid gap-1 text-sm font-medium">
        <label htmlFor={id}>{label}</label>
        <input type="hidden" name={name} value={date ? formDate.format(date) : ""} />
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button id={id} type="button" variant="outline" data-date-field={name}
                    className="w-full justify-between font-normal tabular-nums" aria-label={`${label}: ${date ? displayDate.format(date) : "выберите дату"}`}>
                    {date ? displayDate.format(date) : <span className="text-muted-foreground">Выберите дату</span>}
                    <CalendarIcon className="text-muted-foreground" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" collisionPadding={12} className="w-auto rounded-lg p-0" aria-label={label}>
                <Calendar mode="single" required autoFocus locale={ru} today={currentDay} selected={date} defaultMonth={date ?? currentDay}
                    onSelect={(day) => { setDate(day); setOpen(false); }} />
            </PopoverContent>
        </Popover>
    </div>;
}
