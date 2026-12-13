import { usePlanningDesktop } from "./schedula.fn";
import { useEffect, useState, type FormEvent } from "react";
import { ConnectError } from "@connectrpc/connect";
import { Trash2Icon } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ROUTE } from "@/shared/config/path";
import { CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Input } from "@/shared/ui/input";
import { SchedulaDesktopNotice } from "./schedula-desktop-notice.ui";
import { schedulaClient } from "./schedula.api";
import { addDays, dateLabel, scheduleDate, today, workloadSearch } from "./schedula.utils";
import { SchedulaDateField } from "./schedula-date-field.ui";
import { SchedulaSelect } from "./schedula-select.ui";
import { productionHolidays, type HolidayDate } from "./production-calendar";
import { academicYearLabel, academicYearSemesters, academicYearStart, academicYears, overlappingSemester, semesterOnDate, termsInAcademicYear, type Semester } from "./schedula-terms.utils";

export function SchedulaTerms() {
    const planningDesktop = usePlanningDesktop();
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
    const years = academicYears(catalog?.terms ?? []);
    const requestedYear = Number(params.get("year"));
    const linkedTerm = catalog?.terms.find(t => t.id === params.get("workload"));
    const activeTerm = catalog && semesterOnDate(catalog.terms, day);
    const initialTerm = linkedTerm ?? activeTerm;
    const initialYear = initialTerm ? academicYearStart(initialTerm.dateFrom) : academicYearStart(day);
    const selectedYear = [requestedYear, initialYear].find(value => years.includes(value)) ?? years[0];
    const terms = catalog && selectedYear !== undefined ? termsInAcademicYear(catalog.terms, selectedYear) : [];
    const plannerTerm = terms.find(t => t.id === linkedTerm?.id) ?? semesterOnDate(terms, day) ?? terms[0];
    const plannerParams = new URLSearchParams(params);
    plannerParams.delete("year");
    const plannerSearch = plannerTerm && plannerTerm.id !== linkedTerm?.id ?
        workloadSearch(plannerParams.toString(), plannerTerm.id) : plannerParams.toString();
    const year = Number(yearInput);
    const defaults = year >= 1900 && year < 9999 && Number.isInteger(year) ? academicYearSemesters(year) : undefined;

    useEffect(() => {
        if (!planningDesktop) return;
        const controller = new AbortController();
        schedulaClient.catalogFetch({}, { signal: controller.signal }).then(({ catalog }) => {
            if (!controller.signal.aborted) setCatalog({ terms: catalog?.terms ?? [], holidays: catalog?.holidays ?? [] });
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
        const standardNames = [defaults.autumn.name, defaults.spring.name, defaults.spring.name.replace("Весенний", "Зимний")];
        if (termsInAcademicYear(catalog.terms, year).some(term => standardNames.includes(term.name))) {
            setError("В этом учебном году уже есть осенний или весенний семестр. Выберите другой учебный год.");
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
            selectYear(year);
        } catch (cause) { setError(ConnectError.from(cause).rawMessage); }
        finally { setBusy(false); }
    };

    return <main data-schedula className="space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">Семестры и праздники</h1>
            <Button variant="outline" size="sm" asChild><Link to={{ pathname: ROUTE.SCHEDULA_PLANNER, search: plannerSearch }}>К шахматке</Link></Button>
        </header>
        {!planningDesktop ? <SchedulaDesktopNotice /> : loadError ? <CommonServiceError service="schedula" hint={loadError} onRetry={() => { setLoadError(""); setRetry(v => v + 1); }} /> :
            !catalog ? <p role="status">Загружаем семестры…</p> : <>
                <div className="flex flex-wrap items-end gap-3">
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
                        {defaults && <NewYearDates key={year} defaults={defaults} busy={busy} />}
                        <Button className="justify-self-start" type="submit" disabled={!defaults}>Создать учебный год</Button>
                    </fieldset>
                    {error && <p role="alert">{error}</p>}
                </form>}
                {selectedYear !== undefined && terms.length > 0 ? <div key={selectedYear} className="space-y-5">
                    <YearSemesters year={selectedYear} terms={terms} allTerms={catalog.terms} busy={busy} setBusy={setBusy}
                        onSaved={term => setCatalog(prev => prev && { ...prev,
                            terms: prev.terms.map(t => t.id === term.id ? term : t).sort((a, b) => a.dateFrom.localeCompare(b.dateFrom)) })} />
                    <YearHolidays terms={terms} busy={busy} setBusy={setBusy} savedHolidays={catalog.holidays}
                        onAdded={days => setCatalog(prev => prev && { ...prev, holidays: [...prev.holidays, ...days] })}
                        onRemoved={date => setCatalog(prev => prev && { ...prev, holidays: prev.holidays.filter(h => h.date !== date) })} />
                </div> : <p>Семестров пока нет. Создайте учебный год, чтобы добавить праздники.</p>}
            </>}
    </main>;
}

function NewYearDates({ defaults, busy }: { defaults: ReturnType<typeof academicYearSemesters>; busy: boolean }) {
    const [dates, setDates] = useState(defaults);
    const autumnEnd = addDays(dates.spring.dateFrom || dates.spring.dateTo || defaults.spring.dateTo, -1);
    const springStart = addDays(dates.autumn.dateTo || dates.autumn.dateFrom || defaults.autumn.dateFrom, 1);
    return <div className="grid gap-4 sm:grid-cols-2">
        {(["autumn", "spring"] as const).map(season => {
            const term = dates[season];
            const min = season === "autumn" ? defaults.autumn.dateFrom : springStart;
            const max = season === "autumn" ? autumnEnd : defaults.spring.dateTo;
            return <fieldset key={season} className="min-w-0 space-y-2">
                <legend className="text-sm font-medium">{term.name}</legend>
                <SchedulaDateField label="Дата начала" name={`${season}From`} required clearable disabled={busy}
                    min={min} max={term.dateTo || max} value={term.dateFrom}
                    onChange={dateFrom => setDates({ ...dates, [season]: { ...term, dateFrom } })} />
                <SchedulaDateField label="Дата окончания" name={`${season}To`} required clearable disabled={busy}
                    min={term.dateFrom || min} max={max} value={term.dateTo}
                    onChange={dateTo => setDates({ ...dates, [season]: { ...term, dateTo } })} />
            </fieldset>;
        })}
    </div>;
}

function YearSemesters({ year, terms, allTerms, onSaved, busy, setBusy }: {
    year: number; terms: Semester[]; allTerms: Semester[]; onSaved: (term: Semester) => void;
    busy: boolean; setBusy: (value: boolean) => void;
}) {
    const [editing, setEditing] = useState<Semester>();
    const [error, setError] = useState("");
    const { autumn, spring } = academicYearSemesters(year);

    const edit = (term?: Semester) => {
        setEditing(term);
        setError("");
    };
    const save = async (event: FormEvent<HTMLFormElement>, term: Semester, lastDate: string) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const dateFrom = scheduleDate(String(data.get("dateFrom")));
        const dateTo = scheduleDate(String(data.get("dateTo")));
        if (!dateFrom || !dateTo || academicYearStart(dateFrom) !== year || dateTo < dateFrom || dateTo > lastDate) {
            setError("Укажите начало и окончание семестра в допустимых границах.");
            return;
        }
        const overlap = overlappingSemester(allTerms, term.id, dateFrom, dateTo);
        if (overlap) {
            setError(`Даты пересекаются с семестром «${overlap.name}».`);
            return;
        }
        const updated = { ...term, dateFrom, dateTo };
        setBusy(true);
        setError("");
        try {
            await schedulaClient.catalogSave({ catalog: { terms: [updated] } });
            onSaved(updated);
            edit();
        } catch (cause) { setError(ConnectError.from(cause).rawMessage); }
        finally { setBusy(false); }
    };

    return <section className="space-y-3 rounded-lg border p-4">
        <h2 className="text-lg font-semibold">Семестры</h2>
        <ul className="divide-y">
            {terms.map(term => {
                const lastDate = term.dateTo > spring.dateTo ? term.dateTo : spring.dateTo;
                return <li key={term.id} className="space-y-3 py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <h3 className="font-medium">{term.name}</h3>
                            <p className="text-sm text-muted-foreground">{dateLabel(term.dateFrom, true)} — {dateLabel(term.dateTo, true)}</p>
                        </div>
                        {editing?.id !== term.id && <Button variant="outline" size="sm" disabled={busy}
                            aria-label={`Изменить даты семестра «${term.name}»`} onClick={() => edit(term)}>Изменить даты</Button>}
                    </div>
                    {editing?.id === term.id && <form className="space-y-3" onSubmit={event => void save(event, term, lastDate)}>
                        <fieldset disabled={busy} className="grid max-w-md gap-3 sm:grid-cols-2">
                            <SchedulaDateField label="Дата начала" name="dateFrom" required clearable disabled={busy}
                                min={autumn.dateFrom} max={editing.dateTo && editing.dateTo < spring.dateTo ? editing.dateTo : spring.dateTo}
                                isDateDisabled={date => !!overlappingSemester(allTerms, term.id, date, editing.dateTo)}
                                value={editing.dateFrom} onChange={dateFrom => edit({ ...editing, dateFrom })} />
                            <SchedulaDateField label="Дата окончания" name="dateTo" required clearable disabled={busy}
                                min={editing.dateFrom || autumn.dateFrom} max={lastDate}
                                isDateDisabled={date => !!overlappingSemester(allTerms, term.id, editing.dateFrom, date)}
                                value={editing.dateTo} onChange={dateTo => edit({ ...editing, dateTo })} />
                        </fieldset>
                        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                        <div className="flex flex-wrap gap-2">
                            <Button type="submit" size="sm" disabled={busy}>Сохранить даты</Button>
                            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => edit()}>Отмена</Button>
                        </div>
                    </form>}
                </li>;
            })}
        </ul>
    </section>;
}

function YearHolidays({ terms, savedHolidays, onAdded, onRemoved, busy, setBusy }: {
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

    const holidays = savedHolidays.filter(h => semesterOnDate(terms, h.date));
    const saved = new Set(holidays.map(h => h.date));
    const available = suggestions?.days.filter(h => !saved.has(h.date) && semesterOnDate(terms, h.date)) ?? [];
    const selectedDays = available.filter(h => selected.includes(h.date));
    const add = async (days: HolidayDate[]) => {
        setError("");
        if (days.some(h => saved.has(h.date))) { setError("На эту дату уже добавлен праздник."); return false; }
        if (days.some(h => !h.name || !semesterOnDate(terms, h.date))) {
            setError("Укажите название и дату в пределах одного из семестров.");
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
                            <Button size="sm" variant="outline" onClick={() => { setSuggestions(undefined); setRetry(v => v + 1); }}>Повторить загрузку</Button>
                        </div>}
                        {available.length ? <fieldset disabled={busy} className="space-y-2">
                            {available.map(h => <label key={h.date} className="flex items-start gap-2 text-sm">
                                <Checkbox className="mt-0.5" disabled={busy} checked={selected.includes(h.date)} onCheckedChange={checked =>
                                    setSelected(checked ? [...selected, h.date] : selected.filter(d => d !== h.date))} />
                                <span>{dateLabel(h.date, true)} · {h.name}</span>
                            </label>)}
                            <Button size="sm" disabled={!selectedDays.length} onClick={() => void add(selectedDays)}>Добавить выбранные</Button>
                        </fieldset> : !suggestions.missing.length && <p className="text-sm">Новых дат для добавления нет.</p>}
                    </>}
                </section>
                <form className="space-y-3 rounded-lg border p-4" onSubmit={manual}>
                    <h3 className="font-semibold">Добавить праздник вручную</h3>
                    <fieldset disabled={busy} className="grid gap-3">
                        <SchedulaDateField label="Дата праздника" min={dateFrom} max={dateTo} required clearable disabled={busy}
                            isDateDisabled={date => saved.has(date) || !semesterOnDate(terms, date)}
                            value={manualDate} onChange={setManualDate} />
                        <label className="grid gap-1 text-sm">Название праздника<Input required value={manualName} onChange={e => setManualName(e.target.value)} /></label>
                        <Button type="submit" size="sm" className="justify-self-start">Добавить праздник</Button>
                    </fieldset>
                </form>
            </div>
        </div>
    </section>;
}
