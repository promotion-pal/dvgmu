import { useEffect, useId, useState } from "react";
import { useSearchParams } from "react-router";
import { listTaskDirections, listTaskPriorities, listTaskServices, listTaskStatuses } from "@/features/tasks/api";
import { CommonFilterSelect } from "@/shared/components/filter";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { useUserProvider } from "@/widgets/session";
import { selectClass } from "./dictionary-shared";
import { queueTaskScopes, readDepartment } from "./read-task-filters";

const dictionaryFilters = [
  { name: "directionId", label: "Направление", all: "Все направления", load: listTaskDirections },
  { name: "serviceId", label: "Услуга", all: "Все услуги", load: listTaskServices },
  { name: "statusId", label: "Статус", all: "Все статусы", load: listTaskStatuses },
  { name: "priorityId", label: "Приоритет", all: "Все приоритеты", load: listTaskPriorities },
] as const;
const departmentFilters = [
  { name: "assigneeDepartment", label: "Отдел исполнителя" },
  { name: "applicantDepartment", label: "Отдел заявителя" },
] as const;

const dateFilters = [
  { name: "createdFrom", label: "Дата подачи с" },
  { name: "createdTo", label: "Дата подачи по" },
] as const;
type DateFilterName = typeof dateFilters[number]["name"];
type FilterName = typeof dictionaryFilters[number]["name"] | DateFilterName | "scope" | "sort" | typeof departmentFilters[number]["name"];
type DateRange = Record<DateFilterName, string>;

export function TaskFilters({ queueCode, forSlaReport = false }: { queueCode?: string; forSlaReport?: boolean }) {
  const [params, setParams] = useSearchParams();
  const errorId = useId();
  const departmentId = useId();
  const fetchEmployeeOrganization = useUserProvider((state) => state.fetchEmployeeOrganization);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    let active = true;
    void fetchEmployeeOrganization().then((items) => {
      if (active) setDepartments(items.map(({ id, name }) => ({ id: id.toString(), name })));
    }).catch(() => {
      if (active) setDepartments([]);
    });
    return () => { active = false; };
  }, [fetchEmployeeOrganization]);
  const appliedDates = {
    createdFrom: params.get("createdFrom") ?? "",
    createdTo: params.get("createdTo") ?? "",
  };
  const rangeKey = JSON.stringify([queueCode, appliedDates.createdFrom, appliedDates.createdTo]);
  const [dateDraft, setDateDraft] = useState<{ key: string; range: DateRange }>();
  const invalidRange = dateDraft?.key === rangeKey;
  const dates = invalidRange ? dateDraft.range : appliedDates;

  function apply(values: Partial<Record<FilterName, string>>) {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(values)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    if (next.toString() !== params.toString()) {
      setParams(next, { replace: true, preventScrollReset: true });
    }
  }

  function changeDate(name: DateFilterName, value: string) {
    const range = { ...dates, [name]: value };
    const { createdFrom, createdTo } = range;
    if (createdFrom && createdTo && createdFrom > createdTo) {
      setDateDraft({ key: rangeKey, range });
      return;
    }
    setDateDraft(undefined);
    apply(range);
  }

  function reset() {
    setDateDraft(undefined);
    apply({ ...((forSlaReport || queueCode) && { directionId: "", assigneeDepartment: "", applicantDepartment: "" }), ...(queueCode && { scope: "", sort: "" }), serviceId: "", statusId: "", priorityId: "", createdFrom: "", createdTo: "" });
  }

  return (
    <section
      aria-label={forSlaReport ? "Фильтры аналитики заявок" : "Фильтры заявок"}
      className="portal-filters space-y-3 rounded-2xl bg-muted p-4"
    >
      <div className={`grid gap-3 @min-[30rem]/page:grid-cols-2 ${forSlaReport || queueCode
        ? "@min-[45rem]/page:grid-cols-3 @min-[56rem]/page:grid-cols-4"
        : "@min-[45rem]/page:grid-cols-3"}`}>
        {dictionaryFilters.filter(({ name }) => name !== "directionId" || forSlaReport || !!queueCode).map(({ name, ...filter }) => (
          <DictionaryFilter
            key={name}
            value={params.get(name) ?? ""}
            onChange={(value) => apply({ [name]: value })}
            {...filter}
          />
        ))}
        {queueCode && (
          <label className="grid min-w-0 content-start gap-1 text-sm font-medium text-muted-foreground">
            Состояние очереди
            <select className={selectClass} value={params.get("scope") ?? ""} onChange={(event) => apply({ scope: event.currentTarget.value })}>
              <option value="">Все заявки</option>
              {queueTaskScopes.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
        )}
        {(forSlaReport || queueCode) && departmentFilters.map(({ name, label }) => {
          const department = readDepartment(params, name);
          const id = `${departmentId}-${name}`;
          return (
            <div key={name} className="grid min-w-0 content-start gap-1 text-sm">
              <label htmlFor={id} className="font-medium text-muted-foreground">{label}</label>
              <select
                id={id}
                className={selectClass}
                value={department === undefined ? "" : String(department)}
                onChange={(event) => apply({ [name]: event.currentTarget.value })}
              >
                <option value="">Все подразделения</option>
                <option value="0">Не указано</option>
                {departments.map(({ id: value, name: label }) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
          );
        })}
        {dateFilters.map(({ name, label }) => (
          <label key={name} className="grid min-w-0 content-start gap-1 text-sm font-medium text-muted-foreground">
            {forSlaReport ? (name === "createdFrom" ? "Период с" : "Период по") : label}
            <Input
              type="date"
              className="bg-background font-normal text-foreground"
              name={name}
              value={dates[name]}
              max="9999-12-31"
              aria-invalid={invalidRange || undefined}
              aria-describedby={invalidRange ? errorId : undefined}
              onChange={({ currentTarget }) => {
                if (currentTarget.validity.valid) changeDate(name, currentTarget.value);
              }}
            />
          </label>
        ))}
        {queueCode && (
          <label className="grid gap-1 text-sm font-medium text-muted-foreground">
            Сортировка
            <select className={selectClass} value={params.get("sort") ?? ""} onChange={(event) => apply({ sort: event.currentTarget.value })}>
              <option value="">Сначала новые</option>
              <option value="priority">Сначала срочные</option>
            </select>
          </label>
        )}
      </div>
      <div className="flex justify-end border-t pt-3">
        <Button type="button" variant="outline" className="min-h-9" onClick={reset}>Сбросить</Button>
      </div>
      {invalidRange && (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          Начало периода должно быть не позже его окончания.
        </p>
      )}
    </section>
  );
}

type Option = { id: bigint; name: string };

function DictionaryFilter({ label, all, load, value, onChange }: {
  label: string;
  all: string;
  load: (signal: AbortSignal) => Promise<Option[]>;
  value: string;
  onChange: (value: string) => void;
}) {
  const [options, setOptions] = useState<Option[]>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    load(signal).then(
      (items) => {
        if (!signal.aborted) {
          setOptions([...items].sort((a, b) => a.name.localeCompare(b.name, "ru")));
        }
      },
      () => {
        if (!signal.aborted) setError(true);
      },
    );
    return () => controller.abort();
  }, [load, attempt]);

  const choices = options?.map(({ id, name }) => ({ value: String(id), label: name })) ?? [];
  if (value && !choices.some(option => option.value === value)) {
    choices.unshift({ value, label: `${label} № ${value}` });
  }

  return (
    <div className="min-w-0 space-y-1" aria-busy={!options && !error}>
      <CommonFilterSelect
        label={label}
        allLabel={all}
        options={choices}
        className="[&_button]:h-auto [&_button]:w-full [&_button]:min-w-0"
        value={value || undefined}
        onChange={next => onChange(next ?? "")}
      />
      {error && (
        <div role="alert" className="text-xs text-muted-foreground">
          Справочник недоступен.{" "}
          <Button
            type="button"
            variant="link"
            onClick={() => {
              setError(false);
              setAttempt((count) => count + 1);
            }}
          >
            Повторить
          </Button>
        </div>
      )}
    </div>
  );
}
