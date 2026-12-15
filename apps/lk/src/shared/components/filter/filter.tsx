import { useState } from "react";
import { Filter as FilterIcon, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { Button } from "@/shared/ui/button";
import type { FilterCondition, FilterConjunction, FilterField, FilterGroup, FilterNode, FilterOperator, FilterValue } from "./filter.types";

const inputClassName = "h-9 min-w-0 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:opacity-50";
const operatorsByType: Record<FilterField["type"], { value: FilterOperator; label: string }[]> = {
  text: [
    { value: "contains", label: "содержит" }, { value: "not-contains", label: "не содержит" },
    { value: "equals", label: "равно" }, { value: "not-equals", label: "не равно" },
    { value: "starts-with", label: "начинается с" }, { value: "ends-with", label: "заканчивается на" },
    { value: "is-empty", label: "не заполнено" }, { value: "is-not-empty", label: "заполнено" },
  ],
  number: [
    { value: "equals", label: "равно" }, { value: "not-equals", label: "не равно" },
    { value: "greater-than", label: "больше" }, { value: "greater-or-equal", label: "не меньше" },
    { value: "less-than", label: "меньше" }, { value: "less-or-equal", label: "не больше" },
    { value: "between", label: "между" }, { value: "is-empty", label: "не заполнено" },
    { value: "is-not-empty", label: "заполнено" },
  ],
  date: [
    { value: "equals", label: "равно" }, { value: "not-equals", label: "не равно" },
    { value: "greater-than", label: "после" }, { value: "greater-or-equal", label: "не раньше" },
    { value: "less-than", label: "до" }, { value: "less-or-equal", label: "не позже" },
    { value: "between", label: "между" }, { value: "is-empty", label: "не заполнено" },
    { value: "is-not-empty", label: "заполнено" },
  ],
  select: [
    { value: "equals", label: "равно" }, { value: "not-equals", label: "не равно" },
    { value: "in", label: "одно из" }, { value: "not-in", label: "не входит в" },
    { value: "is-empty", label: "не выбрано" }, { value: "is-not-empty", label: "выбрано" },
  ],
  "multi-select": [
    { value: "contains", label: "содержит значение" }, { value: "not-contains", label: "не содержит значение" },
    { value: "in", label: "содержит одно из" }, { value: "not-in", label: "не содержит ни одного" },
    { value: "is-empty", label: "не выбрано" }, { value: "is-not-empty", label: "есть выбор" },
  ],
  boolean: [
    { value: "is-true", label: "да" }, { value: "is-false", label: "нет" },
    { value: "is-empty", label: "не задано" }, { value: "is-not-empty", label: "задано" },
  ],
};

const noValueOperators = new Set<FilterOperator>(["is-true", "is-false", "is-empty", "is-not-empty"]);
const createId = () => globalThis.crypto?.randomUUID?.() ?? `filter-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const createCondition = (field?: FilterField): FilterCondition => ({ kind: "condition", id: createId(), field: field?.name ?? "", operator: field ? operatorsByType[field.type][0].value : "contains" });
const createGroup = (conjunction: FilterConjunction = "and"): FilterGroup => ({ kind: "group", id: createId(), conjunction, children: [] });

export interface FilterBuilderProps<T = unknown> {
  fields: FilterField<T>[];
  onApply: (filter: FilterGroup) => void;
  onReset?: () => void;
  initialValue?: FilterGroup;
  title?: string;
  className?: string;
  disabled?: boolean;
}

/** Configurable filter builder. Its output is a nested AND/OR tree that can be
 * sent as a query or evaluated locally with `matchesFilter`. */
export function FilterBuilder<T = unknown>({ fields, onApply, onReset, initialValue, title = "Фильтры", className = "", disabled = false }: FilterBuilderProps<T>) {
  const [draft, setDraft] = useState<FilterGroup>(() => initialValue ?? createGroup());
  const activeFields = fields.filter((field) => field.name && field.label);

  function updateNode(id: string, update: (node: FilterNode) => FilterNode) {
    setDraft((current) => updateTree(current, id, update));
  }

  function reset() {
    setDraft(createGroup());
    onReset?.();
  }

  function apply() {
    onApply(cleanGroup(draft, activeFields));
  }

  return <section className={`rounded-xl border border-slate-200 bg-white p-4 ${className}`} aria-label={title}>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h3 className="m-0 flex items-center gap-2 text-base font-semibold text-slate-900"><SlidersHorizontal aria-hidden="true" className="size-4 text-slate-500" />{title}</h3>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={reset}>Сбросить</Button>
        <Button type="button" size="sm" disabled={disabled} onClick={apply}><FilterIcon aria-hidden="true" />Применить</Button>
      </div>
    </div>
    {activeFields.length === 0 ? <p className="m-0 text-sm text-slate-500">Добавьте поля, чтобы настроить фильтры.</p> : <FilterGroupEditor group={draft} fields={activeFields} depth={0} disabled={disabled} onChange={setDraft} onRemove={undefined} onUpdateNode={updateNode} />}
  </section>;
}

function FilterGroupEditor({ group, fields, depth, disabled, onChange, onRemove, onUpdateNode }: {
  group: FilterGroup;
  fields: FilterField<any>[];
  depth: number;
  disabled: boolean;
  onChange: (group: FilterGroup) => void;
  onRemove?: () => void;
  onUpdateNode: (id: string, update: (node: FilterNode) => FilterNode) => void;
}) {
  const patchGroup = (patch: Partial<FilterGroup>) => onChange({ ...group, ...patch });
  const addCondition = () => patchGroup({ children: [...group.children, createCondition(fields[0])] });
  const addGroup = () => patchGroup({ children: [...group.children, createGroup()] });
  const removeChild = (id: string) => patchGroup({ children: group.children.filter((child) => child.id !== id) });

  return <div className={`space-y-3 ${depth ? "rounded-lg border border-slate-200 bg-slate-50/70 p-3" : ""}`}>
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-slate-600">Совпадают</span>
      <select aria-label="Логика группы фильтров" className={`${inputClassName} w-auto`} value={group.conjunction} disabled={disabled} onChange={(event) => patchGroup({ conjunction: event.target.value as FilterConjunction })}>
        <option value="and">все условия</option><option value="or">любое условие</option>
      </select>
      {onRemove && <Button type="button" variant="ghost" size="icon-sm" aria-label="Удалить группу" disabled={disabled} onClick={onRemove}><Trash2 /></Button>}
    </div>
    {group.children.map((node) => node.kind === "condition" ? <FilterConditionEditor key={node.id} condition={node} fields={fields} disabled={disabled} onChange={(next) => onUpdateNode(node.id, () => next)} onRemove={() => removeChild(node.id)} /> : <FilterGroupEditor key={node.id} group={node} fields={fields} depth={depth + 1} disabled={disabled} onChange={(next) => onUpdateNode(node.id, () => next)} onRemove={() => removeChild(node.id)} onUpdateNode={onUpdateNode} />)}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={addCondition}><Plus />Условие</Button>
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={addGroup}><Plus />Группа</Button>
    </div>
  </div>;
}

function FilterConditionEditor({ condition, fields, disabled, onChange, onRemove }: {
  condition: FilterCondition;
  fields: FilterField<any>[];
  disabled: boolean;
  onChange: (condition: FilterCondition) => void;
  onRemove: () => void;
}) {
  const field = fields.find((item) => item.name === condition.field) ?? fields[0];
  const operators = operatorsByType[field.type];
  const operator = operators.some((option) => option.value === condition.operator) ? condition.operator : operators[0].value;
  const setField = (name: string) => {
    const nextField = fields.find((item) => item.name === name) ?? fields[0];
    onChange({ ...condition, field: nextField.name, operator: operatorsByType[nextField.type][0].value, value: undefined });
  };
  const setOperator = (value: FilterOperator) => onChange({ ...condition, operator: value, value: noValueOperators.has(value) ? undefined : condition.value });
  const setValue = (value?: FilterValue) => onChange({ ...condition, value });

  return <div className="grid gap-2 sm:grid-cols-[minmax(10rem,1fr)_minmax(9rem,.8fr)_minmax(12rem,1.2fr)_2rem]">
    <select aria-label="Поле фильтра" className={inputClassName} value={field.name} disabled={disabled} onChange={(event) => setField(event.target.value)}>{fields.map((option) => <option key={option.name} value={option.name}>{option.label}</option>)}</select>
    <select aria-label="Оператор фильтра" className={inputClassName} value={operator} disabled={disabled} onChange={(event) => setOperator(event.target.value as FilterOperator)}>{operators.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
    <FilterValueControl field={field} operator={operator} value={condition.value} disabled={disabled} onChange={setValue} />
    <Button type="button" variant="ghost" size="icon-sm" aria-label="Удалить условие" disabled={disabled} onClick={onRemove}><Trash2 /></Button>
  </div>;
}

function FilterValueControl({ field, operator, value, disabled, onChange }: {
  field: FilterField;
  operator: FilterOperator;
  value?: FilterValue;
  disabled: boolean;
  onChange: (value?: FilterValue) => void;
}) {
  if (noValueOperators.has(operator)) return <span className="flex h-9 items-center text-sm text-slate-400">Значение не требуется</span>;
  if (operator === "between") {
    const range = Array.isArray(value) ? value : ["", ""];
    return <div className="grid grid-cols-2 gap-2">
      <input aria-label={`${field.label}: от`} className={inputClassName} type={field.type === "date" ? "date" : "number"} placeholder="От" value={range[0] ?? ""} disabled={disabled} onChange={(event) => onChange([event.target.value, range[1] ?? ""])} />
      <input aria-label={`${field.label}: до`} className={inputClassName} type={field.type === "date" ? "date" : "number"} placeholder="До" value={range[1] ?? ""} disabled={disabled} onChange={(event) => onChange([range[0] ?? "", event.target.value])} />
    </div>;
  }
  if (field.type === "boolean") return <span className="flex h-9 items-center text-sm text-slate-500">{operator === "is-true" ? "Да" : "Нет"}</span>;
  if (field.type === "select") return <select aria-label={`Значение поля ${field.label}`} className={inputClassName} value={Array.isArray(value) ? value[0] ?? "" : value ?? ""} disabled={disabled} onChange={(event) => onChange(event.target.value)}><option value="">Выберите значение</option>{(field.options ?? []).map((option) => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}</select>;
  if (field.type === "multi-select" || operator === "in" || operator === "not-in") {
    const selected = Array.isArray(value) ? value : value ? [value] : [];
    return <select aria-label={`Значения поля ${field.label}`} className={`${inputClassName} h-20 py-1`} multiple value={selected} disabled={disabled} onChange={(event) => onChange(Array.from(event.target.selectedOptions, (option) => option.value))}>{(field.options ?? []).map((option) => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}</select>;
  }
  const htmlType = field.type === "number" ? "number" : field.type === "date" ? "date" : "text";
  return <input aria-label={`Значение поля ${field.label}`} className={inputClassName} type={htmlType} placeholder={field.placeholder ?? "Введите значение"} value={Array.isArray(value) ? value[0] ?? "" : value ?? ""} disabled={disabled} onChange={(event) => onChange(event.target.value)} />;
}

function updateTree(group: FilterGroup, id: string, update: (node: FilterNode) => FilterNode): FilterGroup {
  return { ...group, children: group.children.map((child) => child.id === id ? update(child) : child.kind === "group" ? updateTree(child, id, update) : child) };
}

function cleanGroup(group: FilterGroup, fields: FilterField<any>[]): FilterGroup {
  const children: FilterNode[] = [];
  for (const node of group.children) {
    if (node.kind === "group") {
      const child = cleanGroup(node, fields);
      if (child.children.length) children.push(child);
      continue;
    }
    const field = fields.find((item) => item.name === node.field);
    if (!field) continue;
    if (!noValueOperators.has(node.operator) && (node.value === undefined || node.value === "" || (Array.isArray(node.value) && !node.value.some(Boolean)))) continue;
    children.push(node);
  }
  return { ...group, children };
}

/** Applies a filter tree to local data. For remote queries use the same tree
 * as a neutral query representation and translate it in the API adapter. */
export function matchesFilter<T>(item: T, group: FilterGroup, fields: FilterField<T>[]): boolean {
  if (!group.children.length) return true;
  const results = group.children.map((node) => node.kind === "group" ? matchesFilter(item, node, fields) : matchesCondition(item, node, fields));
  return group.conjunction === "and" ? results.every(Boolean) : results.some(Boolean);
}

function matchesCondition<T>(item: T, condition: FilterCondition, fields: FilterField<T>[]): boolean {
  const field = fields.find((candidate) => candidate.name === condition.field);
  if (!field) return true;
  const actual = field.getValue ? field.getValue(item) : getPath(item, field.name);
  const empty = actual === undefined || actual === null || actual === "" || (Array.isArray(actual) && actual.length === 0);
  if (condition.operator === "is-empty") return empty;
  if (condition.operator === "is-not-empty") return !empty;
  if (condition.operator === "is-true") return actual === true;
  if (condition.operator === "is-false") return actual === false;
  if (empty || condition.value === undefined) return false;

  const actualList = Array.isArray(actual) ? actual.map(String) : [String(actual)];
  const values = Array.isArray(condition.value) ? condition.value : [condition.value];
  const left = normalize(actual, field.type);
  const right = normalize(values[0], field.type);
  switch (condition.operator) {
    case "equals": return left === right;
    case "not-equals": return left !== right;
    case "contains": return actualList.some((part) => part.toLocaleLowerCase().includes(String(values[0]).toLocaleLowerCase()));
    case "not-contains": return actualList.every((part) => !part.toLocaleLowerCase().includes(String(values[0]).toLocaleLowerCase()));
    case "starts-with": return actualList.some((part) => part.toLocaleLowerCase().startsWith(String(values[0]).toLocaleLowerCase()));
    case "ends-with": return actualList.some((part) => part.toLocaleLowerCase().endsWith(String(values[0]).toLocaleLowerCase()));
    case "greater-than": return left > right;
    case "greater-or-equal": return left >= right;
    case "less-than": return left < right;
    case "less-or-equal": return left <= right;
    case "between": {
      const range = Array.isArray(condition.value) ? condition.value : [];
      return range.length === 2 && range[0] !== "" && range[1] !== "" && left >= normalize(range[0], field.type) && left <= normalize(range[1], field.type);
    }
    case "in": return values.some((value) => actualList.includes(String(value)));
    case "not-in": return values.every((value) => !actualList.includes(String(value)));
    default: return true;
  }
}

function normalize(value: unknown, type: FilterField["type"]): string | number {
  if (type === "number") return Number(value);
  if (type === "date") return new Date(String(value)).getTime();
  return String(value).toLocaleLowerCase();
}

function getPath(value: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((current, part) => current && typeof current === "object" ? (current as Record<string, unknown>)[part] : undefined, value);
}
