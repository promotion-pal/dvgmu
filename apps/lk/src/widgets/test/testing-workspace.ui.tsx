import { ArchiveRestore, BarChart3, BookOpen, CalendarDays, ClipboardPlus, Building2 } from "lucide-react";
import { useTestingLanguage } from "./testing-i18n";

type WorkspaceAction = "bank" | "create" | "sessions" | "archive" | "teaching" | "analytics";

export function TestingWorkspaceActions({ active, canManageBank, canConfigureTeaching, onAction }: {
  active: WorkspaceAction; canManageBank: boolean; canConfigureTeaching?: boolean; onAction: (action: WorkspaceAction) => void;
}) {
  const { tr } = useTestingLanguage();
  const actions = [
    ...(canManageBank ? [
      { id: "bank" as const, label: "Банк тестов", icon: BookOpen },
      { id: "create" as const, label: "Создать тест", icon: ClipboardPlus },
    ] : []),
    ...(canConfigureTeaching ? [{ id: "teaching" as const, label: "Кафедры и дисциплины", icon: Building2 }] : []),
    { id: "sessions" as const, label: "Сессии", icon: CalendarDays },
    ...(canConfigureTeaching ? [{ id: "analytics" as const, label: "Аналитика", icon: BarChart3 }] : []),
    ...(canManageBank ? [{ id: "archive" as const, label: "Архив", icon: ArchiveRestore }] : []),
  ];
  return <nav aria-label={tr("Действия с тестированием")} className="testing-actions">
    {actions.map(({ id, label, icon: Icon }) => <button key={id} type="button" className="testing-action"
      aria-current={active === id ? "page" : undefined} onClick={() => onAction(id)}>
      <Icon aria-hidden="true" className="size-5" />{tr(label)}
    </button>)}
  </nav>;
}

export function TestingSteps({ steps, current }: { steps: string[]; current: number }) {
  const { tr } = useTestingLanguage();
  return <ol className="testing-step-list" aria-label={tr("Шаги")}>
    {steps.map((step, index) => <li key={step} aria-current={current === index ? "step" : undefined}>{index + 1}. {tr(step)}</li>)}
  </ol>;
}
