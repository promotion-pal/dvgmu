import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, RefreshCw } from "lucide-react";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { useCan } from "@/features/access";
import { useUserProvider } from "@/features/provider/user.provider";
import { useTaskAccess } from "@/features/tasks/task-access";
import { ROUTE } from "@/shared/config/path";
import { PermissionSection } from "@/shared/config/permissions";
import { useNavigation } from "@/widgets/layout/navigation";
import { collectHighlights } from "./highlights";
import { updateLoaders } from "./section-updates";

type Result = Awaited<ReturnType<typeof collectHighlights>>;

const COLLAPSED_SECTION_LIMIT = 2;

export function HomeHighlights() {
  const { favorites, role } = useNavigation();
  const user = useUserProvider(state => state.user);
  const student = user?.roles.includes(UserRole.STUDENT);
  const canExecute = useTaskAccess()?.rights?.canExecute;
  const reviewHalls = useCan(PermissionSection.HALLS);
  const infrastructure = useCan(PermissionSection.INFRASTRUCTURE);
  const catalog = useCan(PermissionSection.SCHEDULE_CATALOG);
  const sections = favorites.filter(({ url }) => {
    if (url === ROUTE.FACILITIES || url === ROUTE.USER.INFRASTRUCTURE) return infrastructure || catalog;
    if (url === ROUTE.MY.CERTIFICATE) return student;
    return true;
  });
  const request = JSON.stringify({
    account: user?.uuid || String(user?.mdmId), role, reviewHalls, student, canExecute,
    favorites: sections.map(item => item.url),
  });
  const [expanded, setExpanded] = useState(false);
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<{ request: string; version: number; result: Result }>();
  useEffect(() => {
    if (!sections.length) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const { favorites, ...access } = JSON.parse(request);
    const loaders = updateLoaders(AbortSignal.any([signal, AbortSignal.timeout(8000)]), access);
    collectHighlights(favorites, loaders).then(result => {
      if (!signal.aborted) setState({ request, version, result });
    });
    return () => controller.abort();
  }, [request, version, sections.length]);

  if (!sections.length) return null;

  const result = state?.request === request ? state.result : undefined;
  const loading = !result || state?.version !== version;
  return (
    <section aria-label="Важное" aria-busy={loading}>
      <div className="overview-heading">
        <h2>Важное</h2>
        <button className="portal-link" disabled={loading} onClick={() => setVersion(v => v + 1)}>
          <RefreshCw className={loading ? "motion-safe:animate-spin" : undefined} /> Обновить
        </button>
      </div>
      {!result && <p role="status" className="text-muted-foreground">Проверяем разделы…</p>}
      {result && !result.items.length && !result.failed.length && (
        <p className="text-muted-foreground">Пока нет важных обновлений.</p>
      )}
      <div className="divide-y">
        {result?.items.slice(0, expanded ? undefined : COLLAPSED_SECTION_LIMIT).map(item => {
          const section = sections.find(s => s.url === item.source);
          if (!section) return null;
          return (
            <div key={item.source} className="py-1">
              <Link to={item.to ?? item.source}
                className="portal-action-row grid min-w-0 grid-cols-[auto_1fr_auto] items-center gap-3 rounded-xl px-2 py-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-muted text-brand">
                  <section.icon className="size-5" />
                </span>
                <span className="grid min-w-0 gap-1 wrap-anywhere">
                  <span className="text-sm font-medium text-brand">{item.source === ROUTE.STUDY.SCHEDULE_HALL ? "Лекционные залы" : section.title}</span>
                  <strong className="font-semibold">{item.title}</strong>
                  {item.detail && <span className="text-sm text-muted-foreground">{item.detail}</span>}
                </span>
                <ChevronRight className="size-4 text-brand" />
                {item.counts && (
                  <span className="col-span-full grid grid-cols-3 gap-1 rounded-2xl bg-muted py-3 text-center">
                    {Object.entries(item.counts).map(([label, count]) => (
                      <span key={label} className="grid content-start gap-1">
                        <strong className="text-xl font-semibold text-brand tabular-nums">{count}</strong>
                        <span className="text-xs text-muted-foreground wrap-anywhere">{label}</span>
                      </span>
                    ))}
                  </span>
                )}
              </Link>
              {!!item.links?.length && (
                <div className="mx-2 mb-2 divide-y rounded-2xl bg-muted">
                  {item.linkHeading && <p className="px-3 py-2 text-sm font-medium">{item.linkHeading}</p>}
                  {item.links.map(link => (
                    <Link key={link.to} to={link.to}
                      className="portal-action-row flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl px-3 py-2 text-sm">
                      <span className="min-w-0 flex-[1_1_10rem] font-medium wrap-anywhere">{link.title}</span>
                      <span className="text-muted-foreground tabular-nums">{link.detail}</span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {result && result.items.length > COLLAPSED_SECTION_LIMIT && (
        <button className="portal-link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Свернуть" : "Показать все разделы · " + result.items.length}
        </button>
      )}
      {!!result?.failed.length && (
        <p role="status" className="mt-2 text-sm text-muted-foreground">
          Не удалось обновить {result.failed.map(url => "«" + sections.find(s => s.url === url)?.title + "»").join(", ")}.
        </p>
      )}
    </section>
  );
}
