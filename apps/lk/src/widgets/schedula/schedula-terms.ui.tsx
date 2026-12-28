import { useCanOpenPlanner, usePlanningDesktop } from "./schedula.fn";
import { useEffect, useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import { Trash2Icon } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router";
import { ROUTE } from "@/widgets/schedula/schedula-route";
import { CommonServiceError } from "@/widgets/schedula/shared/components/state";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { Checkbox } from "@/widgets/schedula/shared/ui/checkbox";
import { Input } from "@/widgets/schedula/shared/ui/input";
import { SchedulaDesktopNotice } from "./schedula-desktop-notice.ui";
import { schedulaClient } from "./schedula.api";
import { dateLabel, today, workloadSearch } from "./schedula.utils";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { SchedulaSelect } from "./schedula-select.ui";
import { productionHolidays, type HolidayDate } from "./production-calendar";
import { academicYearLabel, academicYearTerm, academicYearStart, academicYears, overlappingTerm, planningYears, termOnDate, termsInAcademicYear, type ScheduleTerm } from "./schedula-terms.utils";

export function SchedulaTerms() {
    const planningDesktop = usePlanningDesktop();
    const canOpenPlanner = useCanOpenPlanner();
    const { search } = useLocation();
    const navigate = useNavigate();
    const [catalog, setCatalog] = useState<{ terms: ScheduleTerm[]; holidays: HolidayDate[] }>();
    const [loadError, setLoadError] = useState("");
    const [retry, setRetry] = useState(0);
    const [yearInput, setYearInput] = useState<string>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const params = new URLSearchParams(search);
    const lastTerm = catalog?.terms.at(-1);
    const day = today();
    const years = academicYears(catalog?.terms ?? []);
    const requestedYear = Number(params.get("year"));
    const linkedTerm = catalog?.terms.find(t => t.id === params.get("workload"));
    const activeTerm = catalog && termOnDate(catalog.terms, day);
    const initialTerm = linkedTerm ?? activeTerm;
    const initialYear = initialTerm ? academicYearStart(initialTerm.dateFrom) : academicYearStart(day);
    const selectedYear = [requestedYear, initialYear].find(value => years.includes(value)) ?? years[0];
    const terms = catalog && selectedYear !== undefined ? termsInAcademicYear(catalog.terms, selectedYear) : [];
    const plannerTerm = terms.find(t => t.id === linkedTerm?.id) ?? termOnDate(terms, day) ?? terms[0];
    const plannerParams = new URLSearchParams(params);
    plannerParams.delete("year");
    const plannerSearch = plannerTerm && plannerTerm.id !== linkedTerm?.id ?
        workloadSearch(plannerParams.toString(), plannerTerm.id) : plannerParams.toString();
    const year = Number(yearInput);
    const defaults = year >= 1900 && year < 9999 && Number.isInteger(year) ? academicYearTerm(year) : undefined;

    useEffect(() => {
        if (!planningDesktop) return;
        const controller = new AbortController();
        schedulaClient.catalogFetch({}, { signal: controller.signal }).then(({ catalog }) => {
            if (!controller.signal.aborted) setCatalog({ terms: planningYears(catalog?.terms ?? []), holidays: catalog?.holidays ?? [] });
        }).catch(cause => { if (!controller.signal.aborted) setLoadError(ConnectError.from(cause).rawMessage); });
        return () => controller.abort();
    }, [planningDesktop, retry]);

    const selectYear = (value: number) => {
        params.set("year", String(value));
        navigate({ search: params.toString() }, { replace: true });
        setYearInput(undefined);
        setError("");
    };
    const create = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!defaults || !catalog) return;
        const overlap = overlappingTerm(catalog.terms, "", defaults.dateFrom, defaults.dateTo);
        if (overlap) {
            setError(`Учебный год пересекается с периодом «${overlap.name}» (${dateLabel(overlap.dateFrom, true)} — ${dateLabel(overlap.dateTo, true)}).`);
            return;
        }
        const term = { ...defaults, id: crypto.randomUUID() };
        setBusy(true);
        setError("");
        try {
            await schedulaClient.catalogSave({ catalog: { terms: [term] } });
            setCatalog(prev => prev && { ...prev, terms: [...prev.terms, term].sort((a, b) => a.dateFrom.localeCompare(b.dateFrom)) });
            selectYear(year);
        } catch (cause) { setError(ConnectError.from(cause).rawMessage); }
        finally { setBusy(false); }
    };

    return <div data-schedula className="space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">Учебные годы и праздники</h1>
            {canOpenPlanner && (
                <Button variant="outline" asChild><Link to={{ pathname: ROUTE.SCHEDULA_PLANNER, search: plannerSearch }}>К шахматке</Link></Button>
            )}
        </header>
        {!planningDesktop ? <SchedulaDesktopNotice /> : loadError ? <CommonServiceError service="schedula" hint={loadError} onRetry={() => { setLoadError(""); setRetry(v => v + 1); }} /> :
            !catalog ? <p role="status">Загружаем учебные годы…</p> : <>
                <div className="portal-filters flex flex-wrap items-end gap-3">
                    {years.length > 0 && <SchedulaSelect label="Учебный год" value={selectedYear} disabled={busy}
                        options={years.map(value => ({ value, label: academicYearLabel(value) }))} onChange={selectYear} />}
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
                        {defaults && <p className="text-sm">{dateLabel(defaults.dateFrom, true)} — {dateLabel(defaults.dateTo, true)}</p>}
                        <p className="text-sm text-muted-foreground">Даты семестров задаются в учебном плане каждого курса.</p>
                        <Button className="justify-self-start" type="submit" disabled={!defaults}>Создать учебный год</Button>
                    </fieldset>
                    {error && <p role="alert">{error}</p>}
                </form>}
                {selectedYear !== undefined && terms.length > 0 ? <div key={selectedYear} className="space-y-5">
                    <section className="space-y-1 rounded-lg border p-4">
                        <h2 className="text-lg font-semibold">{terms[0].name}</h2>
                        <p className="text-sm">{dateLabel(terms[0].dateFrom, true)} — {dateLabel(terms[0].dateTo, true)}</p>
                        <p className="text-sm text-muted-foreground">Праздники действуют для всех учебных планов года. Даты семестров задаются в плане курса.</p>
                    </section>
                    <YearHolidays terms={terms} busy={busy} setBusy={setBusy} savedHolidays={catalog.holidays}
                        onAdded={days => setCatalog(prev => prev && { ...prev, holidays: [...prev.holidays, ...days] })}
                        onRemoved={date => setCatalog(prev => prev && { ...prev, holidays: prev.holidays.filter(h => h.date !== date) })} />
                </div> : <p>Создайте учебный год, чтобы добавить праздники.</p>}
            </>}
    </div>;
}

function YearHolidays({ terms, savedHolidays, onAdded, onRemoved, busy, setBusy }: {
    terms: ScheduleTerm[]; savedHolidays: HolidayDate[]; onAdded: (days: HolidayDate[]) => void; onRemoved: (date: string) => void;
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
    const firstCalendarYear = Number(dateFrom.slice(0, 4));
    const lastCalendarYear = Number(dateTo.slice(0, 4));

    useEffect(() => {
        const controller = new AbortController();
        const years: number[] = [];
        for (let year = firstCalendarYear; year <= lastCalendarYear; year++) years.push(year);
        Promise.allSettled(years.map(year => productionHolidays(year, controller.signal))).then(results => {
            if (controller.signal.aborted) return;
            setSuggestions({ days: results.flatMap(r => r.status === "fulfilled" ? r.value : []),
                missing: years.filter((_, i) => results[i].status === "rejected") });
        });
        return () => controller.abort();
    }, [firstCalendarYear, lastCalendarYear, retry]);

    const holidays = savedHolidays.filter(h => termOnDate(terms, h.date));
    const saved = new Set(holidays.map(h => h.date));
    const available = suggestions?.days.filter(h => !saved.has(h.date) && termOnDate(terms, h.date)) ?? [];
    const selectedDays = available.filter(h => selected.includes(h.date));
    const add = async (days: HolidayDate[]) => {
        setError("");
        if (days.some(h => saved.has(h.date))) { setError("На эту дату уже добавлен праздник."); return false; }
        if (days.some(h => !h.name || !termOnDate(terms, h.date))) {
            setError("Укажите название и дату в пределах выбранного периода.");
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
        const term = termOnDate(terms, holiday.date);
        if (!term) return;
        if (!window.confirm(`Удалить «${holiday.name}» (${dateLabel(holiday.date, true)}) из календаря?`)) return;
        setError("");
        setBusy(true);
        try {
            await schedulaClient.holidayDelete({ termId: term.id, date: holiday.date });
            onRemoved(holiday.date);
        } catch (cause) { setError(ConnectError.from(cause).rawMessage); }
        finally { setBusy(false); }
    };

    return <section className="space-y-4">
        <h2 className="text-lg font-semibold">Праздники учебного года</h2>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="grid items-start gap-4 md:grid-cols-2">
            <section className="min-w-0 space-y-3 rounded-lg border p-4">
                <h3 className="font-semibold">Добавленные праздники</h3>
                {holidays.length ? <ul className="divide-y">{holidays.sort((a, b) => a.date.localeCompare(b.date)).map(h =>
                    <li className="flex items-center justify-between gap-2 py-2 text-sm first:pt-0 last:pb-0" key={h.date}>
                        <div className="flex min-w-0 flex-wrap gap-x-3 wrap-anywhere"><time dateTime={h.date}>{dateLabel(h.date, true)}</time><span>{h.name}</span></div>
                        <Button variant="destructive" size="icon-sm" disabled={busy} aria-label={`Удалить праздник «${h.name}» ${dateLabel(h.date, true)}`}
                            onClick={() => void remove(h)}><Trash2Icon aria-hidden="true" /></Button>
                    </li>)}</ul> :
                    <p className="text-sm text-muted-foreground">В этом учебном году пока нет добавленных праздников.</p>}
            </section>
            <div className="min-w-0 space-y-4">
                <section className="space-y-3 rounded-lg border p-4">
                    <h3 className="font-semibold">Из производственного календаря РФ</h3>
                    {!suggestions ? <p role="status">Загружаем даты…</p> : <>
                        {!!suggestions.missing.length && <div role="status" className="space-y-2 text-sm">
                            <p>Календарь за {suggestions.missing.join(", ")} г. недоступен. Дату можно добавить вручную.</p>
                            <Button variant="outline" onClick={() => { setSuggestions(undefined); setRetry(v => v + 1); }}>Повторить загрузку</Button>
                        </div>}
                        {available.length ? <fieldset disabled={busy} className="space-y-2">
                            {available.map(h => <label key={h.date} className="flex items-start gap-2 text-sm">
                                <Checkbox className="mt-0.5" disabled={busy} checked={selected.includes(h.date)} onCheckedChange={checked =>
                                    setSelected(checked ? [...selected, h.date] : selected.filter(d => d !== h.date))} />
                                <span>{dateLabel(h.date, true)} · {h.name}</span>
                            </label>)}
                            <Button disabled={!selectedDays.length} onClick={() => void add(selectedDays)}>Добавить выбранные</Button>
                        </fieldset> : !suggestions.missing.length && <p className="text-sm">Новых дат для добавления нет.</p>}
                    </>}
                </section>
                <form className="space-y-3 rounded-lg border p-4" onSubmit={manual}>
                    <h3 className="font-semibold">Добавить праздник вручную</h3>
                    <fieldset disabled={busy} className="grid gap-3">
                        <SchedulaDateField label="Дата праздника" min={dateFrom} max={dateTo} required clearable disabled={busy}
                            isDateDisabled={date => saved.has(date) || !termOnDate(terms, date)}
                            value={manualDate} onChange={setManualDate} />
                        <label className="grid gap-1 text-sm">Название праздника<Input required value={manualName} onChange={e => setManualName(e.target.value)} /></label>
                        <Button type="submit" className="justify-self-start">Добавить праздник</Button>
                    </fieldset>
                </form>
            </div>
        </div>
    </section>;
}
