import { useEffect, useId, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { listTaskDirections, listTaskPriorities, listTaskServices, listTaskStatuses } from "@/features/tasks/api";
import type { UserEmployeeDepartment } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { DepartmentFilter } from "@/shared/components/department/department-picker";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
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
      className="space-y-3 rounded-xl border bg-card p-4 text-card-foreground shadow-xs"
    >
      <div className={`grid gap-3 sm:grid-cols-2 ${forSlaReport ? "xl:grid-cols-4" : "xl:grid-cols-5"}`}>
        {dictionaryFilters.filter(({ name }) => name !== "directionId" || forSlaReport || !!queueCode).map(({ name, ...filter }) => (
          <DictionaryFilter
            key={name}
            name={name}
            value={params.get(name) ?? ""}
            onChange={(value) => apply({ [name]: value })}
            {...filter}
          />
        ))}
        {queueCode && (
          <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">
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
            <div key={name} className="grid min-w-0 content-start gap-1.5 text-sm">
              <label htmlFor={id} className="font-medium">{label}</label>
              <DepartmentFilter
                id={id}
                className="h-9 w-full min-w-0 max-w-none"
                value={department === undefined ? "all" : department === 0 ? "none" : department as UserEmployeeDepartment}
                onChange={(value) => apply({ [name]: value === "all" ? "" : value === "none" ? "0" : String(value) })}
              />
            </div>
          );
        })}
        {dateFilters.map(({ name, label }) => (
          <label key={name} className="grid min-w-0 content-start gap-1.5 text-sm font-medium">
            {forSlaReport ? (name === "createdFrom" ? "Период с" : "Период по") : label}
            <Input
              type="date"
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
      </div>
      {invalidRange && (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          Начало периода должно быть не позже его окончания.
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        {queueCode && (
          <label className="grid gap-1.5 text-sm font-medium">
            Сортировка
            <select className={selectClass} value={params.get("sort") ?? ""} onChange={(event) => apply({ sort: event.currentTarget.value })}>
              <option value="">Сначала новые</option>
              <option value="priority">Сначала срочные</option>
            </select>
          </label>
        )}
        <Button type="button" variant="ghost" size="sm" onClick={reset}>Сбросить</Button>
      </div>
    </section>
  );
}

type Option = { id: bigint; name: string };

function DictionaryFilter({ name, label, all, load, value, onChange }: {
  name: string;
  label: string;
  all: string;
  load: (signal: AbortSignal) => Promise<Option[]>;
  value: string;
  onChange: (value: string) => void;
}) {
  const [options, setOptions] = useState<Option[]>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const id = useId();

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

  return (
    <div className="grid min-w-0 content-start gap-1.5 text-sm">
      <label htmlFor={id} className="font-medium">{label}</label>
      <select
        id={id}
        name={name}
        value={value}
        onChange={({ currentTarget }) => onChange(currentTarget.value)}
        className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2.5 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <option value="">{all}</option>
        {value && !options?.some(({ id }) => String(id) === value) && (
          <option value={value}>{label} № {value}</option>
        )}
        {options?.map(({ id, name }) => <option key={String(id)} value={String(id)}>{name}</option>)}
      </select>
      {error && (
        <div role="alert" className="text-xs text-muted-foreground">
          Справочник недоступен.{" "}
          <button
            type="button"
            className="text-primary underline"
            onClick={() => {
              setError(false);
              setAttempt((count) => count + 1);
            }}
          >
            Повторить
          </button>
        </div>
      )}
    </div>
  );
}
