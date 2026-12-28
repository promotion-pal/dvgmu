import type { ComponentProps, ReactNode } from "react";
import { ClipboardList, X } from "lucide-react";
import { Pagination } from "@/shared/components/pagination/pagination";
import { useTestingLanguage } from "@/widgets/test/testing-i18n";


export function TestingPagination(props: Omit<ComponentProps<typeof Pagination>, "labels">) {
  const { tr } = useTestingLanguage();
  return <Pagination {...props} labels={{
    navigation: tr("Постраничная навигация"), shown: tr("Показано"), of: tr("из"),
    perPage: tr("На странице"), pageSize: tr("Количество записей на странице"),
    previous: tr("Предыдущая"), next: tr("Следующая"),
  }} />;
}

export function TabButton({ active, children, onClick, disabled = false }: { active: boolean; children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return <button aria-selected={active} className={`rounded-lg px-3 py-2 text-base font-medium transition ${active ? "bg-blue-50 text-blue-700" : "text-slate-600 hover:bg-slate-50"} ${disabled ? "cursor-not-allowed opacity-50" : ""}`} disabled={disabled} onClick={onClick} role="tab" type="button">{children}</button>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  const { tr } = useTestingLanguage();
  return <label className="block min-w-0"><span className="mb-1.5 block text-xs font-medium text-slate-600">{tr(label)}</span>{children}</label>;
}

export function TimePicker({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <Field label={label}>
    <input className={inputClass} type="time" required value={value} onChange={(event) => onChange(event.target.value)} />
  </Field>;
}

export function SessionDatePicker({ label, value, min, onChange }: { label: string; value: string; min?: string; onChange: (value: string) => void }) {
  return <Field label={label}>
    <input className={inputClass} type="date" required min={min} value={value} onChange={(event) => onChange(event.target.value)} />
  </Field>;
}

export function KPI({ label, value }: { label: string; value: string }) {
  const { tr } = useTestingLanguage();
  return <div className="rounded-lg bg-white px-3 py-2"><span className="block text-xs text-slate-500">{tr(label)}</span><strong className="mt-1 block text-base text-slate-900">{value}</strong></div>;
}

export function EmptyPanel({ title, description }: { title: string; description: string }) {
  const { tr } = useTestingLanguage();
  return <div className="testing-empty-panel" role="status"><span aria-hidden="true" className="testing-empty-icon"><ClipboardList className="size-5" /></span><div><h2 className="m-0 text-xl font-semibold text-slate-900">{tr(title)}</h2><p className="mb-0 mt-1 text-xs text-slate-500">{tr(description)}</p></div></div>;
}

export function questionNumber(index: number, padded: boolean) {
  const value = String(index + 1);
  return padded ? value.padStart(3, "0") : value;
}

export function Notice({ tone, children, onClose }: { tone: "success" | "error"; children: string; onClose: () => void }) {
  const { tr } = useTestingLanguage();
  return <div className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${tone === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`} role={tone === "error" ? "alert" : "status"}><span>{tr(children)}</span><button aria-label={tr("Закрыть сообщение")} className="opacity-70 hover:opacity-100" onClick={onClose} type="button"><X className="size-4" /></button></div>;
}

export const inputClass = "h-10 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:opacity-50";
