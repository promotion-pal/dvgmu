import { Archive, BarChart3, BookOpen, ClipboardPlus, UsersRound } from "lucide-react";
import { useTestingLanguage } from "./testing-i18n";
import { TestType } from "./test.api";
import type { TestCategory } from "./testing.types";

type WorkspaceAction = "bank" | "create" | "assign" | "results" | "archive";

export function TestingWorkspaceActions({ active, canManageBank, onAction }: {
  active: WorkspaceAction; canManageBank: boolean; onAction: (action: WorkspaceAction) => void;
}) {
  const { tr } = useTestingLanguage();
  const actions = [
    ...(canManageBank ? [
      { id: "bank" as const, label: "Мои тесты", icon: BookOpen },
      { id: "create" as const, label: "Создать тест", icon: ClipboardPlus },
      { id: "assign" as const, label: "Назначить студентам", icon: UsersRound },
    ] : []),
    { id: "results" as const, label: "Результаты", icon: BarChart3 },
    ...(canManageBank ? [{ id: "archive" as const, label: "Архив", icon: Archive }] : []),
  ];
  return <nav aria-label={tr("Действия с тестированием")} className="testing-actions">
    {actions.map(({ id, label, icon: Icon }) => <button key={id} type="button" className="testing-action"
      aria-current={active === id ? "page" : undefined} onClick={() => onAction(id)}>
      <Icon aria-hidden="true" className="size-5" />{tr(label)}
    </button>)}
  </nav>;
}

export function TestingTypePicker({ current, exam, category, onSelect, onCancel }: {
  current: boolean; exam: boolean; category: "all" | "current" | "exam" | "gia";
  onSelect: (category: TestCategory) => void; onCancel: () => void;
}) {
  const { tr } = useTestingLanguage();
  const types = [
    ...(current && (category === "all" || category === "current") ? [{ type: TestType.CURRENT, label: "Текущий контроль" }] : []),
    ...(exam && (category === "all" || category === "exam") ? [{ type: TestType.PRE_EXAM, label: "Предэкзаменационное тестирование" }] : []),
    ...(exam && (category === "all" || category === "gia") ? [{ type: TestType.GIA, label: "ГИА" }] : []),
  ];
  return <section className="testing-panel space-y-4" aria-label={tr("Выбор вида тестирования")}>
    <h2 className="m-0 text-lg font-semibold">{tr("Выберите вид тестирования")}</h2>
    <div className="testing-actions">{types.map(({ type, label }) => <button type="button" className="testing-action" key={type}
      onClick={() => onSelect({ type })}>{tr(label)}</button>)}</div>
    <button type="button" className="testing-action" onClick={onCancel}>{tr("Отмена")}</button>
  </section>;
}

export function TestingSteps({ steps, current }: { steps: string[]; current: number }) {
  const { tr } = useTestingLanguage();
  return <ol className="testing-step-list" aria-label={tr("Шаги")}>
    {steps.map((step, index) => <li key={step} aria-current={current === index ? "step" : undefined}>{index + 1}. {tr(step)}</li>)}
  </ol>;
}
