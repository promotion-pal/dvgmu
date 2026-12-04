import { useEffect, useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import { Trash2Icon } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ROUTE } from "@/shared/config/path";
import { CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { schedulaClient } from "./schedula.api";
import { dateLabel, scheduleDate, today, workloadSearch } from "./schedula.utils";
import { SchedulaSelect } from "./schedula-select.ui";
import { productionHolidays, type HolidayDate } from "./production-calendar";
import { academicYearSemesters, academicYearStart, holidayTerms, semesterOnDate, termsInAcademicYear, type Semester } from "./schedula-terms.utils";

export function SchedulaTerms() {
    const { search } = useLocation();
    const navigate = useNavigate();
    const [catalog, setCatalog] = useState<{ terms: Semester[]; holidays: HolidayDate[] }>();
    const [loadError, setLoadError] = useState("");
    const [retry, setRetry] = useState(0);
    const [yearInput, setYearInput] = useState<string>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const params = new URLSearchParams(search);
    const lastTerm = catalog?.terms.at(-1);
    const day = today();
    const term = catalog?.terms.find(t => t.id === params.get("workload")) ??
        (catalog && semesterOnDate(catalog.terms, day)) ?? lastTerm;
    const terms = term && catalog ? holidayTerms(catalog.terms, term) : [];
    const year = Number(yearInput);
    const defaults = year >= 1900 && year < 9999 && Number.isInteger(year) ? academicYearSemesters(year) : undefined;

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
        if (!defaults || !catalog) return;
        const data = new FormData(event.currentTarget);
        const autumnFrom = scheduleDate(String(data.get("autumnFrom")));
        const autumnTo = scheduleDate(String(data.get("autumnTo")));
        const springFrom = scheduleDate(String(data.get("springFrom")));
        const springTo = scheduleDate(String(data.get("springTo")));
        if (!autumnFrom || !autumnTo || !springFrom || !springTo || autumnFrom < defaults.autumn.dateFrom ||
            autumnTo < autumnFrom || springFrom <= autumnTo || springTo < springFrom || springTo > defaults.spring.dateTo) {
            setError("Укажите непересекающиеся даты осеннего и весеннего семестров в пределах учебного года.");
            return;
        }
        if (termsInAcademicYear(catalog.terms, year).length) {
            setError("В этом учебном году уже есть семестр. Выберите другой учебный год.");
            return;
        }
        const semesters = [
            { id: crypto.randomUUID(), name: defaults.autumn.name, dateFrom: autumnFrom, dateTo: autumnTo },
            { id: crypto.randomUUID(), name: defaults.spring.name, dateFrom: springFrom, dateTo: springTo },
        ];
        setBusy(true);
        setError("");
        try {
            await schedulaClient.catalogSave({ catalog: { terms: semesters } });
            setCatalog(prev => prev && { ...prev, terms: [...prev.terms, ...semesters].sort((a, b) => a.dateFrom.localeCompare(b.dateFrom)) });
            select(semesters[0].id);
            setYearInput(undefined);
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
                    <Button variant="outline" disabled={busy} aria-expanded={yearInput !== undefined} onClick={() => {
                        setYearInput(yearInput === undefined ? String(lastTerm ? academicYearStart(lastTerm.dateTo) + 1 : academicYearStart(day)) : undefined);
                        setError("");
                    }}>
                        {yearInput === undefined ? "Новый учебный год" : "Закрыть форму"}
                    </Button>
                </div>
                {yearInput !== undefined && <form className="space-y-3 rounded-lg border p-4" onSubmit={create}>
                    <h2 className="font-semibold">Новый учебный год</h2>
                    <fieldset disabled={busy} className="grid gap-4">
                        <label className="grid w-fit gap-1 text-sm">Год начала<Input type="number" min={1900} max={9998} required
                            value={yearInput} onChange={event => { setYearInput(event.target.value); setError(""); }} /></label>
                        {defaults && <div key={year} className="grid gap-4 sm:grid-cols-2">
                            {(["autumn", "spring"] as const).map(season => <fieldset key={season} className="space-y-2">
                                <legend className="text-sm font-medium">{defaults[season].name}</legend>
                                <label className="grid gap-1 text-sm">Дата начала<Input name={`${season}From`} type="date" required
                                    defaultValue={defaults[season].dateFrom} /></label>
                                <label className="grid gap-1 text-sm">Дата окончания<Input name={`${season}To`} type="date" required
                                    defaultValue={defaults[season].dateTo} /></label>
                            </fieldset>)}
                        </div>}
                        <Button className="justify-self-start" type="submit" disabled={!defaults}>Создать учебный год</Button>
                    </fieldset>
                    {error && <p role="alert">{error}</p>}
                </form>}
                {terms.length ? <SemesterHolidays key={terms.map(t => t.id).join(",")} terms={terms} busy={busy} setBusy={setBusy}
                    savedHolidays={catalog.holidays}
                    onAdded={days => setCatalog(prev => prev && { ...prev, holidays: [...prev.holidays, ...days] })}
                    onRemoved={date => setCatalog(prev => prev && { ...prev, holidays: prev.holidays.filter(h => h.date !== date) })} /> :
                    <p>Семестров пока нет. Создайте учебный год, чтобы добавить праздники.</p>}
            </>}
    </main>;
}

function SemesterHolidays({ terms, savedHolidays, onAdded, onRemoved, busy, setBusy }: {
    terms: Semester[]; savedHolidays: HolidayDate[]; onAdded: (days: HolidayDate[]) => void; onRemoved: (date: string) => void;
    busy: boolean; setBusy: (value: boolean) => void;
}) {
    const [suggestions, setSuggestions] = useState<{ days: HolidayDate[]; missing: number[] }>();
    const [retry, setRetry] = useState(0);
    const [error, setError] = useState("");
    const [selected, setSelected] = useState<string[]>([]);
    const [manualDate, setManualDate] = useState("");
    const [manualName, setManualName] = useState("");
    const dateFrom = terms[0].dateFrom;
    const dateTo = terms[terms.length - 1].dateTo;
    const wholeYear = terms.length === 2;

    useEffect(() => {
        const controller = new AbortController();
        const years: number[] = [];
        for (let year = Number(dateFrom.slice(0, 4)); year <= Number(dateTo.slice(0, 4)); year++) years.push(year);
        Promise.allSettled(years.map(year => productionHolidays(year, controller.signal))).then(results => {
            if (controller.signal.aborted) return;
            setSuggestions({ days: results.flatMap(r => r.status === "fulfilled" ? r.value : []),
                missing: years.filter((_, i) => results[i].status === "rejected") });
        });
        return () => controller.abort();
    }, [dateFrom, dateTo, retry]);

    const holidays = savedHolidays.filter(h => semesterOnDate(terms, h.date));
    const saved = new Set(holidays.map(h => h.date));
    const available = suggestions?.days.filter(h => !saved.has(h.date) && semesterOnDate(terms, h.date)) ?? [];
    const add = async (days: HolidayDate[]) => {
        setError("");
        if (days.some(h => saved.has(h.date))) { setError("На эту дату уже добавлен праздник."); return false; }
        if (days.some(h => !h.name || !semesterOnDate(terms, h.date))) {
            setError(wholeYear ? "Укажите название и дату в пределах одного из семестров." : "Укажите название и дату в пределах семестра.");
            return false;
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
        const term = semesterOnDate(terms, holiday.date);
        if (!term) return;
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
        <div><h2 className="text-lg font-semibold">{wholeYear ? "Праздники учебного года" : "Праздники семестра"}</h2>
            {terms.map(term => <p key={term.id} className="text-sm text-muted-foreground">
                {wholeYear && <span className="font-medium">{term.name} · </span>}
                {dateLabel(term.dateFrom, true)} — {dateLabel(term.dateTo, true)}
            </p>)}
        </div>
        {holidays.length ? <ul className="divide-y rounded-lg border px-4">{[...holidays].sort((a, b) => a.date.localeCompare(b.date)).map(h =>
            <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" key={h.date}>
                <div className="flex flex-wrap gap-x-3"><time dateTime={h.date}>{dateLabel(h.date, true)}</time><span>{h.name}</span></div>
                <Button variant="destructive" size="icon-sm" disabled={busy} aria-label={`Удалить праздник «${h.name}» ${dateLabel(h.date, true)}`}
                    onClick={() => void remove(h)}><Trash2Icon aria-hidden="true" /></Button>
            </li>)}</ul> :
            <p className="text-sm text-muted-foreground">{wholeYear ? "В этом учебном году" : "В этом семестре"} пока нет добавленных праздников.</p>}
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
                    <label className="grid gap-1 text-sm">Дата праздника<Input type="date" min={dateFrom} max={dateTo}
                        required value={manualDate} onChange={e => setManualDate(e.target.value)} /></label>
                    <label className="grid gap-1 text-sm">Название праздника<Input required value={manualName} onChange={e => setManualName(e.target.value)} /></label>
                    <Button type="submit" size="sm" className="justify-self-start">Добавить праздник</Button>
                </fieldset>
            </form>
        </div>
    </section>;
}
