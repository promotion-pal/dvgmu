import { useCatalog } from "@/features/certificate/use-catalog";
import { typeLabel } from "@/widgets/certificate-journal/certificate-journal.fn";
import type { CertificateOrderEntry } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import { CertificateOrderStatus as Status } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import { useCertificateRequests } from "@/features/tasks/use-certificate-requests";
import { CertificateCards, CertificatePickupSync } from "./certificate-request";
import type { MyTasksCursor } from "@fesmu/contract/tasks/service/task_service_pb";
import { PlusIcon } from "lucide-react";
import { Input } from "@/shared/ui/input";
import { useTaskAccess } from "@/features/tasks/task-access";
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { taskCallOptions, taskClient } from "@/features/tasks/api";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { readTaskFilters } from "./read-task-filters";
import { dictionaryPage, selectClass } from "./dictionary-shared";
import { TaskFilters } from "./task-filters";
import { TaskList } from "./task-list";

export default function MyTasksPage() {
  const [params, setParams] = useSearchParams();
  const access = useTaskAccess();
  const rights = access?.rights;
  const target = params.get("certificate");
  const mine = useCertificateRequests(target);
  const onIssued = (id: bigint) => {
    mine.issued(id);
    access?.retry();
  };
  const completed = params.get("tab") === "completed";
  const search = params.get("q") || "";
  const latestFirst = params.get("sort") === "latest";
  const [waiting, setWaiting] = useState<{ owner?: string; uuid: string; number: string }[]>([]);
  function withParam(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    return next;
  }
  const applicantId = useUserProvider((state) => state.user?.uuid);
  const query = params.toString();

  const loadTasks = useCallback(
    (after: MyTasksCursor | undefined, signal: AbortSignal) =>
      taskClient.listMyTasks(
        { pageSize: 20, after, completed, search, latestFirst, ...readTaskFilters(query) },
        { ...taskCallOptions, signal },
      ),
    [query, completed, search, latestFirst],
  );

  const waitForClosure = useCallback((uuid: string, number: string) => {
    setWaiting((rows) => rows.some((r) => r.owner === applicantId && r.uuid === uuid)
      ? rows
      : [...rows, { owner: applicantId, uuid, number }]);
  }, [applicantId]);
  const byNumber = useMemo(
    () => new Map(mine.orders.filter((o) => o.taskNumber).map((o) => [o.taskNumber, o])),
    [mine.orders],
  );
  const filtered = ["serviceId", "statusId", "priorityId", "createdFrom", "createdTo"].some((k) => params.has(k));
  const unlinked = mine.orders.filter((o) => !o.taskNumber);
  const closed = unlinked.filter((o) => o.status === Status.ISSUED || o.status === Status.CANCELLED);
  const catalog = useCatalog(!!target || unlinked.length > 0);
  const nameFor = (order: CertificateOrderEntry) => catalog.label(order.type) || typeLabel(order.type);
  const extra = filtered
    ? []
    : unlinked.filter(
        (o) =>
          closed.includes(o) === completed &&
          ("справка " + nameFor(o)).toLowerCase().includes(search.trim().toLowerCase()),
      );
  const failure = mine.failed && (
    <p role="alert" className="text-sm">
      Не удалось загрузить сведения о справках.{" "}
      <Button variant="outline" onClick={mine.retry}>
        Повторить
      </Button>
    </p>
  );
  if (target) {
    const order = mine.orders.find((o) => String(o.id) === target);
    return (
      <div className={dictionaryPage + " space-y-4"}>
        <Link className="text-primary underline" to={ROUTE.MY_TASKS}>
          К моим заявкам
        </Link>
        <h1 className="h1">Заявка на справку</h1>
        {failure ||
          (mine.loading ? (
            <p role="status">Загружаем заявку…</p>
          ) : order ? (
            <CertificateCards nameFor={nameFor} key={target} orders={[order]} onIssued={onIssued} target />
          ) : (
            <p>Заявка не найдена.</p>
          ))}
      </div>
    );
  }
  return (
    <div className={`${dictionaryPage} space-y-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="h1">Мои заявки</h1>
        <Button asChild size="lg" className="min-h-12">
          <Link to={ROUTE.TASKS}>
            <PlusIcon />
            Подать заявку
          </Link>
        </Button>
      </div>
      <nav aria-label="Мои заявки" className="flex flex-wrap gap-2 border-b">
        {[
          {
            value: "",
            label: "Активные",
            count:
              rights?.activeCount === undefined ? undefined : rights.activeCount + unlinked.length - closed.length,
          },
          {
            value: "completed",
            label: "Завершённые",
            count: rights?.completedCount === undefined ? undefined : rights.completedCount + closed.length,
          },
        ].map(({ value, label, count }) => (
          <Link
            key={value}
            to={{ search: withParam("tab", value).toString() }}
            aria-current={completed === !!value ? "page" : undefined}
            className="inline-flex min-h-11 items-center gap-2 border-b-2 border-transparent px-2 text-sm font-medium text-muted-foreground hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground"
          >
            {label}{" "}
            {count !== undefined && (
              <span className="rounded-full bg-muted px-2 leading-5 tabular-nums">{count}</span>
            )}
          </Link>
        ))}
      </nav>
      {waiting.filter((r) => r.owner === applicantId).map(({ uuid, number }) => (
        <CertificatePickupSync
          key={uuid}
          uuid={uuid}
          number={number}
          onClosed={() => {
            setWaiting((rows) => rows.filter((r) => r.uuid !== uuid));
            mine.synced();
          }}
        />
      ))}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setParams(withParam("q", String(new FormData(event.currentTarget).get("q") || "").trim()));
        }}
      >
        <Input
          key={search}
          type="search"
          name="q"
          maxLength={200}
          defaultValue={search}
          className="min-w-0 flex-[1_1_15rem]"
          aria-label="Название или номер заявки"
          placeholder="Название или номер заявки"
        />
        <Button type="submit" variant="outline">
          Найти
        </Button>
        {search && (
          <Button variant="ghost" type="button" onClick={() => setParams(withParam("q", ""))}>
            Очистить
          </Button>
        )}
        {!completed && (
          <select
            aria-label="Сортировка"
            className={selectClass + " max-w-full sm:w-auto"}
            value={latestFirst ? "latest" : ""}
            onChange={(event) => setParams(withParam("sort", event.target.value))}
          >
            <option value="">Сначала требующие внимания</option>
            <option value="latest">По последнему изменению</option>
          </select>
        )}
      </form>
      <details>
        <summary className="cursor-pointer py-2 font-medium">Фильтры</summary>
        <TaskFilters />
      </details>
      {failure}
      {extra.length > 0 && <CertificateCards nameFor={nameFor} orders={extra} onIssued={onIssued} />}
      <TaskList
        certificates={byNumber}
        onWaiting={completed ? undefined : waitForClosure}
        onIssued={onIssued}
        hasExtra={extra.length > 0}
        key={JSON.stringify([applicantId, query, mine.changed])}
        loadTasks={loadTasks}
        taskPath={ROUTE.MY_TASK}
        search={query}
        groupAttention={!completed && !latestFirst}
        emptyMessage={
          search || ["serviceId", "statusId", "priorityId", "createdFrom", "createdTo"].some((k) => params.has(k))
            ? "По этим фильтрам заявки не найдены."
            : completed
              ? "Завершённых заявок пока нет."
              : "Активных заявок нет. Вы можете подать новую заявку."
        }
      />
    </div>
  );
}
