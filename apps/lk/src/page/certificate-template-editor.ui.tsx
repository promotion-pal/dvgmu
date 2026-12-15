import { useEffect, useMemo, useState } from "react";
import { BookOpen, Eye, Save } from "lucide-react";
import { Card } from "@/shared/ui/card";
import { getStudyCertificateTemplate, saveStudyCertificateTemplate } from "@/widgets/docs/docs.api";

const sampleValues: Record<string, string> = {
  first_name: "Иван", last_name: "Иванов", patronymic: "Иванович", birthday: "01.01.2000",
  course: "1", specialty: "31.05.01 Лечебное дело", startDate: "01.09.2025", endDate: "30.06.2031",
  normativeTerm: "6 лет", fundingSource: "федерального бюджета", facultyAbj: "Лечебного", dean: "И.О. Фамилия", scholarship: "получает",
};

const templateVariables = [
  ["{{.last_name}}", "Фамилия"], ["{{.first_name}}", "Имя"], ["{{.patronymic}}", "Отчество"],
  ["{{.birthday}}", "Дата рождения"], ["{{.facultyAbj}}", "Факультет"], ["{{.specialty}}", "Направление / специальность"],
  ["{{.course}}", "Курс"], ["{{.normativeTerm}}", "Нормативный срок"], ["{{.startDate}}", "Начало обучения"],
  ["{{.endDate}}", "Окончание обучения"], ["{{.fundingSource}}", "Источник финансирования"],
  ["{{.dean}}", "Декан"], ["{{.scholarship}}", "Сведения о стипендии"],
];

export function CertificateTemplateEditor() {
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    void getStudyCertificateTemplate().then((template) => { if (active) setContent(template); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : "Не удалось загрузить шаблон"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const preview = useMemo(() => makePreview(content), [content]);

  async function save() {
    setSaving(true); setError(""); setMessage("");
    try {
      await saveStudyCertificateTemplate(content);
      setMessage("Шаблон сохранён. Новые справки будут формироваться по этой версии.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось сохранить шаблон"); }
    finally { setSaving(false); }
  }

  return <div className="space-y-4">
    <Card className="gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="m-0 text-base font-semibold text-slate-900">Шаблон справки об обучении</h2><p className="mb-0 mt-1 text-sm text-slate-500">Редактируйте HTML и CSS. Данные в фигурных скобках сервис подставит из профиля студента.</p></div>
        <button type="button" onClick={() => void save()} disabled={loading || saving || !content.trim()} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 text-sm font-medium text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"><Save className="size-4" />{saving ? "Сохраняем…" : "Сохранить шаблон"}</button>
      </div>
      {error && <p className="m-0 text-sm text-red-700" role="alert">{error}</p>}
      {message && <p className="m-0 text-sm text-emerald-700" role="status">{message}</p>}
      {loading ? <div className="rounded-lg bg-slate-50 p-4 text-sm text-slate-500">Загружаем шаблон…</div> : <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <label className="flex min-w-0 flex-col gap-2 text-sm font-medium text-slate-700"><span className="inline-flex items-center gap-2"><Code2Icon />Код HTML и CSS</span><textarea value={content} onChange={(event) => { setContent(event.target.value); setMessage(""); }} spellCheck={false} aria-label="Код шаблона справки" className="min-h-[560px] w-full resize-y rounded-lg border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-5 text-slate-100 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" /></label>
        <div className="min-w-0"><h3 className="mb-2 mt-0 inline-flex items-center gap-2 text-sm font-medium text-slate-700"><Eye className="size-4" />Предварительный просмотр с примерами данных</h3><iframe title="Предварительный просмотр справки" sandbox="" srcDoc={preview} className="h-[560px] w-full rounded-lg border border-slate-200 bg-slate-100" /></div>
      </div>}
    </Card>

    <section className="grid gap-4 lg:grid-cols-2" aria-label="Переменные и логика формирования">
      <Card className="p-4 sm:p-5"><h3 className="m-0 flex items-center gap-2 text-sm font-semibold text-slate-900"><BookOpen className="size-4 text-blue-700" />Доступные переменные</h3><dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 text-xs sm:grid-cols-2">{templateVariables.map(([token, title]) => <div key={token} className="min-w-0"><dt className="font-mono text-blue-800">{token}</dt><dd className="m-0 text-slate-500">{title}</dd></div>)}</dl></Card>
      <Card className="p-4 sm:p-5"><h3 className="m-0 text-sm font-semibold text-slate-900">Как формируется справка</h3><ol className="mb-0 mt-3 list-decimal space-y-2 pl-5 text-xs leading-5 text-slate-600"><li>Декан выбирает студента; сервис загружает его актуальный профиль из MDM.</li><li>Сервис вычисляет учебные сведения: курс, специальность, срок обучения и источник финансирования.</li><li>Go HTML-шаблонизатор безопасно экранирует значения и подставляет переменные в ваш HTML.</li><li>Готовый HTML сохраняется как документ для печати. Для заявки студента после формирования обновляется её статус.</li></ol><p className="mb-0 mt-3 text-xs text-slate-500">Количество экземпляров записано в заявке; сам файл формируется один раз и печатается нужным тиражом.</p></Card>
    </section>
  </div>;
}

function Code2Icon() { return <span aria-hidden="true" className="font-mono text-blue-700">&lt;/&gt;</span>; }

function makePreview(source: string) {
  const rendered = source.replace(/{{\s*\.([A-Za-z][A-Za-z0-9_]*)\s*}}/g, (_match, key: string) => escapeHtml(sampleValues[key] ?? `{{.${key}}}`));
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;">`;
  return /<head[^>]*>/i.test(rendered) ? rendered.replace(/<head([^>]*)>/i, `<head$1>${policy}`) : `${policy}${rendered}`;
}

function escapeHtml(value: string) { return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;"); }
