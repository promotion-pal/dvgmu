import { ChevronDown } from "lucide-react";
import { Card } from "@/shared/ui/card";
import { testStatements } from "./test.demo.data";

export function TestingResults() {
  return <details className="overflow-hidden rounded-xl border border-slate-200 bg-white">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 sm:p-5">
      <span><strong className="block text-base font-semibold text-slate-900">Результаты тестирования</strong><span className="mt-1 block text-xs text-slate-500">5 семестр · Социальная работа</span></span>
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-slate-400 transition-transform open:rotate-180" />
    </summary>
    <div className="grid gap-3 border-t border-slate-100 p-3 xl:grid-cols-2 sm:p-4">
      {testStatements.map((statement) => <Card key={statement.title} className="min-w-0 overflow-hidden p-0">
        <div className="border-b border-slate-100 p-4"><h3 className="m-0 text-sm font-semibold text-slate-900">{statement.title}</h3><p className="mb-0 mt-1 text-xs text-slate-500">{statement.source} · группа 57301</p><div className="mt-3 flex flex-wrap gap-2"><span className="rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-800">Верных: {statement.averageCorrect}</span><span className="rounded-lg bg-violet-50 px-2.5 py-1.5 text-xs font-semibold text-violet-800">Средний балл: {statement.averageGrade}</span></div><p className="mb-0 mt-2 text-xs leading-5 text-slate-600">{statement.distribution}</p></div>
        <div className="space-y-2 p-3 md:hidden">{statement.students.map(([name, correct, grade, rank]) => <div key={name} className="rounded-xl bg-slate-50 p-3"><div className="flex items-start justify-between gap-2"><strong className="text-sm font-medium text-slate-800">{name}</strong><span className={`shrink-0 rounded-full px-2 py-1 text-xs font-medium ${grade === "Отлично" ? "bg-emerald-50 text-emerald-700" : grade === "Удовлетворительно" ? "bg-amber-50 text-amber-800" : "bg-rose-50 text-rose-700"}`}>{grade}</span></div><div className="mt-2 flex gap-4 text-xs text-slate-500"><span>Верных: <strong className="text-slate-700">{correct}</strong></span><span>Место: <strong className="text-slate-700">{rank}</strong></span></div></div>)}</div>
        <div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[560px] text-left text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-2.5 font-medium">Студент</th><th className="px-3 py-2.5 font-medium">Верных</th><th className="px-3 py-2.5 font-medium">Оценка</th><th className="px-3 py-2.5 font-medium">Место</th></tr></thead><tbody>{statement.students.map(([name, correct, grade, rank]) => <tr key={name} className="border-t border-slate-100"><td className="px-4 py-2.5 font-medium text-slate-800">{name}</td><td className="px-3 py-2.5">{correct}</td><td className="px-3 py-2.5"><span className={`rounded-full px-2 py-1 text-xs font-medium ${grade === "Отлично" ? "bg-emerald-50 text-emerald-700" : grade === "Удовлетворительно" ? "bg-amber-50 text-amber-800" : "bg-rose-50 text-rose-700"}`}>{grade}</span></td><td className="px-3 py-2.5 text-slate-600">{rank}</td></tr>)}</tbody></table></div>
      </Card>)}
    </div>
  </details>;
}

