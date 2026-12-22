import { useContext, useEffect, useState } from "react";
import { Search } from "lucide-react";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import type { Direction } from "@fesmu/contract/tasks/entity/direction_pb";
import type { Service } from "@fesmu/contract/tasks/entity/service_pb";
import { Code, ConnectError } from "@connectrpc/connect";
import { Link, useSearchParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { listRequestServices, listTaskDirections } from "@/features/tasks/api";
import {
  clearPendingTask,
  pendingTaskKey,
  readPendingTask,
  savePendingTask,
  type TaskSubmission,
} from "@/features/tasks/pending-task-submission";
import { TaskRoomPicker } from "./tasks/task-room-picker";
import { TaskRequestDialog } from "@/features/tasks/task-request-dialog";
import { QuickTaskDraftContext, quickTaskParam } from "@/features/tasks/quick-task-draft";
import { CommonControlState, CommonError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { CommonFilterSelect } from "@/shared/components/filter";
import { dictionaryPage, DictionaryHeading } from "./tasks/dictionary-shared";

type CatalogGroup = { direction: Direction; services: Service[] };
type CatalogState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; groups: CatalogGroup[]; room?: { id: string; name: string } };

function byCatalogOrder(a: Direction | Service, b: Direction | Service) {
  return a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "ru");
}

async function loadCatalog(signal: AbortSignal, roomId: string) {
  const [directions, { services, room }] = await Promise.all([
    listTaskDirections(signal),
    listRequestServices(signal, roomId),
  ]);
  const groups = directions
    .filter(({ active }) => active)
    .sort(byCatalogOrder)
    .map((direction): CatalogGroup => ({ direction, services: [] }));
  const byDirection = new Map(groups.map((group) => [group.direction.id, group.services]));
  for (const service of services.filter(({ active }) => active).sort(byCatalogOrder)) {
    byDirection.get(service.directionId)?.push(service);
  }
  return { groups: groups.filter(({ services }) => services.length > 0), room };
}

export default function TasksPage() {
  const [params] = useSearchParams();
  const roomId = params.get("roomId") ?? "";
  return <TasksCatalog key={roomId} roomId={roomId} quick={params.has(quickTaskParam)} />;
}

function TasksCatalog({ roomId, quick }: { roomId: string; quick: boolean }) {
  const [state, setState] = useState<CatalogState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const [directionId, setDirectionId] = useState("");
  const [pendingRequests, setPendingRequests] = useState(() => new Map<string, TaskSubmission>());
  const applicantId = useUserProvider((state) => state.user?.uuid);
  const isStudent = useUserProvider((state) => state.user?.roles.includes(UserRole.STUDENT));
  const showCertificates = isStudent && !roomId;
  const draft = useContext(QuickTaskDraftContext);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    loadCatalog(signal, roomId).then(
      (catalog) => {
        if (!signal.aborted) setState({ status: "ready", ...catalog });
      },
      (error: unknown) => {
        if (signal.aborted) return;
        const { code } = ConnectError.from(error);
        const message = roomId && (code === Code.NotFound || code === Code.InvalidArgument)
          ? "Помещение по этой ссылке не найдено или недоступно."
          : "Попробуйте обновить список услуг.";
        setState({ status: "error", message });
      },
    );

    return () => controller.abort();
  }, [attempt, roomId]);

  const groups = state.status === "ready" ? state.groups : [];
  const query = search.trim().toLocaleLowerCase("ru");
  const results = groups
    .filter(({ direction }) => !directionId || String(direction.id) === directionId)
    .map(({ direction, services }) => ({
      direction,
      services: services.filter(({ name, registrationOnly }) =>
        (!quick || !registrationOnly) && name.toLocaleLowerCase("ru").includes(query),
      ),
    }))
    .filter(({ services }) => services.length > 0);
  const count = results.reduce((total, { services }) => total + services.length, 0);

  function retry() {
    setState({ status: "loading" });
    setAttempt((previous) => previous + 1);
  }

  function getPendingRequest(serviceId: bigint) {
    const storageKey = pendingTaskKey(applicantId, serviceId, roomId);
    return pendingRequests.get(storageKey ?? String(serviceId)) ?? readPendingTask(storageKey, serviceId);
  }

  function rememberRequest(request: TaskSubmission) {
    const storageKey = pendingTaskKey(applicantId, request.task.serviceId, request.task.roomId);
    const key = storageKey ?? String(request.task.serviceId);
    setPendingRequests((previous) => new Map(previous).set(key, request));
    savePendingTask(storageKey, request);
  }

  function forgetRequest(request: TaskSubmission) {
    const storageKey = pendingTaskKey(applicantId, request.task.serviceId, request.task.roomId);
    const key = storageKey ?? String(request.task.serviceId);
    setPendingRequests((previous) => {
      if (previous.get(key)?.task.idempotencyKey !== request.task.idempotencyKey) return previous;
      const next = new Map(previous);
      next.delete(key);
      return next;
    });
    clearPendingTask(storageKey, request);
  }

  return (
    <div className={dictionaryPage}>
      <DictionaryHeading
        title={quick ? "Подача заявки" : "Заявки"}
        description={roomId ? "Услуги, доступные в выбранном помещении" : "Выберите университетскую услугу, чтобы подать заявку"}
        action={<div className="flex min-w-0 flex-wrap gap-2">
          <TaskRoomPicker hasRoom={Boolean(roomId)} />
          {roomId && (
            <Button asChild variant="outline">
              <Link to={{ pathname: ROUTE.TASKS, search: quick ? `?${quickTaskParam}=1` : "" }}>Общий каталог</Link>
            </Button>
          )}
          <Button asChild variant="outline"><Link to={ROUTE.MY_TASKS}>Мои заявки</Link></Button>
          {showCertificates && (
            <Button asChild><Link to={ROUTE.MY.CERTIFICATE}>Заказать справку</Link></Button>
          )}
        </div>}
      />

      <section
        className="space-y-4"
        aria-labelledby="tasks-catalog-title"
      >
        <h2 id="tasks-catalog-title" className="text-xl font-semibold tracking-tight">
          {state.status === "ready" && state.room ? state.room.name : "Каталог услуг"}
        </h2>
        <CommonControlState
          isLoading={state.status === "loading"}
          isError={state.status === "error"}
          isEmpty={false}
          styleWrapper="min-h-0"
          loading={
            <p className="text-muted-foreground">Загружаем услуги…</p>
          }
          error={
            <CommonError
              title="Не удалось загрузить услуги"
              description={state.status === "error" ? state.message : undefined}
              onRetry={retry}
            />
          }
        >
          {state.status === "ready" && groups.length === 0 && (
            <p role="status" className="text-muted-foreground">
              {showCertificates ? "Справки оформляются в личном кабинете. Других доступных услуг пока нет." : "Нет доступных услуг."}
            </p>
          )}
          {state.status === "ready" && groups.length > 0 && (
            <div className="grid gap-4">
              <div className="portal-pair items-end rounded-2xl bg-muted p-4">
                <label className="grid min-w-0 gap-1 text-sm font-medium text-muted-foreground">
                  Поиск по названию услуги
                  <span className="relative">
                    <Search aria-hidden className="pointer-events-none absolute start-4 top-1/2 size-4 -translate-y-1/2 text-brand" />
                    <Input type="search" className="rounded-full bg-background ps-10 pe-4 font-normal text-foreground"
                      value={search} onChange={(event) => setSearch(event.target.value)} />
                  </span>
                </label>
                <CommonFilterSelect
                  label="Направление"
                  className="portal-filters [&_button]:h-auto [&_button]:w-full [&_button]:min-w-0"
                  value={directionId || undefined}
                  onChange={value => setDirectionId(value ?? "")}
                  allLabel="Все направления"
                  options={groups.map(({ direction }) => ({ label: direction.name, value: String(direction.id) }))}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p role="status" className="text-sm text-muted-foreground">
                  {count > 0 ? `Найдено услуг · ${count}` : query || directionId ? "Услуги не найдены." : "Нет доступных услуг."}
                </p>
                {(search || directionId) && (
                  <Button variant="ghost" onClick={() => { setSearch(""); setDirectionId(""); }}>Сбросить</Button>
                )}
              </div>
              {results.map(({ direction, services }) => (
                <div key={String(direction.id)}>
                  <h3 className="wrap-anywhere text-lg font-semibold tracking-tight">{direction.name}</h3>
                  <ul className="portal-pair mt-3">
                    {services.map((service) => (
                      <li
                        key={String(service.id)}
                        className="portal-action-card flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4 transition-colors"
                      >
                        <span className="min-w-0 flex-[1_1_12rem] wrap-anywhere font-medium">{service.name}</span>
                        <TaskRequestDialog
                          key={applicantId}
                          service={service}
                          room={state.room}
                          draft={quick ? draft : undefined}
                          getPendingRequest={getPendingRequest}
                          rememberRequest={rememberRequest}
                          forgetRequest={forgetRequest}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </CommonControlState>
      </section>
    </div>
  );
}
