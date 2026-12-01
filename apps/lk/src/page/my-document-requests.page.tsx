import { useEffect, useState, type FormEvent } from "react";
import { FileText, RefreshCw, Send } from "lucide-react";
import { DocumentRequestStatus, DocumentType } from "@fesmu/contract/file/enum/file.enum_pb";
import type { DocumentRequest } from "@fesmu/contract/file/entity/file.entity_pb";
import { useUserProvider } from "@/features/provider/user.provider";
import { Card } from "@/shared/ui/card";

const documentTypes = [
  { type: DocumentType.STUDY_CERTIFICATE, title: "Справка об обучении" },
  { type: DocumentType.ENROLLMENT_APPLICATION, title: "Заявление на получение справки об обучении" },
];

export function MyDocumentRequestsPage() {
  const createRequest = useUserProvider((state) => state.createDocumentRequest);
  const fetchRequests = useUserProvider((state) => state.fetchMyDocumentRequests);
  const [type, setType] = useState<DocumentType>(DocumentType.STUDY_CERTIFICATE);
  const [quantity, setQuantity] = useState(1);
  const [requests, setRequests] = useState<DocumentRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function refresh() {
    setLoading(true);
    setError("");
    try { setRequests(await fetchRequests()); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось загрузить заявки"); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setError(""); setMessage("");
    try {
      await createRequest(type, quantity);
      setMessage("Заявка отправлена в деканат.");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось отправить заявку"); }
    finally { setSaving(false); }
  }

  return <main className="min-h-screen bg-slate-100 px-3 py-5 text-slate-800 sm:px-6 sm:py-9"><div className="mx-auto w-full max-w-5xl space-y-5">
    <header><p className="mb-1 text-sm font-medium text-blue-700">Личный кабинет</p><h1 className="m-0 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">Мои справки</h1></header>
    <Card className="gap-4 p-4 sm:p-5">
      <h2 className="m-0 text-base font-semibold text-slate-900">Новая заявка</h2>
      <form onSubmit={(event) => void submit(event)} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px_auto] sm:items-end">
        <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-slate-700">
          <span>Вид справки</span>
          <select value={type} onChange={(event) => setType(Number(event.target.value) as DocumentType)} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-800 outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100">
            <option value={DocumentType.STUDY_CERTIFICATE}>Справка об обучении</option>
            <option value={DocumentType.ENROLLMENT_APPLICATION}>Заявление на получение справки</option>
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 whitespace-nowrap text-sm font-medium text-slate-700">
          <span>Количество экземпляров</span>
          <input type="number" min={1} max={50} step={1} value={quantity} onChange={(event) => setQuantity(Math.max(1, Math.min(50, Number(event.target.value) || 1)))} className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-800 outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100" />
        </label>
        <button disabled={saving} type="submit" className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 text-sm font-medium text-white transition hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-50"><Send className="size-4" />{saving ? "Отправляем…" : "Отправить"}</button>
      </form>
      {error && <p className="m-0 text-sm text-red-700" role="alert">{error}</p>}
      {message && <p className="m-0 text-sm text-emerald-700" role="status">{message}</p>}
    </Card>

    <section><div className="mb-3 flex items-center justify-between gap-3"><h2 className="m-0 text-lg font-semibold text-slate-900">История заявок</h2><button onClick={() => void refresh()} disabled={loading} type="button" className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 disabled:opacity-50"><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />Обновить</button></div>
      {loading ? <Card className="p-5 text-sm text-slate-500">Загружаем…</Card> : requests.length === 0 ? <Card className="p-5 text-sm text-slate-500">Заявок пока нет.</Card> : <Card className="divide-y divide-slate-100 p-0">{requests.map((request) => <div key={request.id.toString()} className="flex flex-wrap items-center gap-3 px-4 py-3.5"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-700"><FileText className="size-4" /></span><span className="min-w-0 flex-1"><strong className="block text-sm font-medium text-slate-900">{documentTitle(request.type)}</strong><span className="mt-0.5 block text-xs text-slate-500">{request.quantity} экз. · {formatDate(request.createdAt?.seconds)}</span></span><StatusPill status={request.status} /></div>)}</Card>}
    </section>
  </div></main>;
}

export function documentTitle(type: DocumentType) { return documentTypes.find((item) => item.type === type)?.title ?? "Документ"; }
export function requestStatusLabel(status: DocumentRequestStatus) { return ({ [DocumentRequestStatus.NEW]: "Новая", [DocumentRequestStatus.IN_PROGRESS]: "В работе", [DocumentRequestStatus.COMPLETED]: "Выполнена", [DocumentRequestStatus.REJECTED]: "Отклонена" } as Record<number, string>)[status] ?? "Не указан"; }
export function StatusPill({ status }: { status: DocumentRequestStatus }) { const color = status === DocumentRequestStatus.COMPLETED ? "bg-emerald-50 text-emerald-700" : status === DocumentRequestStatus.REJECTED ? "bg-rose-50 text-rose-700" : status === DocumentRequestStatus.IN_PROGRESS ? "bg-amber-50 text-amber-800" : "bg-blue-50 text-blue-700"; return <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${color}`}>{requestStatusLabel(status)}</span>; }
function formatDate(seconds?: bigint) { return seconds ? new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" }).format(new Date(Number(seconds) * 1000)) : "—"; }
