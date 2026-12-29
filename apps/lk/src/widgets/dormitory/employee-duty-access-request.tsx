import { useEffect, useState, type FormEvent } from "react";
import type { AccessRequest } from "@fesmu/contract/dormitory/service/dormitory.service_pb";
import { UserPermission } from "@fesmu/contract/mdm/enum/user.enum_pb";
import type { PermissionGroup } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { userPermissionLabel } from "@/widgets/users/users.utils";
import { Button } from "@/shared/ui/button";
import { CardContent } from "@/shared/ui/card";
import { createDutyAccessRequest, fetchDutyAccessRequests, fetchEmployeeDutyRequestableGroups } from "./access-requests.api";

const statusLabels: Record<string, string> = {
  pending: "Ожидает подтверждения администратора",
  approving: "Администратор подтверждает доступ…",
  approved: "Доступ одобрен, вы добавлены в группу",
  rejected: "В запросе отказано",
  failed: "Не удалось добавить в группу. Администратор может повторить попытку.",
};

const actionLabels: Record<string, string> = {
  request_submitted: "Запрос отправлен",
  approval_started: "Администратор начал выдачу доступа",
  approved: "Доступ выдан",
  rejected: "Запрос отклонён",
  grant_failed: "MDM не подтвердил выдачу доступа",
};

function dateLabel(value?: { seconds: bigint }) {
  return value ? new Date(Number(value.seconds) * 1000).toLocaleString("ru-RU") : "—";
}

export function EmployeeDutyAccessRequest() {
  const [groups, setGroups] = useState<PermissionGroup[]>([]);
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [groupId, setGroupId] = useState("");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    setHistoryError("");
    void Promise.allSettled([fetchEmployeeDutyRequestableGroups(), fetchDutyAccessRequests()] as const)
      .then(([groupResult, requestResult]) => {
        if (!active) return;
        if (groupResult.status === "fulfilled") {
          setGroups(groupResult.value);
          setGroupId((current) => groupResult.value.some((group) => group.id.toString() === current) ? current : groupResult.value[0]?.id.toString() ?? "");
        } else {
          setLoadError(groupResult.reason instanceof Error ? groupResult.reason.message : "Не удалось загрузить доступные группы MDM.");
        }
        if (requestResult.status === "fulfilled") setRequests(requestResult.value);
        else setHistoryError(requestResult.reason instanceof Error ? requestResult.reason.message : "Не удалось загрузить историю запросов.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);

  const selectedGroup = groups.find((group) => group.id.toString() === groupId);
  const additionalPermissions = selectedGroup?.permissions.filter((permission) => permission !== UserPermission.DORMITORY_EMPLOYEE_REGISTER) ?? [];
  const selectedGroupHasOpenRequest = requests.some((request) =>
    request.groupId.toString() === groupId && ["pending", "approving", "failed"].includes(request.status),
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!groupId || reason.trim().length < 5 || selectedGroupHasOpenRequest || saving) return;
    setSaving(true);
    setError("");
    try {
      await createDutyAccessRequest(BigInt(groupId), reason.trim());
      setReason("");
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось отправить запрос.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <CardContent className="space-y-4 border-t border-slate-100 py-5 sm:py-6">
      <div>
        <h2 className="mb-1 mt-0 text-lg font-semibold text-slate-900">Запросить доступ к дежурствам</h2>
        <p className="m-0 text-sm text-slate-500">Выберите группу MDM. После одобрения администратора вы автоматически получите её доступы.</p>
      </div>
      {loading && <p role="status" className="m-0 text-sm text-slate-500">Проверяем профиль и доступные группы…</p>}
      {loadError && <p role="alert" className="m-0 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{loadError}</p>}
      {historyError && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><span>{historyError}</span><Button type="button" size="sm" variant="outline" onClick={() => setRevision((value) => value + 1)}>Повторить загрузку</Button></div>}
      {!loading && !loadError && groups.length === 0 && <p className="m-0 rounded-lg bg-slate-50 p-3 text-sm text-slate-600">Сейчас нет групп MDM, доступных для запроса. Если запрос уже одобрен, группа появится в ваших правах.</p>}
      {!loading && !loadError && groups.length > 0 && <form className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] sm:items-end" onSubmit={(event) => void submit(event)}>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Группа доступа
          <select className="h-11 rounded-lg border border-slate-300 bg-white px-3 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15" value={groupId} onChange={(event) => setGroupId(event.target.value)}>
            {groups.map((group) => <option key={group.id.toString()} value={group.id.toString()}>{group.name}</option>)}
          </select>
          {selectedGroup?.permissions.length ? <span className="text-xs font-normal text-slate-500">Права группы: {selectedGroup.permissions.map(userPermissionLabel).join(", ")}</span> : null}
        </label>
        {additionalPermissions.length > 0 && <p className="m-0 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 sm:col-span-3">Одобрение добавит в профиль все права этой группы: {additionalPermissions.map(userPermissionLabel).join(", ")}.</p>}
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Зачем нужен доступ?
          <input className="h-11 rounded-lg border border-slate-300 px-3 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15" maxLength={500} minLength={5} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Например: проживаю в общежитии и участвую в дежурствах" required />
        </label>
        <Button type="submit" disabled={saving || Boolean(historyError) || !groupId || reason.trim().length < 5 || selectedGroupHasOpenRequest}>{saving ? "Отправляем…" : "Запросить доступ"}</Button>
      </form>}
      {error && <p role="alert" className="m-0 text-sm text-red-700">{error}</p>}
      {selectedGroupHasOpenRequest && <p className="m-0 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">Запрос на эту группу уже рассматривается или ожидает повторной выдачи. Вы можете выбрать другую группу.</p>}
      {requests.length > 0 && <div className="space-y-3">
        <h3 className="m-0 text-sm font-semibold text-slate-800">Ваши запросы</h3>
        {requests.map((request) => <section key={request.id.toString()} className="rounded-xl border border-slate-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><strong>{request.groupName}</strong><span className="text-sm text-slate-600">{statusLabels[request.status] ?? request.status}</span></div>
          <p className="m-0 mt-1 text-sm text-slate-600">{request.reason}</p>
          {request.decisionComment && <p className="m-0 mt-1 text-sm text-slate-600">Комментарий администратора: {request.decisionComment}</p>}
          <ol className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-xs text-slate-500">
            {request.events.map((event) => <li key={event.id.toString()}>{dateLabel(event.createdAt)} · {event.actorName || `Пользователь ${event.actorUserId}`} · {actionLabels[event.action] ?? event.action}{event.comment && ` · ${event.comment}`}</li>)}
          </ol>
        </section>)}
      </div>}
    </CardContent>
  );
}
