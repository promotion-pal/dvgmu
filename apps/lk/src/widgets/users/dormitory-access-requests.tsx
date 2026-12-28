import { useEffect, useState } from "react";
import type { AccessRequest } from "@fesmu/contract/dormitory/service/dormitory.service_pb";
import { UserPermission } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardHeader } from "@/shared/ui/card";
import { fetchDutyAccessRequests, reviewDutyAccessRequest } from "@/widgets/dormitory/access-requests.api";
import { userPermissionLabel } from "./users.utils";

const statusLabels: Record<string, string> = {
  pending: "Ожидает решения",
  approving: "Добавляем в группу MDM…",
  approved: "Одобрена",
  rejected: "Отклонена",
  failed: "Не удалось выдать доступ · можно повторить",
};

const actionLabels: Record<string, string> = {
  request_submitted: "Заявка отправлена",
  approval_started: "Начато добавление в группу",
  approved: "Доступ выдан",
  rejected: "В запросе отказано",
  grant_failed: "MDM не подтвердил выдачу доступа",
};

const dateLabel = (value?: { seconds: bigint }) => value
  ? new Date(Number(value.seconds) * 1000).toLocaleString("ru-RU")
  : "—";

export function DormitoryAccessRequestsAdmin() {
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [comments, setComments] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void fetchDutyAccessRequests(true).then((value) => {
      if (active) { setRequests(value); setLoadError(false); }
    }).catch(() => {
      if (active) setLoadError(true);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [revision]);

  async function review(request: AccessRequest, approve: boolean) {
    const id = request.id.toString();
    const comment = comments[id]?.trim() ?? "";
    if (!approve && !comment) {
      setError("Для отказа укажите причину.");
      return;
    }
    setBusy(id);
    setError("");
    try {
      await reviewDutyAccessRequest({ id: request.id, approve, comment });
      setRevision((value) => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось обработать заявку.");
    } finally {
      setBusy(undefined);
    }
  }

  const pending = requests.filter((request) => request.status === "pending" || request.status === "failed" || request.status === "approving");
  const history = requests.filter((request) => !pending.includes(request));

  return (
    <Card className="w-full min-w-0 overflow-hidden">
      <CardHeader className="border-b border-slate-100 px-4 py-4 sm:px-6">
        <div>
          <h2 className="m-0 text-xl font-semibold text-slate-900">Заявки на доступ к дежурствам</h2>
          <p className="m-0 mt-1 text-sm text-slate-500">После одобрения сотрудник будет добавлен в выбранную группу MDM.</p>
        </div>
      </CardHeader>
      <CardContent className="space-y-5 p-4 sm:p-6">
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
        {loading && <p role="status" className="text-sm text-slate-500">Загружаем заявки…</p>}
        {loadError && <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-red-700"><span>Не удалось загрузить заявки.</span><Button variant="outline" size="sm" onClick={() => setRevision((value) => value + 1)}>Повторить</Button></div>}
        {!loading && !loadError && pending.length === 0 && <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Ожидающих заявок нет.</p>}
        {pending.map((request) => {
          const id = request.id.toString();
          return (
            <section key={id} className="space-y-3 rounded-xl border border-slate-200 p-4" aria-label={`Заявка ${id}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="m-0 font-semibold text-slate-900">{request.requesterName || `Пользователь ${request.userId}`}</h3>
                  <p className="m-0 mt-1 text-sm text-slate-500">{request.requesterEmail} · {dateLabel(request.requestedAt)}</p>
                </div>
                <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-800">{statusLabels[request.status] ?? request.status}</span>
              </div>
              <div className="grid gap-2 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-2">
                <p className="m-0"><span className="text-slate-500">Группа MDM:</span> <strong>{request.groupName}</strong></p>
                <p className="m-0"><span className="text-slate-500">ID заявки:</span> {id}</p>
                <p className="m-0 sm:col-span-2"><span className="text-slate-500">Права группы:</span> {request.groupPermissions.length ? request.groupPermissions.map(userPermissionLabel).join(", ") : "Состав прав сейчас недоступен; перед одобрением проверьте группу в MDM."}</p>
              </div>
              {request.groupPermissions.some((permission) => permission !== UserPermission.DORMITORY_EMPLOYEE_REGISTER) && <p role="note" className="m-0 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Эта группа выдаёт дополнительные права. Проверьте состав группы перед одобрением.</p>}
              <p className="m-0 text-sm"><span className="font-medium">Причина:</span> {request.reason}</p>
              {request.decisionComment && <p className="m-0 text-sm text-slate-600">{request.decisionComment}</p>}
              {request.status !== "approving" && <>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Комментарий администратора
                  <textarea className="min-h-20 rounded-lg border border-slate-300 bg-white p-3 font-normal outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15" maxLength={1000} value={comments[id] ?? ""} onChange={(event) => setComments((current) => ({ ...current, [id]: event.target.value }))} placeholder="При отказе укажите причину" />
                </label>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" disabled={busy !== undefined} onClick={() => void review(request, false)}>{busy === id ? "Сохраняем…" : "Отклонить"}</Button>
                  <Button disabled={busy !== undefined} onClick={() => void review(request, true)}>{busy === id ? "Добавляем в MDM…" : request.status === "failed" ? "Повторить выдачу" : "Одобрить и добавить в группу"}</Button>
                </div>
              </>}
              {request.status === "approving" && <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="m-0 text-sm text-slate-600">Если выдача зависла после сбоя, повторная проверка безопасна.</p>
                <Button disabled={busy !== undefined} onClick={() => void review(request, true)}>{busy === id ? "Проверяем MDM…" : "Повторить проверку"}</Button>
              </div>}
              {request.events.length > 0 && <ol className="space-y-1 border-t border-slate-100 pt-3 text-xs text-slate-500">
                {request.events.map((event) => <li key={event.id.toString()}>{dateLabel(event.createdAt)} · <strong>{event.actorName || `Пользователь ${event.actorUserId}`}</strong> · {actionLabels[event.action] ?? event.action}{event.comment && ` · ${event.comment}`}</li>)}
              </ol>}
            </section>
          );
        })}
        {!loading && !loadError && history.length > 0 && <section className="space-y-3 border-t border-slate-100 pt-4">
          <h3 className="m-0 text-base font-semibold text-slate-900">История решений</h3>
          {history.map((request) => <article key={request.id.toString()} className="rounded-xl border border-slate-200 p-4">
            <div className="flex flex-wrap justify-between gap-2"><strong>{request.requesterName || `Пользователь ${request.userId}`} · {request.groupName}</strong><span className="text-sm text-slate-500">{statusLabels[request.status] ?? request.status}</span></div>
            <ol className="mt-3 space-y-1 text-xs text-slate-500">{request.events.map((event) => <li key={event.id.toString()}>{dateLabel(event.createdAt)} · <strong>{event.actorName || `Пользователь ${event.actorUserId}`}</strong> · {actionLabels[event.action] ?? event.action}{event.comment && ` · ${event.comment}`}</li>)}</ol>
          </article>)}
        </section>}
      </CardContent>
    </Card>
  );
}
