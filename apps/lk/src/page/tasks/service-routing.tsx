import { useUserProvider } from "@/widgets/session";
import type { Queue } from "@fesmu/contract/tasks/entity/queue_pb";
import { newCode } from "./service-code";
import { useEffect, useState } from "react";
import { TaskToggleRow } from "@/features/tasks/task-toggle-row";
import { SearchableFilterSelect } from "@/shared/components/filter/filter-controls";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Switch } from "@/shared/ui/switch";
import { dictionaryCard, selectClass } from "./dictionary-shared";

type RouteDraft = { key: string; applicantDepartmentId: string; queueId: string; active: boolean };
const labelClass = "grid min-w-0 gap-1.5 text-sm font-medium";

function QueueSelect({
  route,
  queues,
  primary,
  onChange,
}: {
  route?: RouteDraft;
  queues: Queue[];
  primary?: boolean;
  onChange: (value: string) => void;
}) {
  const selected = queues.find((q) => q.code === route?.queueId);
  const invalid = route?.active && !!route.queueId && !selected?.active;
  return (
    <label className={labelClass}>
      {primary ? "Кто получит заявку" : "Направлять в очередь"}
      <select
        className={selectClass + " aria-invalid:border-destructive"}
        value={route?.queueId ?? ""}
        required={!primary}
        aria-invalid={invalid || undefined}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="" disabled={!primary}>
          {primary ? "Общая очередь не выбрана" : "Выберите очередь"}
        </option>
        {route?.queueId && !selected && <option value={route.queueId}>{route.queueId} (нет в справочнике)</option>}
        {queues
          .filter((q) => q.active || route?.active === false || q.code === route?.queueId)
          .map((q) => (
            <option key={q.code} value={q.code} disabled={!q.active && route?.active !== false}>
              {q.name}
              {!q.active && " (неактивна)"}
            </option>
          ))}
      </select>
      {invalid && (
        <span className="text-xs text-destructive">
          {selected ? "Очередь деактивирована." : "Очередь недоступна для этого направления."}
        </span>
      )}
    </label>
  );
}

type DepartmentOption = { value: string; label: string };

function DepartmentChoice({ name, options, onPick }: {
  name: string;
  options: DepartmentOption[];
  onPick: (name: string) => void;
}) {
  const label = name ? "Подразделение заявителя" : "Добавить правило для подразделения";
  return (
    <div className={labelClass}>
      {label}
      <SearchableFilterSelect
        label={label}
        wrap
        options={options}
        disabled={!options.length}
        emptyLabel="Выберите подразделение"
        values={name ? [name] : []}
        onChange={([id]) => { if (id) onPick(id); }}
      />
      {name && options.length > 0 && !options.some(o => o.value === name) && (
        <span className="text-sm text-destructive">Проверьте подразделение. Код не найден в справочнике MDM.</span>
      )}
    </div>
  );
}

export function ServiceRouteFields({
  routes,
  queues,
  onChange,
  confidential,
  requiredRoute,
  hasStages,
}: {
  confidential: boolean;
  hasStages: boolean;
  requiredRoute: boolean;
  routes: RouteDraft[];
  queues: Queue[];
  onChange: (value: RouteDraft[]) => void;
}) {
  const fetchOrganization = useUserProvider(state => state.fetchEmployeeOrganization);
  const [departments, setDepartments] = useState<DepartmentOption[]>();
  const [loadError, setLoadError] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetchOrganization().then(items => {
      if (!cancelled) setDepartments(items.map(d => ({ value: String(d.id), label: d.name }))
        .sort((a, b) => a.label.localeCompare(b.label, "ru")));
    }, () => { if (!cancelled) setLoadError(true); });
    return () => { cancelled = true; };
  }, [fetchOrganization]);
  const [customKey, setCustomKey] = useState("");
  const primary =
    routes.find((r) => !r.applicantDepartmentId && r.active) ?? routes.find((r) => !r.applicantDepartmentId);
  const exceptions = routes.filter((r) => r !== primary);
  const destinations = routes.filter((r) => r.active && r.queueId);
  const ambiguous = destinations.some((r) =>
    destinations.some(
      (other) => r.applicantDepartmentId === other.applicantDepartmentId && other.queueId !== r.queueId,
    ),
  );
  const update = (route: RouteDraft, patch: Partial<RouteDraft>) =>
    onChange(routes.map((r) => (r === route ? { ...r, ...patch } : r)));
  const remove = (route: RouteDraft) => onChange(routes.filter((r) => r !== route));
  function add(applicantDepartmentId: string, queueId = "") {
    onChange([...routes, { key: newCode("route-"), applicantDepartmentId, queueId, active: true }]);
  }
  return (
    <section className={dictionaryCard + " grid gap-4"} aria-labelledby="task-service-routing">
      <div className="grid gap-1">
        <h2 id="task-service-routing" className="text-xl font-semibold">
          Куда попадут заявки
        </h2>
        <p className="text-sm text-muted-foreground">
          {hasStages
            ? "Эти правила применяются, если на первом этапе включён выбор очереди по подразделению заявителя."
            : "Выберите очередь, в которую попадут новые заявки этой услуги. Если заявки обрабатывает одна служба, достаточно выбрать её очередь."}
        </p>
      </div>
      <QueueSelect
        primary
        route={primary}
        queues={queues}
        onChange={(queueId) => {
          if (!primary) add("", queueId);
          else if (queueId) update(primary, { queueId });
          else remove(primary);
        }}
      />
      {!queues.some((q) => q.active) && (
        <p className="text-sm text-muted-foreground">
          В этом направлении нет активных очередей. Создайте или включите очередь в справочнике «Очереди».
        </p>
      )}
      {primary && !primary.active && (
        <p className="text-sm font-medium">
          Общая очередь выключена. Включить её можно в дополнительных настройках.
        </p>
      )}
      {ambiguous && (
        <p role="alert" className="rounded-lg bg-muted p-3 text-sm">
          Для одних и тех же заявителей выбрано несколько очередей. Оставьте одну активную, иначе система не
          определит получателя.
        </p>
      )}
      <details className="min-w-0 border-t pt-3">
        <summary className="cursor-pointer py-1 font-medium">Дополнительные настройки</summary>
        <div className="mt-4 grid min-w-0 gap-3">
          <h3 className="font-semibold">Исключения для подразделений</h3>
          <p className="text-sm text-muted-foreground">
            Здесь можно выбрать другую очередь для сотрудников конкретного подразделения. Если в профиле указано
            несколько подразделений или ни одного, действует общая очередь.
          </p>
          {exceptions.map((route) => {
            const key = route.applicantDepartmentId;
            const department = /^([0-9]+|USER_EMPLOYEE_DEPARTMENT_.*)$/.test(key);
            return (
              <div key={route.key} className="grid min-w-0 gap-2 rounded-xl bg-muted/50 p-3">
                <div className="grid min-w-0 items-start gap-3 @min-[45rem]/page:grid-cols-2">
                  {department ? (
                    <DepartmentChoice
                      options={departments ?? []}
                      name={key}
                      onPick={(applicantDepartmentId) => update(route, { applicantDepartmentId })}
                    />
                  ) : key ? (
                    <p className="text-sm wrap-anywhere">
                      Код для интеграции
                      <br />
                      <strong>{key}</strong>
                    </p>
                  ) : (
                    <span className="text-sm font-medium">Ещё одна общая очередь</span>
                  )}
                  <QueueSelect route={route} queues={queues} onChange={(queueId) => update(route, { queueId })} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <TaskToggleRow>
                    <Switch checked={route.active} onCheckedChange={(active) => update(route, { active })} />
                    Применять это исключение
                  </TaskToggleRow>
                  <Button type="button" variant="ghost" className="text-destructive" onClick={() => remove(route)}>
                    Удалить правило
                  </Button>
                </div>
              </div>
            );
          })}
          {primary && (
            <TaskToggleRow>
              <Switch checked={primary.active} onCheckedChange={(active) => update(primary, { active })} />
              Использовать общую очередь, если нет подходящего исключения
            </TaskToggleRow>
          )}
          {loadError ? <p role="alert">Не удалось загрузить подразделения из MDM. Обновите страницу.</p>
            : !departments ? <p>Загружаем подразделения…</p>
            : !departments.length ? <p>В MDM нет подразделений.</p>
            : <DepartmentChoice options={departments} name="" onPick={(name) => add(name)} />}
          <details className="text-sm">
            <summary className="cursor-pointer py-2 text-muted-foreground">Настройки для интеграций</summary>
            <div className="grid gap-2">
              <label className={labelClass}>
                Код для интеграции
                <Input
                  placeholder="Только для внешних сервисов"
                  value={customKey}
                  onChange={(e) => setCustomKey(e.target.value)}
                />
              </label>
              <Button
                className="w-fit"
                type="button"
                variant="outline"
                disabled={!customKey.trim()}
                onClick={() => {
                  add(customKey.trim());
                  setCustomKey("");
                }}
              >
                Добавить по коду
              </Button>
            </div>
          </details>
        </div>
        {!hasStages && (
          <p className="mt-4 border-t pt-4 text-sm text-muted-foreground">
            {confidential || requiredRoute
              ? "Если очередь недоступна, заявитель не сможет отправить заявку."
              : "Если основная очередь недоступна, заявка попадёт в резервную очередь направления. Без работающей резервной очереди отправить такую заявку не получится."}
          </p>
        )}
      </details>
    </section>
  );
}
