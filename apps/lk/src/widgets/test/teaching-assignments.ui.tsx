import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { educationDisciplineCatalog } from "@/widgets/education/education.disciplines.data";
import { listTeachingAssignments, saveTeachingAssignment } from "./test.api";
import { errorMessage } from "./testing.utils";
import { useTestingLanguage } from "./testing-i18n";

type Directory = Awaited<ReturnType<typeof listTeachingAssignments>>;

export function TeachingAssignmentsPanel({ existingSubjects = [] }: { existingSubjects?: string[] }) {
  const { tr } = useTestingLanguage();
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [subject, setSubject] = useState("");
  const [subjectQuery, setSubjectQuery] = useState("");
  const [subjectDropdownOpen, setSubjectDropdownOpen] = useState(false);
  const [selected, setSelected] = useState<bigint[]>([]);
  const [query, setQuery] = useState("");
  const [departmentDropdownOpen, setDepartmentDropdownOpen] = useState(false);
  const subjectDropdownRef = useRef<HTMLDivElement>(null);
  const departmentDropdownRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    listTeachingAssignments().then((data) => { if (live) setDirectory(data); })
      .catch((cause) => { if (live) setError(errorMessage(cause)); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    if (!subjectDropdownOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!subjectDropdownRef.current?.contains(event.target as Node)) setSubjectDropdownOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [subjectDropdownOpen]);
  useEffect(() => {
    if (!departmentDropdownOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!departmentDropdownRef.current?.contains(event.target as Node)) setDepartmentDropdownOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [departmentDropdownOpen]);
  const subjects = useMemo(() => [...new Set([
    "Анатомия", ...educationDisciplineCatalog.map((item) => item.subject), ...existingSubjects.filter(Boolean),
    ...(directory?.assignments.map((item) => item.subject) ?? []),
  ])].sort((a, b) => a.localeCompare(b, "ru")), [directory, existingSubjects]);
  const filteredSubjects = useMemo(() => subjects.filter((value) =>
    tr(value).toLocaleLowerCase().includes(subjectQuery.trim().toLocaleLowerCase())), [subjects, subjectQuery, tr]);
  const filteredSectors = useMemo(() => (directory?.sectors ?? []).filter((sector) =>
    sector.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())), [directory, query]);
  const selectedSectors = useMemo(() => (directory?.sectors ?? []).filter((sector) => selected.includes(sector.id)), [directory, selected]);
  const sectorNames = useMemo(() => new Map((directory?.sectors ?? []).map((sector) => [sector.id, sector.name])), [directory]);
  const savedAssignments = useMemo(() => [...(directory?.assignments ?? [])].sort((a, b) => a.subject.localeCompare(b.subject, "ru")), [directory]);
  const chooseSubject = (value: string) => {
    setSubject(value);
    setSubjectQuery("");
    setSubjectDropdownOpen(false);
    setSelected(directory?.assignments.find((item) => item.subject.toLocaleLowerCase() === value.toLocaleLowerCase())?.sectorIds ?? []);
    setNotice(""); setError(""); setQuery(""); setDepartmentDropdownOpen(false);
  };
  const save = async () => {
    if (!selected.length && directory?.assignments.some((item) => item.subject.toLocaleLowerCase() === subject.toLocaleLowerCase()) &&
      !window.confirm(tr("Удалить привязку? Тесты этой дисциплины станут недоступны преподавателям."))) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await saveTeachingAssignment(subject, selected);
      setDirectory((current) => current && ({ ...current, assignments: [
        ...current.assignments.filter((item) => item.subject.toLocaleLowerCase() !== subject.toLocaleLowerCase()),
        ...(selected.length ? [{ $typeName: "contract.test.service.TeachingAssignment" as const, subject, sectorIds: selected }] : []),
      ] }));
      setNotice(tr("Привязка сохранена."));
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  };
  return <Card className="testing-panel space-y-4" data-dropdown-open={subjectDropdownOpen || departmentDropdownOpen ? "true" : undefined}>
    <h2 className="m-0 text-xl font-semibold">{tr("Кафедры и дисциплины")}</h2>
    {error && <p role="alert" className="text-red-600">{error}</p>}
    {notice && <p role="status" className="text-emerald-700">{notice}</p>}
    {!directory ? <p>{tr("Загрузка…")}</p> : <>
      <div className="space-y-4">
        <label htmlFor="teaching-subject-search" className="font-medium">{tr("Дисциплина")}</label>
        <div className="relative" ref={subjectDropdownRef}>
          <input id="teaching-subject-search" type="search" role="combobox" aria-expanded={subjectDropdownOpen}
            aria-controls="teaching-subject-options" aria-autocomplete="list" autoComplete="off" disabled={busy}
            className="block w-full rounded-lg border border-slate-300 bg-background p-3"
            value={subjectDropdownOpen ? subjectQuery : (subject ? tr(subject) : subjectQuery)}
            onFocus={() => { setSubjectQuery(""); setSubjectDropdownOpen(true); }}
            onChange={(e) => { setSubjectQuery(e.target.value); setSubjectDropdownOpen(true); }}
            onKeyDown={(event) => { if (event.key === "Escape") setSubjectDropdownOpen(false); }}
            placeholder={tr("Поиск дисциплины")} />
          {subjectDropdownOpen && <div id="teaching-subject-options" role="region" aria-label={tr("Список дисциплин")}
            className="absolute z-20 mt-2 max-h-80 w-full space-y-1 overflow-x-hidden overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-700 dark:bg-slate-900">
            {filteredSubjects.map((value) => <button key={value} type="button" aria-pressed={subject === value} disabled={busy}
              onClick={() => chooseSubject(value)}
              className={`block w-full whitespace-normal break-words rounded-lg px-3 py-3 text-left text-sm transition-colors hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-800 ${subject === value ? "bg-slate-100 font-semibold dark:bg-slate-800" : "bg-white dark:bg-slate-900"}`}>
              {tr(value)}
            </button>)}
            {!filteredSubjects.length && <p className="m-0 p-3 text-slate-500">{tr("Дисциплины не найдены.")}</p>}
          </div>}
        </div>
      </div>
      {subject && <>
        <div className="space-y-4">
          <label htmlFor="teaching-sector-search" className="font-medium">{tr("Кафедры")}</label>
          <div className="relative" ref={departmentDropdownRef}>
            <input id="teaching-sector-search" type="search" role="combobox" aria-expanded={departmentDropdownOpen}
              aria-controls="teaching-sector-options" aria-autocomplete="list" autoComplete="off"
              className="block w-full rounded-lg border border-slate-300 bg-background p-3" value={query}
              onFocus={() => setDepartmentDropdownOpen(true)} onChange={(e) => { setQuery(e.target.value); setDepartmentDropdownOpen(true); }}
              onKeyDown={(event) => { if (event.key === "Escape") setDepartmentDropdownOpen(false); }}
              placeholder={tr("Поиск кафедры")} />
            {departmentDropdownOpen && <div id="teaching-sector-options" role="region" aria-label={tr("Список кафедр")}
              className="absolute z-20 mt-2 max-h-80 w-full space-y-1 overflow-x-hidden overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-700 dark:bg-slate-900">
              {filteredSectors.map((sector) => {
                const checked = selected.includes(sector.id);
                return <label key={sector.id.toString()} className="flex min-w-0 cursor-pointer items-start gap-3 rounded-lg p-3 hover:bg-slate-100 dark:hover:bg-slate-800">
                  <input type="checkbox" className="mt-1 accent-violet-700" checked={checked} disabled={busy}
                    onChange={(e) => { setNotice(""); setSelected((ids) => e.target.checked ? [...ids, sector.id] : ids.filter((id) => id !== sector.id)); }} />
                  <span className="min-w-0 flex-1 whitespace-normal break-words">{sector.name}</span>
                </label>;
              })}
              {!filteredSectors.length && <p className="m-0 p-3 text-slate-500">{tr("Кафедры не найдены.")}</p>}
            </div>}
          </div>
          {selectedSectors.length > 0 && <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-sm text-slate-500">{tr`Выбрано кафедр: ${selectedSectors.length}`}</span>
            {selectedSectors.map((sector) => <span key={sector.id.toString()} className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">{sector.name}</span>)}
          </div>}
        </div>
        <Button type="button" disabled={busy} onClick={() => void save()}>{tr("Сохранить привязку")}</Button>
      </>}
      <section aria-labelledby="teaching-assignment-list-title" className="space-y-3 border-t border-slate-200 pt-5 dark:border-slate-700">
        <div className="flex items-center justify-between gap-3">
          <h3 id="teaching-assignment-list-title" className="m-0 text-lg font-semibold">{tr("Сохранённые привязки")}</h3>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">{savedAssignments.length}</span>
        </div>
        {savedAssignments.length === 0 ? <p className="m-0 text-sm text-slate-500">{tr("Пока нет привязок.")}</p> :
          <div className="max-h-[32rem] space-y-2 overflow-y-auto pr-1">
            {savedAssignments.map((assignment) => <button key={assignment.subject} type="button" disabled={busy}
              onClick={() => chooseSubject(assignment.subject)}
              className="grid w-full gap-2 rounded-xl border border-slate-200 bg-white p-3 text-left transition-colors hover:border-blue-300 hover:bg-blue-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-blue-700 dark:hover:bg-slate-800">
              <span className="font-semibold">{tr(assignment.subject)}</span>
              <span className="flex flex-wrap gap-2">
                {assignment.sectorIds.map((id) => <span key={id.toString()} className="max-w-full whitespace-normal break-words rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm font-normal text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">
                  {sectorNames.get(id) ?? `${tr("Кафедра")} ${id.toString()}`}
                </span>)}
              </span>
            </button>)}
          </div>}
      </section>
    </>}
  </Card>;
}
