import { useEffect, useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import type { Term } from "@fesmu/contract/schedula/entity/schedule.entity_pb";
import { Trash2Icon } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ROUTE } from "@/shared/config/path";
import { CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { schedulaClient } from "./schedula.api";
import { addDays, dateLabel, today, workloadSearch } from "./schedula.utils";
import { SchedulaSelect } from "./schedula-select.ui";
import { productionHolidays, type HolidayDate } from "./production-calendar";

type Semester = Pick<Term, "id" | "name" | "dateFrom" | "dateTo">;

const semesterSeasons = ["Осенний", "Зимний"].map(season => ({ value: season, label: season }));

export function SchedulaTerms() {
    const { search } = useLocation();
    const navigate = useNavigate();
    const [catalog, setCatalog] = useState<{ terms: Semester[]; holidays: HolidayDate[] }>();
    const [loadError, setLoadError] = useState("");
    const [retry, setRetry] = useState(0);
    const [creating, setCreating] = useState(false);
    const [season, setSeason] = useState("Осенний");
    const [dateFrom, setDateFrom] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const params = new URLSearchParams(search);
    const lastTerm = catalog?.terms.at(-1);
    const term = catalog?.terms.find(t => t.id === params.get("workload")) ??
        catalog?.terms.find(t => t.dateFrom <= today() && today() <= t.dateTo) ?? lastTerm;
    const [year, month] = dateFrom.split("-").map(Number);
    const academicYear = year - Number(month < 9);
    const semesterName = dateFrom ? `${season} семестр ${academicYear}/${String(academicYear + 1).slice(-2)}` : "";

    useEffect(() => {
        const controller = new AbortController();
        schedulaClient.catalogFetch({}, { signal: controller.signal }).then(({ catalog }) => {
            if (!controller.signal.aborted) setCatalog({ terms: catalog?.terms ?? [], holidays: catalog?.holidays ?? [] });
        }).catch(cause => { if (!controller.signal.aborted) setLoadError(ConnectError.from(cause).rawMessage); });
        return () => controller.abort();
    }, [retry]);

    const select = (id: string) => navigate({ search: workloadSearch(search, id) }, { replace: true });
    const create = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const semester = { id: crypto.randomUUID(), name: semesterName, dateFrom, dateTo: String(data.get("to")) };
        setBusy(true);
        setError("");
        try {
            await schedulaClient.catalogSave({ catalog: { terms: [semester] } });
            setCatalog(prev => prev && { ...prev, terms: [...prev.terms, semester].sort((a, b) => a.dateFrom.localeCompare(b.dateFrom)) });
            select(semester.id);
            setCreating(false);
        } catch (cause) { setError(ConnectError.from(cause).rawMessage); }
        finally { setBusy(false); }
    };

    return <main className="space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">Семестры и праздники</h1>
            <Button variant="outline" size="sm" asChild><Link to={{ pathname: ROUTE.SCHEDULA_PLANNER, search }}>К шахматке</Link></Button>
        </header>
        {loadError ? <CommonServiceError service="schedula" hint={loadError} onRetry={() => { setLoadError(""); setRetry(v => v + 1); }} /> :
            !catalog ? <p role="status">Загружаем семестры…</p> : <>
                <div className="flex flex-wrap items-end gap-3">
                    {term && <SchedulaSelect label="Семестр" value={term.id} disabled={busy}
                        options={catalog.terms.map(t => ({ value: t.id, label: t.name }))} onChange={id => { select(id); setError(""); }} />}
                    <Button variant="outline" disabled={busy} aria-expanded={creating} onClick={() => {
                        if (!creating) { setSeason("Осенний"); setDateFrom(lastTerm ? addDays(lastTerm.dateTo, 1) : ""); }
                        setCreating(!creating);
                        setError("");
                    }}>
                        {creating ? "Закрыть форму" : "Новый семестр"}
                    </Button>
                </div>
                {creating && <form className="space-y-3 rounded-lg border p-4" onSubmit={create}>
                    <h2 className="font-semibold">Новый семестр</h2>
                    <fieldset disabled={busy} className="grid items-end gap-3 sm:grid-cols-2">
                        <div className="sm:col-span-2">
                            <SchedulaSelect label="Название семестра" value={season} options={semesterSeasons}
                                disabled={busy} onChange={setSeason} />
                        </div>
                        <label className="grid gap-1 text-sm">Дата начала<Input type="date" required
                            value={dateFrom} onChange={event => setDateFrom(event.target.value)} /></label>
                        <label className="grid gap-1 text-sm">Дата окончания<Input name="to" type="date" required /></label>
                        {semesterName && <output className="text-sm text-muted-foreground sm:col-span-2">{semesterName}</output>}
                        <Button className="justify-self-start" type="submit">Создать семестр</Button>
                    </fieldset>
                    {error && <p role="alert">{error}</p>}
                </form>}
                {term ? <SemesterHolidays key={term.id} term={term} busy={busy} setBusy={setBusy}
                    holidays={catalog.holidays.filter(h => h.date >= term.dateFrom && h.date <= term.dateTo)}
                    onAdded={days => setCatalog(prev => prev && { ...prev, holidays: [...prev.holidays, ...days] })}
                    onRemoved={date => setCatalog(prev => prev && { ...prev, holidays: prev.holidays.filter(h => h.date !== date) })} /> :
                    <p>Семестров пока нет. Создайте первый семестр, чтобы добавить праздники.</p>}
            </>}
    </main>;
}

function SemesterHolidays({ term, holidays, onAdded, onRemoved, busy, setBusy }: {
    term: Semester; holidays: HolidayDate[]; onAdded: (days: HolidayDate[]) => void; onRemoved: (date: string) => void;
    busy: boolean; setBusy: (value: boolean) => void;
}) {
    const [suggestions, setSuggestions] = useState<{ days: HolidayDate[]; missing: number[] }>();
    const [retry, setRetry] = useState(0);
    const [error, setError] = useState("");
    const [selected, setSelected] = useState<string[]>([]);
    const [manualDate, setManualDate] = useState("");
    const [manualName, setManualName] = useState("");

    useEffect(() => {
        const controller = new AbortController();
        const years: number[] = [];
        for (let year = Number(term.dateFrom.slice(0, 4)); year <= Number(term.dateTo.slice(0, 4)); year++) years.push(year);
        Promise.allSettled(years.map(year => productionHolidays(year, controller.signal))).then(results => {
            if (controller.signal.aborted) return;
            const days = results.flatMap(r => r.status === "fulfilled" ? r.value : []);
            setSuggestions({ days: days.filter(d => d.date >= term.dateFrom && d.date <= term.dateTo),
                missing: years.filter((_, i) => results[i].status === "rejected") });
        });
        return () => controller.abort();
    }, [term.dateFrom, term.dateTo, retry]);

    const saved = new Set(holidays.map(h => h.date));
    const available = suggestions?.days.filter(h => !saved.has(h.date)) ?? [];
    const add = async (days: HolidayDate[]) => {
        setError("");
        if (days.some(h => saved.has(h.date))) { setError("На эту дату уже добавлен праздник."); return false; }
        if (days.some(h => !h.name || h.date < term.dateFrom || h.date > term.dateTo)) {
            setError("Укажите название и дату в пределах семестра."); return false;
        }
        setBusy(true);
        try {
            await schedulaClient.catalogSave({ catalog: { holidays: days } });
            onAdded(days);
            setSelected(prev => prev.filter(date => !days.some(h => h.date === date)));
            return true;
        } catch (cause) { setError(ConnectError.from(cause).rawMessage); return false; }
        finally { setBusy(false); }
    };
    const manual = async (event: FormEvent) => {
        event.preventDefault();
        if (await add([{ date: manualDate, name: manualName.trim() }])) { setManualDate(""); setManualName(""); }
    };
    const remove = async (holiday: HolidayDate) => {
        if (!window.confirm(`Удалить «${holiday.name}» (${dateLabel(holiday.date, true)}) из семестра?`)) return;
        setError("");
        setBusy(true);
        try {
            await schedulaClient.holidayDelete({ termId: term.id, date: holiday.date });
            onRemoved(holiday.date);
        } catch (cause) { setError(ConnectError.from(cause).rawMessage); }
        finally { setBusy(false); }
    };

    return <section className="space-y-4">
        <div><h2 className="text-lg font-semibold">Праздники семестра</h2>
            <p className="text-sm text-muted-foreground">{dateLabel(term.dateFrom, true)} — {dateLabel(term.dateTo, true)}</p></div>
        {holidays.length ? <ul className="divide-y rounded-lg border px-4">{[...holidays].sort((a, b) => a.date.localeCompare(b.date)).map(h =>
            <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" key={h.date}>
                <div className="flex flex-wrap gap-x-3"><time dateTime={h.date}>{dateLabel(h.date, true)}</time><span>{h.name}</span></div>
                <Button variant="destructive" size="icon-sm" disabled={busy} aria-label={`Удалить праздник «${h.name}» ${dateLabel(h.date, true)}`}
                    onClick={() => void remove(h)}><Trash2Icon aria-hidden="true" /></Button>
            </li>)}</ul> :
            <p className="text-sm text-muted-foreground">В этом семестре пока нет добавленных праздников.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="grid items-start gap-4 md:grid-cols-2">
            <section className="space-y-3 rounded-lg border p-4">
                <h3 className="font-semibold">Из производственного календаря РФ</h3>
                {!suggestions ? <p role="status">Загружаем даты…</p> : <>
                    {!!suggestions.missing.length && <div role="status" className="space-y-2 text-sm">
                        <p>Календарь за {suggestions.missing.join(", ")} г. недоступен. Дату можно добавить вручную.</p>
                        <Button size="sm" variant="outline" onClick={() => { setSuggestions(undefined); setRetry(v => v + 1); }}>Повторить загрузку</Button>
                    </div>}
                    {available.length ? <fieldset disabled={busy} className="space-y-2">
                        {available.map(h => <label key={h.date} className="flex items-baseline gap-2 text-sm">
                            <input type="checkbox" checked={selected.includes(h.date)} onChange={e =>
                                setSelected(e.target.checked ? [...selected, h.date] : selected.filter(d => d !== h.date))} />
                            <span>{dateLabel(h.date, true)} · {h.name}</span>
                        </label>)}
                        <Button size="sm" disabled={!selected.length} onClick={() => void add(available.filter(d => selected.includes(d.date)))}>Добавить выбранные</Button>
                    </fieldset> : !suggestions.missing.length && <p className="text-sm">Новых дат для добавления нет.</p>}
                </>}
            </section>
            <form className="space-y-3 rounded-lg border p-4" onSubmit={manual}>
                <h3 className="font-semibold">Добавить праздник вручную</h3>
                <fieldset disabled={busy} className="grid gap-3">
                    <label className="grid gap-1 text-sm">Дата праздника<Input type="date" min={term.dateFrom} max={term.dateTo}
                        required value={manualDate} onChange={e => setManualDate(e.target.value)} /></label>
                    <label className="grid gap-1 text-sm">Название праздника<Input required value={manualName} onChange={e => setManualName(e.target.value)} /></label>
                    <Button type="submit" size="sm" className="justify-self-start">Добавить праздник</Button>
                </fieldset>
            </form>
        </div>
    </section>;
}
