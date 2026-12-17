import { useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, ClipboardList, FileText, Search } from "lucide-react";
import { Link } from "react-router";
import { DocumentRequestStatus, DocumentType } from "@fesmu/contract/file/enum/file.enum_pb";
import type { DocumentRequest } from "@fesmu/contract/file/entity/file.entity_pb";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { useUserProvider } from "@/widgets/session";
import { ROUTER } from "@/shared/config/path";
import { Card } from "@/shared/ui/card";
import { CommonWrapperPage } from "@/shared/components/wrapper";
import { documentTitle, StatusPill } from "../my-document-requests.page";
import { CertificateTemplateEditor } from "../certificate-template-editor.ui";

const certificates = [
  { type: DocumentType.STUDY_CERTIFICATE, title: "Справка об обучении", description: "Подтверждает, что студент обучается в университете. Формируется по данным профиля MDM." },
];

export function DeanCertificatesPage() {
  const searchStudents = useUserProvider((state) => state.searchStudentProfiles);
  const generate = useUserProvider((state) => state.generateStudentDocument);
  const download = useUserProvider((state) => state.downloadUserDocument);
  const [students, setStudents] = useState<UserFull[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [query, setQuery] = useState("");
  const [facultyFilter, setFacultyFilter] = useState("");
  const [courseFilter, setCourseFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [activeTab, setActiveTab] = useState<"catalog" | "requests" | "template">("catalog");

  async function loadStudents() {
    setLoading(true);
    setError("");
    try {
      const directory = await searchStudents("");
      setStudents(directory.students);
      setSelectedId((current) => current && directory.students.some((student) => student.user?.id.toString() === current) ? current : "");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось загрузить список студентов");
    } finally { setLoading(false); }
  }
  useEffect(() => { void loadStudents(); }, []);

  const faculties = useMemo(() => Array.from(new Set(students.map((profile) => profile.student?.faculty?.trim()).filter((faculty): faculty is string => Boolean(faculty)))).sort((a, b) => a.localeCompare(b, "ru")), [students]);
  const facultyStudents = useMemo(() => students.filter((profile) => profile.student?.faculty === facultyFilter), [students, facultyFilter]);
  const courses = useMemo(() => Array.from(new Set(facultyStudents.map((profile) => String(profile.student?.course ?? "—")))).sort((a, b) => a.localeCompare(b, "ru", { numeric: true })), [facultyStudents]);
  const courseStudents = useMemo(() => facultyStudents.filter((profile) => String(profile.student?.course ?? "—") === courseFilter), [facultyStudents, courseFilter]);
  const filteredStudents = useMemo(() => courseStudents.filter((profile) => studentName(profile).toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru"))), [courseStudents, query]);
  const selectedStudent = students.find((profile) => profile.user?.id.toString() === selectedId);
  const selectedUserId = selectedStudent?.user?.id;

  async function createDocument(type: DocumentType) {
    if (!selectedUserId) return;
    setBusy(type);
    setError("");
    setMessage("");
    try {
      const file = await generate(selectedUserId, type);
      const bytes = await download(file.id);
      saveDownload(file.fileName, bytes, file.mimeType);
      setMessage(`${file.fileName} сформирован и скачан.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сформировать документ");
    } finally { setBusy(0); }
  }


  return (
    <CommonWrapperPage contentClassName="max-w-6xl" title="Справки и ведомости" actions={
      <span className="rounded-full bg-white px-3 py-1.5 text-xs font-medium text-slate-600 ring-1 ring-slate-200">1 бланк справки · 1 отчёт</span>
    }>

        <div className="flex gap-2 border-b border-slate-200" role="tablist" aria-label="Раздел справок">
          <button type="button" role="tab" aria-selected={activeTab === "catalog"} onClick={() => setActiveTab("catalog")} className={`border-b-2 px-3 py-2 text-sm font-medium ${activeTab === "catalog" ? "border-blue-700 text-blue-800" : "border-transparent text-slate-500 hover:text-slate-800"}`}>Справки</button>
          <button type="button" role="tab" aria-selected={activeTab === "requests"} onClick={() => setActiveTab("requests")} className={`border-b-2 px-3 py-2 text-sm font-medium ${activeTab === "requests" ? "border-blue-700 text-blue-800" : "border-transparent text-slate-500 hover:text-slate-800"}`}>Заявки</button>
          <button type="button" role="tab" aria-selected={activeTab === "template"} onClick={() => setActiveTab("template")} className={`border-b-2 px-3 py-2 text-sm font-medium ${activeTab === "template" ? "border-blue-700 text-blue-800" : "border-transparent text-slate-500 hover:text-slate-800"}`}>Шаблон справки</button>
        </div>

        {activeTab === "requests" ? <DeanRequestsPanel students={students} /> : activeTab === "template" ? <CertificateTemplateEditor /> : <>
          <Card className="space-y-4 p-4 sm:p-5">
            <div><h2 className="m-0 text-base font-semibold text-slate-900">Студент</h2><p className="mb-0 mt-1 text-sm text-slate-500">Выберите, для кого сформировать документ.</p></div>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-slate-700"><span>Факультет</span><select value={facultyFilter} onChange={(event) => { setFacultyFilter(event.target.value); setCourseFilter(""); setSelectedId(""); setQuery(""); }} disabled={loading || faculties.length === 0} aria-label="Фильтр по факультету" className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-700"><option value="">{loading ? "Загружаем факультеты…" : "Выберите факультет"}</option>{faculties.map((faculty) => <option key={faculty} value={faculty}>{faculty}</option>)}</select></label>
              <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-slate-700"><span>Курс</span><select value={courseFilter} onChange={(event) => { setCourseFilter(event.target.value); setSelectedId(""); setQuery(""); }} disabled={!facultyFilter || courses.length === 0} aria-label="Фильтр по курсу" className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-700"><option value="">{facultyFilter ? "Выберите курс" : "Сначала выберите факультет"}</option>{courses.map((course) => <option key={course} value={course}>{course === "—" ? "Курс не указан" : `${course} курс`}</option>)}</select></label>
              <label className="flex h-10 min-w-0 items-center gap-2 self-end rounded-lg border border-slate-200 bg-slate-50 px-3"><Search className="size-4 shrink-0 text-slate-400" /><input value={query} onChange={(event) => setQuery(event.target.value)} disabled={!courseFilter} placeholder={courseFilter ? "Поиск по фамилии" : "Сначала выберите курс"} aria-label="Поиск студента по фамилии" className="min-w-0 flex-1 bg-transparent text-sm outline-none disabled:cursor-not-allowed" /></label>
              <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-slate-700"><span>Студент</span><select value={selectedId} onChange={(event) => setSelectedId(event.target.value)} disabled={!courseFilter || filteredStudents.length === 0} aria-label="Студент для формирования справки" className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-700"><option value="">{!courseFilter ? "Сначала выберите курс" : filteredStudents.length === 0 ? "Студенты не найдены" : "Выберите студента"}</option>{filteredStudents.map((profile) => <option key={profile.user?.id.toString()} value={profile.user?.id.toString()}>{studentName(profile)} · {profile.student?.group ?? "группа не указана"}</option>)}</select></label>
            </div>
            {selectedStudent?.student && <p className="m-0 text-xs text-slate-500">{selectedStudent.student.faculty} · {selectedStudent.student.course || "—"} курс · зачётная книжка {selectedStudent.student.recordBook || "—"}</p>}
            {error && <p className="m-0 text-sm text-red-700" role="alert">{error}</p>}
            {message && <p className="m-0 text-sm text-emerald-700" role="status">{message}</p>}
          </Card>

          <section aria-labelledby="certificate-list-title">
            <div className="mb-3"><h2 id="certificate-list-title" className="m-0 text-lg font-semibold text-slate-900">Бланк справки</h2><p className="mb-0 mt-1 text-sm text-slate-500">Документ, который сейчас формирует сервис.</p></div>
            <div className="grid gap-3 md:grid-cols-2">{certificates.map((item) => <Card key={item.type} className="p-4 sm:p-5"><div className="flex items-start gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><FileText className="size-5" /></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="m-0 text-sm font-semibold text-slate-900">{item.title}</h3><span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">HTML для печати</span></div><p className="mb-0 mt-2 text-sm leading-5 text-slate-600">{item.description}</p><button onClick={() => void createDocument(item.type)} disabled={!selectedUserId || busy !== 0} type="button" className="mt-4 inline-flex h-9 items-center gap-2 rounded-lg bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"><ArrowDownToLine className="size-4" />{busy === item.type ? "Формируем…" : "Сформировать и скачать"}</button></div></div></Card>)}</div>
          </section>

          <section aria-labelledby="report-list-title">
            <div className="mb-3"><h2 id="report-list-title" className="m-0 text-lg font-semibold text-slate-900">Отчёты деканата</h2><p className="mb-0 mt-1 text-sm text-slate-500">Сводные данные по успеваемости и посещаемости студентов.</p></div>
            <Link to={ROUTER.DEAN_EDUCATION} className="block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"><Card variant="interactive" className="flex-row items-center gap-4 p-4 sm:p-5"><span className="grid size-11 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-700"><ClipboardList className="size-5" /></span><span className="min-w-0 flex-1"><strong className="block text-sm text-slate-900">Ведомость успеваемости и посещаемости</strong><span className="mt-1 block text-sm text-slate-500">Средний балл, оценки по предметам, пропуски и причины отсутствия по студентам.</span></span><span className="shrink-0 text-sm font-medium text-blue-700">Открыть отчёт →</span></Card></Link>
          </section>
        </>}

    </CommonWrapperPage>
  );
}


function DeanRequestsPanel({ students }: { students: UserFull[] }) {
  const fetchRequests = useUserProvider((state) => state.fetchAllDocumentRequests);
  const setStatus = useUserProvider((state) => state.setDocumentRequestStatus);
  const generate = useUserProvider((state) => state.generateStudentDocument);
  const download = useUserProvider((state) => state.downloadUserDocument);
  const [requests, setRequests] = useState<DocumentRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(0n);
  const [documentFilter, setDocumentFilter] = useState<DocumentType>(DocumentType.UNSPECIFIED);
  const [error, setError] = useState("");

  async function refresh() {
    setLoading(true); setError("");
    try { setRequests(await fetchRequests()); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось загрузить заявки"); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, []);

  const filteredRequests = requests.filter((request) => documentFilter === DocumentType.UNSPECIFIED || request.type === documentFilter);

  async function changeStatus(request: DocumentRequest, status: DocumentRequestStatus) {
    setBusy(request.id); setError("");
    try {
      const updated = await setStatus(request.id, status);
      setRequests((current) => current.map((item) => item.id === updated.id ? updated : item));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось изменить статус"); }
    finally { setBusy(0n); }
  }

  async function fulfill(request: DocumentRequest) {
    setBusy(request.id); setError("");
    try {
      const file = await generate(request.userId, request.type, request.id);
      saveDownload(file.fileName, await download(file.id), file.mimeType);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось сформировать справку по заявке"); }
    finally { setBusy(0n); }
  }

  return <section aria-labelledby="requests-title"><div className="mb-3 flex flex-wrap items-end justify-between gap-3"><div><h2 id="requests-title" className="m-0 text-lg font-semibold text-slate-900">Заявки студентов</h2></div><div className="flex flex-wrap gap-2"><label><span className="sr-only">Фильтр по документу</span><select value={documentFilter} onChange={(event) => setDocumentFilter(Number(event.target.value) as DocumentType)} aria-label="Фильтр по документу" className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700"><option value={DocumentType.UNSPECIFIED}>Все документы</option><option value={DocumentType.STUDY_CERTIFICATE}>Справка об обучении</option><option value={DocumentType.ENROLLMENT_APPLICATION}>Заявление на получение справки</option></select></label><button onClick={() => void refresh()} disabled={loading} type="button" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 disabled:opacity-50">Обновить</button></div></div>
    {error && <p className="mb-3 text-sm text-red-700" role="alert">{error}</p>}
    {loading ? <Card className="p-5 text-sm text-slate-500">Загружаем заявки…</Card> : filteredRequests.length === 0 ? <Card className="p-5 text-sm text-slate-500">{requests.length === 0 ? "Новых заявок пока нет." : "По выбранному документу заявок нет."}</Card> : <Card className="divide-y divide-slate-100 p-0">{filteredRequests.map((request) => {
      const student = students.find((profile) => profile.user?.id === request.userId);
      return <div key={request.id.toString()} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center"><div className="min-w-0 flex-1"><strong className="block text-sm text-slate-900">{student ? studentName(student) : `Пользователь ${request.userId}`}</strong><span className="mt-1 block text-xs text-slate-500">{documentTitle(request.type)} · {request.quantity} экз. · {student?.student?.group ?? "группа не указана"} · {formatRequestDate(request.createdAt?.seconds)}</span></div><div className="flex flex-wrap items-center gap-2"><StatusPill status={request.status} /><select aria-label={`Статус заявки ${request.id}`} value={request.status} disabled={busy !== 0n} onChange={(event) => void changeStatus(request, Number(event.target.value) as DocumentRequestStatus)} className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-sm"><option value={DocumentRequestStatus.NEW}>Новая</option><option value={DocumentRequestStatus.IN_PROGRESS}>В работе</option><option value={DocumentRequestStatus.COMPLETED}>Выполнена</option><option value={DocumentRequestStatus.REJECTED}>Отклонена</option></select><button type="button" onClick={() => void fulfill(request)} disabled={busy !== 0n || request.status === DocumentRequestStatus.REJECTED} className="h-9 rounded-lg bg-blue-700 px-3 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50">{busy === request.id ? "Формируем…" : "Сформировать для печати"}</button></div></div>;
    })}</Card>}
  </section>;
}

function formatRequestDate(seconds?: bigint) { return seconds ? new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" }).format(new Date(Number(seconds) * 1000)) : "—"; }

function studentName(profile: UserFull) { return [profile.user?.lastName, profile.user?.firstName, profile.user?.patronymic].filter(Boolean).join(" ") || `Профиль ${profile.user?.id ?? ""}`; }
function saveDownload(name: string, bytes: Uint8Array, mime: string) { const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime || "application/octet-stream" })); const anchor = document.createElement("a"); anchor.href = url; anchor.download = name; anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
