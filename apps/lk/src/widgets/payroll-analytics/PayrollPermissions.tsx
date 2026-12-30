import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { Plus, RefreshCw, ShieldCheck } from "lucide-react";
import type { ProtectedAccess, ProtectedGroup, ProtectedResult } from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { useUserProvider } from "@/widgets/session";
import { usePayrollAccess } from "@/features/salaria/payroll-access";
import { payrollClient, payrollDenied, usePayrollRequest } from "@/features/salaria/payroll-api";
import { CommonControlState, CommonError, CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";
import { PayrollPage } from "./PayrollPage";
import { Picker } from "./Picker";
import {
  activeAssignment, benefits, changeKind, permissionNames, personalRights, sameRight, scopeNames, type Assignment, type Right,
} from "./protected-access";
import c from "./analytics.module.css";

type Directory = {
  scope: string;
  data: ProtectedAccess;
  people: Record<string, string>;
  units: Record<string, string>;
};
type Edit = { group?: ProtectedGroup; individual: boolean; revoke?: boolean };
type Submit = (request: (signal: AbortSignal) => Promise<ProtectedResult>) => void;

const timestamp = (value: string) => new Date(value).toLocaleString("ru-RU");
const term = (group: Assignment) => group.expiresAt ? "До " + timestamp(group.expiresAt) : "Бессрочно";
const title = (group: Assignment) => {
  if (!group.individual || group.name === "Личное исключение") return group.name;
  return "Личное исключение · " + group.name;
};
const rightName = (dir: Directory, right: Right) =>
  [permissionNames[right.permission], right.unitId && dir.units[right.unitId]].filter(Boolean).join(" · ");

function Summary({ dir, group }: { dir: Directory; group: Assignment }) {
  return (
    <div className="grid gap-1 wrap-anywhere">
      <strong>{title(group)}</strong>
      <p>{group.members.map((id) => dir.people[id] ?? "Профиль недоступен").join(", ")}</p>
      <ul className="max-h-44 overflow-y-auto text-muted-foreground">
        {group.rights.map((right) => <li key={right.permission + "/" + right.unitId}>{rightName(dir, right)}</li>)}
      </ul>
      <p className={c.note}>{term(group)}</p>
    </div>
  );
}

function Editor({ dir, edit, submit, busy }: { dir: Directory; edit: Edit; submit: Submit; busy: boolean }) {
  const { group, individual, revoke } = edit;
  const { scope, data, people } = dir;
  const [name, setName] = useState(group?.name ?? "");
  const [members, setMembers] = useState(group?.members ?? []);
  const [rights, setRights] = useState<Right[]>(group?.rights ?? []);
  const [expiresAt, setExpiresAt] = useState(group?.expiresAt ?? "");
  const [reason, setReason] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const draft: Assignment = {
    id: group?.id ?? "", name: individual ? group?.name || "Личное исключение" : name.trim(),
    individual, members: revoke ? [] : members, rights: revoke ? [] : rights, expiresAt,
  };
  const kind = revoke ? "reduce" : changeKind(group, draft);
  const own = benefits(data.actorId, group, draft);
  const problem = kind === "mixed" ? "Сначала отзовите лишние права или участников. Расширение отправьте отдельной заявкой."
    : kind === "extend" && own ? "Расширение собственных прав запрещено."
    : !revoke && (!members.length || !rights.length) ? "Выберите участников и права. Полный отзыв доступен отдельно."
    : "";
  function save(event: FormEvent) {
    event.preventDefault();
    if (busy || problem || kind === "same" || !draft.name || !reason.trim()) return;
    submit((signal) => payrollClient.protectedAccessSave({
      scope, expectedRevision: data.revision, group: draft, reason: reason.trim(),
    }, { signal }));
  }
  function toggle(permission: string, unitId = "") {
    const right = { permission, unitId };
    const checked = rights.some((r) => sameRight(r, right));
    return (
      <label className="portal-action-row flex min-h-11 cursor-pointer items-start gap-2 rounded-xl p-2" aria-disabled={busy}>
        <input type="checkbox" className="mt-1" checked={checked} onChange={() =>
          setRights(checked ? rights.filter((r) => !sameRight(r, right)) : [...rights, right])} />
        {permissionNames[permission]}
      </label>
    );
  }
  const expiry = new Date(expiresAt);
  const local = expiresAt ? new Date(expiry.valueOf() - expiry.getTimezoneOffset() * 60000).toISOString().slice(0, 19) : "";
  return (
    <form className="grid gap-4" onSubmit={save} autoComplete="off">
      <fieldset disabled={busy} className="grid min-w-0 gap-4">
        {revoke && group ? (
          <>
            <Summary dir={dir} group={group} />
            <p className={c.notice}>Отзыв действует сразу для всех участников этого назначения. Другие основания доступа сохраняются.</p>
          </>
        ) : (
          <>
            {!individual && <label>Название группы
              <Input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
            </label>}
            <fieldset className="grid min-w-0 gap-2">
              <legend className="mb-1 font-medium">{individual ? "Сотрудник" : "Участники · " + members.length}</legend>
              <Input type="search" aria-label="Поиск сотрудника" value={search} placeholder="Поиск сотрудника"
                onChange={(e) => setSearch(e.target.value)} />
              <div className="max-h-36 overflow-y-auto rounded-lg border p-2">
                {Object.entries(people).filter(([id, label]) => (id !== data.actorId || members.includes(id)) &&
                  label.toLowerCase().includes(search.trim().toLowerCase())).map(([id, label]) => (
                  <label key={id} className="portal-action-row flex min-h-11 cursor-pointer items-start gap-2 rounded-xl p-2" aria-disabled={busy}>
                    <input type={individual ? "radio" : "checkbox"} className="mt-1" name="member"
                      checked={members.includes(id)} onChange={(e) => setMembers(individual ? [id]
                        : e.target.checked ? [...members, id] : members.filter((v) => v !== id))} />
                    {label}
                  </label>
                ))}
              </div>
              {members.length > 0 && <p className={c.note}>{members.map((id) => people[id]).join(", ")}</p>}
            </fieldset>
            <div className="grid min-w-0 gap-2">
              {scope === "analytics" && toggle("university_summary")}
              <Input type="search" placeholder="Поиск подразделения" aria-label="Поиск подразделения"
                value={filter} onChange={(e) => setFilter(e.target.value)} />
              <div className="grid max-h-60 gap-2 overflow-y-auto sm:grid-cols-2">
                {data.units.filter((unit) => unit.name.toLowerCase().includes(filter.trim().toLowerCase())).map((unit) => (
                  <fieldset key={unit.id} className="min-w-0 rounded-lg border px-3 py-1">
                    <legend className="px-1 font-medium">{unit.name}</legend>
                    {scope === "analytics"
                      ? <>{toggle("unit_summary", unit.id)}{toggle("unit_detail", unit.id)}</>
                      : toggle(scope, unit.id)}
                  </fieldset>
                ))}
              </div>
              <p className={c.note}>Выбрано прав · {rights.length}</p>
            </div>
            <label>Срок действия по местному времени
              <Input type="datetime-local" step="1" value={local} onChange={(e) =>
                setExpiresAt(e.target.value ? new Date(e.target.value).toISOString() : "")} />
              <span className={c.note}>Оставьте поле пустым для бессрочного назначения.</span>
            </label>
          </>
        )}
        <label>Основание
          <Textarea required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
            placeholder="Номер распоряжения или служебная причина без финансовых данных" />
        </label>
        {problem && <p className={c.note}>{problem}</p>}
        <Button type="submit" variant={kind === "reduce" ? "destructive" : "default"}
          disabled={!!problem || kind === "same" || !draft.name || !reason.trim()}>
          {kind === "reduce" ? "Отозвать сейчас" : kind === "rename" ? "Сохранить название" : "Отправить на согласование"}
        </Button>
      </fieldset>
    </form>
  );
}

const actions: Record<string, string> = {
  proposed: "Отправлено на согласование", approved: "Подтверждено", rejected: "Отклонено", revoked: "Отозвано", updated: "Изменено",
};

function Proposals({ dir, busy, submit }: { dir: Directory; busy: boolean; submit: Submit }) {
  const { data, scope, people } = dir;
  if (!data.pending.length) return <p>Заявок на согласование нет.</p>;
  return data.pending.map((proposal) => {
    const { change, author, id } = proposal;
    const after = change?.group;
    if (!after) return null;
    const before = data.groups.find((g) => g.id === after.id);
    const stale = change.expectedRevision !== data.revision;
    const self = author === data.actorId || benefits(data.actorId, before, after);
    const decide = (approve: boolean) => submit((signal) =>
      payrollClient.protectedAccessDecide({ id, scope, approve }, { signal }));
    return (
      <article key={id} className="portal-action-card grid min-w-0 gap-3 rounded-xl border p-4" aria-disabled={busy}>
        <p>{people[author] ?? author} · {timestamp(proposal.createdAt)}</p>
        <p className="wrap-anywhere">{change.reason}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><p className={c.note}>Сейчас</p>
            {before ? <Summary dir={dir} group={before} /> : <p>Новое назначение</p>}
          </div>
          <div><p className={c.note}>После подтверждения</p><Summary dir={dir} group={after} /></div>
        </div>
        {stale ? <p className={c.notice}>Права изменились. Требуется новая заявка.</p>
          : self && <p className={c.note}>Заявку может подтвердить другой управляющий, если его собственные права не расширяются.</p>}
        <div className={c.actions}>
          <Button disabled={busy || self || stale} onClick={() => decide(true)}>Подтвердить</Button>
          <Button disabled={busy} variant="outline" onClick={() => decide(false)}>Отклонить</Button>
        </div>
      </article>
    );
  });
}

function employeeNames(data: ProtectedAccess) {
  const names = new Set<string>();
  const repeated = new Set<string>();
  for (const { name } of data.profiles) {
    if (names.has(name)) repeated.add(name);
    names.add(name);
  }
  return Object.fromEntries(data.profiles.map(({ profileId, name }) =>
    [profileId, repeated.has(name) ? name + " · " + profileId : name]));
}

function AccessDirectory({ scope }: { scope: string }) {
  const access = usePayrollAccess();
  const [view, setView] = useState("groups");
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<Edit>();
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [now, setNow] = useState(Date.now);
  const active = useRef<AbortController | null>(null);
  const load = useCallback((signal: AbortSignal) =>
    payrollClient.protectedAccessFetch({ scope }, { signal }), [scope]);
  const state = usePayrollRequest(load, generation);
  const actor = useUserProvider((state) => state.user?.uuid);
  const data = state.status === "ready" && state.data.actorId === actor ? state.data : undefined;
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      active.current?.abort();
      window.clearInterval(timer);
    };
  }, []);
  const reload = () => {
    setEdit(undefined);
    setGeneration((g) => g + 1);
  };

  const submit: Submit = async (request) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setFeedback("");
    setError("");
    try {
      const result = await request(controller.signal);
      if (controller.signal.aborted) return;
      setFeedback(result.pending ? "Заявка отправлена. До подтверждения доступ не расширен." : "Изменения применены.");
      if (result.pending) setView("pending");
      reload();
    } catch (failure) {
      if (controller.signal.aborted) return;
      const { code } = ConnectError.from(failure);
      if (code === Code.InvalidArgument) {
        setError("Проверьте срок действия, основание, участников и сочетание прав.");
      } else {
        if (payrollDenied(failure)) {
          setError("Нет права на это действие. Проверьте полномочия и состав участников.");
          access?.refresh();
        } else if (code === Code.Aborted || code === Code.FailedPrecondition) {
          setError("Данные изменились. Проверьте актуальные назначения перед повторной отправкой.");
        } else {
          setError("Нет подтверждения операции. Проверьте назначения и журнал.");
        }
        reload();
      }
    } finally {
      if (!controller.signal.aborted) {
        active.current = null;
        setBusy(false);
      }
    }
  };

  if (!data) return (
    <CommonControlState isLoading={state.status === "loading"} isError={state.status !== "loading"} isEmpty={false}
      error={state.status === "denied"
        ? <CommonError title="Управление недоступно" description="Для изменения прав требуется отдельное полномочие Salaria." />
        : <CommonServiceError service="Salaria" onRetry={reload} />} />
  );

  const people = employeeNames(data);
  const dir = { scope, data, people, units: Object.fromEntries(data.units.map((unit) => [unit.id, unit.name])) };
  const views = {
    groups: "Назначения", people: "По сотрудникам", pending: "На согласовании · " + data.pending.length, history: "Журнал",
  };
  const lookup = search.trim().toLowerCase();
  const matches = data.groups.filter((group) => !lookup || [
    title(group), ...group.members.map((id) => people[id]), ...group.rights.map((right) => rightName(dir, right)),
  ].some((label) => label?.toLowerCase().includes(lookup)));
  const effective = personalRights(data.groups, selected, now);
  const open = (draft: Edit) => {
    setFeedback("");
    setError("");
    setEdit(draft);
  };
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap gap-2 border-b pb-2" role="group" aria-label="Разделы управления доступом">
        {Object.entries(views).map(([id, label]) => (
          <Button key={id} disabled={busy} variant={view === id ? "default" : "ghost"}
            aria-pressed={view === id} onClick={() => setView(id)}>{label}</Button>
        ))}
        <Button disabled={busy} variant="ghost" onClick={() => {
          setFeedback("");
          setError("");
          reload();
        }}><RefreshCw />Обновить</Button>
      </div>
      {data.reviewOnly && <p className={c.note}>Вам доступны просмотр и согласование заявок.</p>}
      {feedback && <p role="status">{feedback}</p>}
      {!edit && error && <p role="alert" className="text-destructive">{error}</p>}
      {view === "groups" && (
        <>
          <div className={c.toolbar}>
            <Input className="sm:max-w-sm" type="search" value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="Группа, сотрудник или право" aria-label="Поиск назначений" />
            {!data.reviewOnly && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy} onClick={() => open({ individual: true })}>Личное исключение</Button>
                <Button disabled={busy} onClick={() => open({ individual: false })}><Plus />Создать группу</Button>
              </div>
            )}
          </div>
          {!matches.length && <p>{lookup ? "Назначений по запросу нет." : "Назначений пока нет."}</p>}
          <div className="grid min-w-0 gap-3 lg:grid-cols-2">
            {matches.map((group) => (
              <article key={group.id} className={cn("flex min-w-0 flex-col gap-2 rounded-xl border p-4", !data.reviewOnly && !busy && "portal-action-card")}>
                <Summary dir={dir} group={group} />
                {!activeAssignment(group, now) && <p className={c.notice}>Срок действия истёк</p>}
                <p className="wrap-anywhere text-muted-foreground">{group.reason || "Основание не указано"}</p>
                {!data.reviewOnly && (
                  <div className="mt-auto flex flex-wrap gap-2">
                    {!group.id.startsWith("legacy:") && <Button variant="outline" size="sm" disabled={busy}
                      onClick={() => open({ group, individual: group.individual })}>Изменить</Button>}
                    <Button variant="destructive" size="sm" disabled={busy}
                      onClick={() => open({ group, individual: group.individual, revoke: true })}>Отозвать</Button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </>
      )}
      {view === "people" && (
        <>
          <Picker label="Сотрудник" placeholder="Выберите сотрудника" value={selected} options={people} onChange={setSelected} />
          {selected && !effective.length && <p>Нет действующих назначений в этой области.</p>}
          {effective.map(({ right, sources, needsSummary }) => (
            <article key={right.permission + "/" + right.unitId} className="grid gap-1 rounded-xl border p-3">
              <strong>{rightName(dir, right)}</strong>
              {needsSummary && <p className={c.notice}>Детализация недоступна без права на сводку этого подразделения.</p>}
              {sources.map((source) => <p key={source.id}>{title(source)} · {term(source)}</p>)}
              {sources.length > 1 && <p className={c.note}>После отзыва одного назначения останутся другие основания доступа.</p>}
            </article>
          ))}
        </>
      )}
      {view === "pending" && <Proposals dir={dir} busy={busy} submit={submit} />}
      {view === "history" && (
        <ol className="divide-y">
          {!data.history.length && <li>Записей пока нет.</li>}
          {data.history.length === 100 && <li className={c.note}>Показаны последние 100 записей.</li>}
          {data.history.map((item, index) => (
            <li key={index} className="grid gap-1 py-3 wrap-anywhere">
              <strong>{actions[item.action] ?? item.action} · {item.groupName}</strong>
              <span>{people[item.actor] ?? item.actor} · {timestamp(item.recorded)}</span>
              <p className={c.note}>{item.reason}</p>
            </li>
          ))}
        </ol>
      )}
      <Dialog open={!!edit} onOpenChange={(open) => { if (!open && !busy) setEdit(undefined); }}>
        {edit && !data.reviewOnly && (
          <DialogContent className={c.dialog + " sm:max-w-2xl"} showCloseButton={!busy}>
            <DialogTitle>{edit.revoke ? "Отозвать назначение" : edit.individual ? "Личное исключение" : "Группа Salaria"}</DialogTitle>
            <DialogDescription>{scopeNames[scope]}. Расширение прав подтверждает второй управляющий.</DialogDescription>
            <Editor dir={dir} edit={edit} submit={submit} busy={busy} />
            {error && <p role="alert" className="text-destructive">{error}</p>}
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

export function PayrollPermissions() {
  const access = usePayrollAccess();
  const user = useUserProvider((state) => state.user);
  const actor = user?.uuid;
  const [selected, setSelected] = useState("");
  const scopes = access?.data?.managementScopes.filter((s) => Object.hasOwn(scopeNames, s)) ?? [];
  if (user?.roles.includes(UserRole.ADMIN) && access?.status === "loading") {
    return <PayrollPage title="Управление доступом Salaria"><CommonControlState isLoading isError={false} isEmpty={false} /></PayrollPage>;
  }
  if (user?.roles.includes(UserRole.ADMIN) && access?.status === "denied") {
    return (
      <PayrollPage title="Управление доступом Salaria">
        <CommonError
          title="Salaria не подтвердил учётную запись администратора"
          description="Проверьте, что профиль администратора зарегистрирован в Salaria и имеет активную роль ADMIN в MDM."
          onRetry={access.refresh}
        />
      </PayrollPage>
    );
  }
  if (user?.roles.includes(UserRole.ADMIN) && access?.status === "error") {
    return (
      <PayrollPage title="Управление доступом Salaria">
        <CommonServiceError service="Salaria" onRetry={access.refresh} />
      </PayrollPage>
    );
  }
  if (user?.roles.includes(UserRole.ADMIN) && access?.status === "ready" && (!access.canManage || !scopes.length)) {
    return (
      <PayrollPage title="Управление доступом Salaria">
        <CommonError
          title="Администратор не назначен управляющим Salaria"
          description="В Salaria не настроены начальные права управления для этой учётной записи. Назначьте начального управляющего по инструкции initialize-access.sql; после этого администратор сможет выдавать сотрудникам отдельные права."
          onRetry={access.refresh}
        />
      </PayrollPage>
    );
  }
  if (!actor || !access?.canManage || !scopes.length) {
    return (
      <PayrollPage title="Управление доступом Salaria">
        <CommonError
          title="Не удалось загрузить права"
          description="Сервис не вернул доступные области управления. Повторите запрос или обратитесь к администратору."
          onRetry={access?.refresh}
        />
      </PayrollPage>
    );
  }
  const scope = scopes.includes(selected) ? selected : scopes[0];
  return (
    <PayrollPage title="Управление доступом Salaria">
      <section className={c.panel + " grid min-w-0 gap-4"}>
        <div className={c.toolbar}>
          <h2 className="flex items-center gap-2"><ShieldCheck size={19} />Защищённые группы Salaria</h2>
          <div className="w-full sm:w-64">
            <Picker label="Область управления" value={scope} onChange={setSelected}
              options={Object.fromEntries(scopes.map((s) => [s, scopeNames[s]]))} />
          </div>
        </div>
        <p className={c.note}>Расширение доступа подтверждает второй управляющий. Отзыв действует сразу.
          После изменения прав в выбранной области оставшиеся заявки нужно подать заново.</p>
        <AccessDirectory key={actor + "/" + scope} scope={scope} />
      </section>
    </PayrollPage>
  );
}
