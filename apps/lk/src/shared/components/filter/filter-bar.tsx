import { useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { localizeReactNode } from "@/shared/lib/localize-react-node";
import type { FilterField, FilterValue } from "./filter.types";

export type FilterValues = Record<string, FilterValue | undefined>;

interface FilterBarProps {
  fields: FilterField[];
  onApply: (values: FilterValues) => void;
  onReset?: () => void;
  searchLabel?: string;
  resetLabel?: string;
  disabled?: boolean;
  className?: string;
}

const controlClassName = "h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:opacity-50";

/** Compact, schema driven filter form for common list search and filtering. */
export function FilterBar({ fields, onApply, onReset, searchLabel = "Найти", resetLabel = "Сбросить", disabled = false, className = "" }: FilterBarProps) {
  const [values, setValues] = useState<FilterValues>({});

  function setValue(name: string, value?: FilterValue) {
    setValues((current) => ({ ...current, [name]: value }));
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onApply(values);
  }

  function reset() {
    setValues({});
    onReset?.();
  }

  return localizeReactNode(<form className={`flex flex-wrap items-end gap-x-6 gap-y-4 ${className}`} onSubmit={submit}>
    {fields.map((field) => {
      const value = values[field.name];
      const control = field.type === "select" ? <select aria-label={field.label} className={controlClassName} value={Array.isArray(value) ? value[0] ?? "" : value ?? ""} disabled={disabled} onChange={(event) => setValue(field.name, event.target.value || undefined)}>
        <option value="">{field.placeholder ?? "Все значения"}</option>
        {(field.options ?? []).map((option) => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}
      </select> : field.type === "multi-select" ? <select aria-label={field.label} className={`${controlClassName} h-20 py-1`} multiple value={Array.isArray(value) ? value : value ? [value] : []} disabled={disabled} onChange={(event) => setValue(field.name, Array.from(event.target.selectedOptions, (option) => option.value))}>
        {(field.options ?? []).map((option) => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}
      </select> : field.type === "boolean" ? <select aria-label={field.label} className={controlClassName} value={Array.isArray(value) ? value[0] ?? "" : value ?? ""} disabled={disabled} onChange={(event) => setValue(field.name, event.target.value || undefined)}>
        <option value="">Все</option><option value="true">Да</option><option value="false">Нет</option>
      </select> : <div className="relative">
        {field.type === "text" && <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />}
        <input aria-label={field.label} className={`${controlClassName} ${field.type === "text" ? "pl-9" : ""}`} type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"} placeholder={field.placeholder} value={Array.isArray(value) ? value[0] ?? "" : value ?? ""} disabled={disabled} onChange={(event) => setValue(field.name, event.target.value || undefined)} />
      </div>;

      return <label key={field.name} className="min-w-48 flex-1 space-y-2 text-sm font-medium text-slate-700">
        <span>{field.label}</span>{control}
      </label>;
    })}
    <div className="flex gap-3">
      <Button type="submit" disabled={disabled} className="h-10 rounded-lg">{searchLabel}</Button>
      <Button type="button" variant="outline" disabled={disabled} className="h-10 rounded-lg" onClick={reset}>{resetLabel}</Button>
    </div>
  </form>);
}
