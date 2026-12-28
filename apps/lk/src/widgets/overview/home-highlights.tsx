import { useEffect, useState, type ComponentType } from "react";
import { Link } from "react-router";
import { ChevronRight, RefreshCw } from "lucide-react";
import { ChangeStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { CertificateOrderStatus } from "@fesmu/contract/tasks/service/certificate_service_pb";
import { ROUTER } from "@/shared/config/path";
import { certificateClient } from "@/features/certificate/certificate.fn";
import { taskClient, taskCallOptions } from "@/features/tasks/api";
import { schedulaClient } from "@/widgets/schedula/schedula.api";
import { listStudentSessions } from "@/widgets/test";
import { sessionWindowState, studentSessionShouldDisplay } from "@/widgets/test/testing.utils";

type Section = { title: string; href: string; icon: ComponentType<{ className?: string }> };
type Update = { title: string; detail?: string; to?: string; urgent?: boolean };
type Item = Update & { source: string };
type Result = { items: Item[]; failed: string[] };
const LIMIT = 2;

async function updateFor(section: Section): Promise<Update | undefined> {
  if (section.href === ROUTER.SCHEDULA_PLANNER) {
    const access = await schedulaClient.scheduleFetch({ personal: true, capabilitiesOnly: true });
    if (access.canReviewChanges && access.canEdit) {
      const queue = await schedulaClient.changeQueueFetch({ status: ChangeStatus.PENDING, requestingDepartmentId: 0 });
      if (queue.changes.length) return { title: "Согласуйте переносы занятий", detail: "На рассмотрении — " + queue.changes.length + (queue.hasMore ? "+" : ""), to: ROUTER.SCHEDULA_PLANNER + "?tab=transfers" };
      return { title: "Нет переносов на согласовании" };
    }
    return { title: "Расписание актуально", detail: "Нет ожидающих изменений" };
  }
  if (section.href === ROUTER.DEAN_CERTIFICATES) {
    const { orders } = await certificateClient.certificateFetch({ status: CertificateOrderStatus.ORDERED, taskNumber: "" });
    return orders.length ? { title: "Подготовьте справки", detail: "Новых заказов — " + orders.length } : { title: "Новых заказов на справки нет" };
  }
  if (section.href === ROUTER.MY_DOCUMENT_REQUESTS) {
    const { orders } = await certificateClient.certificateMyFetch({});
    const order = orders.find(item => item.status === CertificateOrderStatus.ORDERED || item.status === CertificateOrderStatus.READY);
    return order ? { title: order.serviceName || "Заявка на справку", detail: order.status === CertificateOrderStatus.READY ? "Справка готова" : "Заказ принят", to: ROUTER.MY_DOCUMENT_REQUESTS } : { title: "Нет активных заказов на справки" };
  }
  if (section.href === ROUTER.MY_TASKS || section.href === ROUTER.TASKS) {
    const { tasks } = await taskClient.listMyTasks({ pageSize: 1, completed: false, search: "", latestFirst: true }, taskCallOptions);
    const item = tasks[0];
    return item ? { title: item.title, detail: ["№ " + item.number, item.statusName].filter(Boolean).join(" · "), to: ROUTER.MY_TASKS } : { title: "Нет активных заявок" };
  }
  if (section.href.startsWith(ROUTER.TESTING)) {
    const sessions = (await listStudentSessions()).filter(item => studentSessionShouldDisplay(item)).flatMap(item => item.session ? [item.session] : []);
    const open = sessions.filter(session => sessionWindowState(session) === "open")[0];
    return open ? { title: open.testTitle, detail: "Тест доступен для прохождения", urgent: true } : { title: "Нет открытых тестов" };
  }
  return undefined;
}

export function HomeHighlights({ sections }: { sections: Section[] }) {
  const [expanded, setExpanded] = useState(false);
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<{ version: number; result: Result }>();
  const key = sections.map(section => section.href).join("|");
  useEffect(() => {
    if (!sections.length) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    Promise.all(sections.map(async section => {
      try { return { source: section.href, value: await updateFor(section) }; }
      catch { return { source: section.href, error: true as const }; }
    })).then(rows => {
      if (controller.signal.aborted) return;
      const items = rows.flatMap(row => "value" in row && row.value ? [{ ...row.value, source: row.source }] : []);
      const failed = rows.flatMap(row => "error" in row ? [row.source] : []);
      items.sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent));
      setState({ version, result: { items, failed } });
    }).finally(() => window.clearTimeout(timeout));
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [key, sections, version]);
  if (!sections.length) return null;
  const result = state?.version === version ? state.result : undefined;
  const loading = !result;
  return <section aria-label="Важное" aria-busy={loading}>
    <div className="home-section-heading"><h2>Важное</h2><button className="home-portal-link" disabled={loading} onClick={() => setVersion(value => value + 1)}><RefreshCw className={loading ? "motion-safe:animate-spin" : undefined} />Обновить</button></div>
    {!result && <p className="home-empty" role="status">Проверяем разделы…</p>}
    {result && !result.items.length && !result.failed.length && <p className="home-empty">Пока нет важных обновлений.</p>}
    <div className="divide-y">{result?.items.slice(0, expanded ? undefined : LIMIT).map(item => {
      const section = sections.find(candidate => candidate.href === item.source);
      if (!section) return null;
      const Icon = section.icon;
      return <Link key={item.source} to={item.to ?? item.source} className="home-highlight-row">
        <span className="home-highlight-icon"><Icon aria-hidden="true" /></span>
        <span className="home-highlight-copy"><span>{section.title}</span><strong>{item.title}</strong>{item.detail && <small>{item.detail}</small>}</span>
        <ChevronRight className="home-highlight-arrow" aria-hidden="true" />
      </Link>;
    })}</div>
    {!!result && result.items.length > LIMIT && <button className="home-portal-link" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? "Свернуть" : "Показать все разделы · " + result.items.length}</button>}
    {!!result?.failed.length && <p className="home-empty">Не удалось обновить некоторые разделы.</p>}
  </section>;
}
