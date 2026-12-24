import { useEffect, useMemo, useState } from "react";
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
  const [selected, setSelected] = useState<bigint[]>([]);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    listTeachingAssignments().then((data) => { if (live) setDirectory(data); })
      .catch((cause) => { if (live) setError(errorMessage(cause)); });
    return () => { live = false; };
  }, []);
  const subjects = useMemo(() => [...new Set([
    "Анатомия", ...educationDisciplineCatalog.map((item) => item.subject), ...existingSubjects.filter(Boolean),
    ...(directory?.assignments.map((item) => item.subject) ?? []),
  ])].sort((a, b) => a.localeCompare(b, "ru")), [directory, existingSubjects]);
  const chooseSubject = (value: string) => {
    setSubject(value);
    setSelected(directory?.assignments.find((item) => item.subject.toLocaleLowerCase() === value.toLocaleLowerCase())?.sectorIds ?? []);
    setNotice(""); setError(""); setQuery("");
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
  return <Card className="testing-panel space-y-4">
    <h2 className="m-0 text-xl font-semibold">{tr("Кафедры и дисциплины")}</h2>
    {error && <p role="alert" className="text-red-600">{error}</p>}
    {notice && <p role="status" className="text-emerald-700">{notice}</p>}
    {!directory ? <p>{tr("Загрузка…")}</p> : <>
      <label className="block space-y-2 font-medium">{tr("Дисциплина")}
        <select className="block w-full rounded-lg border border-slate-300 bg-background p-3" value={subject} disabled={busy} onChange={(e) => chooseSubject(e.target.value)}>
          <option value="">{tr("Выберите дисциплину")}</option>
          {subjects.map((value) => <option key={value} value={value}>{tr(value)}</option>)}
        </select>
      </label>
      {subject && <>
        <label className="block space-y-2 font-medium">{tr("Кафедры")}
          <input type="search" className="block w-full rounded-lg border border-slate-300 bg-background p-3" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Поиск кафедры")} />
        </label>
        <div className="max-h-96 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">
          {directory.sectors.filter((sector) => sector.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).map((sector) =>
            <label key={sector.id.toString()} className="flex cursor-pointer items-start gap-3 rounded-lg p-2 hover:bg-slate-100">
              <input type="checkbox" className="mt-1 accent-violet-700" checked={selected.includes(sector.id)} disabled={busy}
                onChange={(e) => { setNotice(""); setSelected((ids) => e.target.checked ? [...ids, sector.id] : ids.filter((id) => id !== sector.id)); }} />
              <span>{sector.name}</span>
            </label>)}
          {!directory.sectors.length && <p>{tr("Нет доступных кафедр.")}</p>}
        </div>
        <Button type="button" disabled={busy} onClick={() => void save()}>{tr("Сохранить привязку")}</Button>
      </>}
    </>}
  </Card>;
}
