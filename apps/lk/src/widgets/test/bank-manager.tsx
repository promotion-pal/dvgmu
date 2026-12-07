import { useCallback, useEffect, useMemo, useState, type Dispatch, type FormEvent, type SetStateAction } from "react";
import { Dices, Pencil, Plus, Save, Trash2, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { educationCourseTitle, educationFacultyOptionLabels, educationFacultyOptions, educationCoursesByFaculty } from "@/widgets/education/education.catalog";
import { ExamKind, TestDiscipline, TestType, deleteTestBank, generateTestBank, listTestBanks, saveTestBank } from "@/features/test.api";
import type { TestBank, TestBankVariant } from "@/features/test.api";
import { UserStudentCourse, UserStudentFaculty } from "@fesmu/contract/mdm/enum/user.enum_pb";

type QuestionDraft = { prompt: string; options: { text: string; isCorrect: boolean }[] };
type TopicDraft = { name: string; questions: QuestionDraft[] };
type SectionDraft = { name: string; quota: number; readyVariant: boolean; topics: TopicDraft[] };
type BankDraft = {
  id?: bigint;
  revision?: bigint;
  title: string;
  type: TestType;
  examKind: ExamKind;
  specialty: string;
  discipline: TestDiscipline;
  faculty: UserStudentFaculty;
  course: UserStudentCourse;
  academicYear: string;
  season: string;
  variantCount: number;
  durationMinutes: number;
  excellentFromPercent: number;
  goodFromPercent: number;
  satisfactoryFromPercent: number;
  sections: SectionDraft[];
};

const emptyQuestion = (): QuestionDraft => ({ prompt: "", options: [{ text: "", isCorrect: true }, { text: "", isCorrect: false }] });
const emptyTopic = (name = "Новая тема"): TopicDraft => ({ name, questions: [emptyQuestion()] });
const emptySection = (name = "Новый раздел"): SectionDraft => ({ name, quota: 1, readyVariant: false, topics: [emptyTopic()] });
const newBank = (type: TestType): BankDraft => ({
  title: "", type, examKind: type === TestType.EXAM ? ExamKind.PRE_EXAM : ExamKind.UNSPECIFIED,
  specialty: "", discipline: TestDiscipline.ANATOMY, faculty: UserStudentFaculty.PEDIATRIC,
  course: UserStudentCourse.THIRD, academicYear: "2026/27", season: "winter",
  variantCount: 1, durationMinutes: 20, excellentFromPercent: 90, goodFromPercent: 80, satisfactoryFromPercent: 70,
  sections: [emptySection("Раздел 1")],
});

export function BankManager({ category, canManageCurrent, canManageExam }: {
  category: "all" | "current" | "exam";
  canManageCurrent: boolean;
  canManageExam: boolean;
}) {
  const [banks, setBanks] = useState<TestBank[]>([]);
  const [variants, setVariants] = useState<TestBankVariant[]>([]);
  const [draft, setDraft] = useState<BankDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [typeFilter, setTypeFilter] = useState<TestType>(category === "exam" || category === "all" && !canManageCurrent ? TestType.EXAM : TestType.CURRENT);

  const reload = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await listTestBanks();
      setBanks(response.banks);
      setVariants(response.variants);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось загрузить банки вопросов");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const visibleBanks = useMemo(() => banks.filter((bank) => {
    if (category !== "all") return bank.type === (category === "exam" ? TestType.EXAM : TestType.CURRENT);
    return bank.type === typeFilter;
  }), [banks, category, typeFilter]);

  const openNew = () => {
    const type = category === "exam" ? TestType.EXAM : category === "current" ? TestType.CURRENT : canManageCurrent ? typeFilter : TestType.EXAM;
    setDraft(newBank(type));
    setError("");
  };

  const openEdit = (bank: TestBank) => setDraft({
    id: bank.id, revision: bank.revision, title: bank.title, type: bank.type, examKind: bank.examKind,
    specialty: bank.specialty, discipline: bank.discipline, faculty: bank.faculty, course: bank.course,
    academicYear: bank.academicYear, season: bank.season, variantCount: bank.variantCount,
    durationMinutes: bank.durationMinutes, excellentFromPercent: bank.excellentFromPercent,
    goodFromPercent: bank.goodFromPercent, satisfactoryFromPercent: bank.satisfactoryFromPercent,
    sections: bank.sections.map((section) => ({
      name: section.name, quota: section.quota, readyVariant: section.readyVariant,
      topics: section.topics.map((topic) => ({
        name: topic.name,
        questions: topic.questions.map((question) => ({
          prompt: question.prompt, options: question.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect })),
        })),
      })),
    })),
  });

  const updateDraft = (patch: Partial<BankDraft>) => setDraft((current) => current ? { ...current, ...patch } : current);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      await saveTestBank(draft);
      setNotice("Банк вопросов сохранён.");
      setDraft(null);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить банк");
    } finally {
      setBusy(false);
    }
  };

  const generate = async (bank: TestBank) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await generateTestBank(bank.id, bank.revision);
      setNotice(`Опубликовано тестов: ${result.length}. Каждый вариант сохранён в каталоге тестов.`);
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сформировать варианты");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (bank: TestBank) => {
    if (!window.confirm(`Удалить банк «${bank.title}»? Уже опубликованные тесты останутся в каталоге.`)) return;
    setBusy(true);
    setError("");
    try {
      await deleteTestBank(bank.id, bank.revision);
      setNotice("Банк удалён. Опубликованные тесты сохранены.");
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось удалить банк");
    } finally {
      setBusy(false);
    }
  };

  const availableCourses = educationCoursesByFaculty[draft?.faculty ?? UserStudentFaculty.PEDIATRIC] ?? [];

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="m-0 text-lg font-semibold text-slate-900">Банки вопросов</h2>
        <p className="mb-0 mt-1 text-sm text-slate-500">Сохраняйте вопросы по разделам и формируйте варианты по квотам.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {category === "all" && <select aria-label="Вид тестирования" className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700" value={typeFilter} onChange={(event) => setTypeFilter(Number(event.target.value) as TestType)}>
          {canManageCurrent && <option value={TestType.CURRENT}>Текущее тестирование</option>}
          {canManageExam && <option value={TestType.EXAM}>Экзаменационные тесты</option>}
        </select>}
        {!draft && <Button onClick={openNew} disabled={busy}><Plus className="mr-1.5 size-4" />Создать банк</Button>}
      </div>
    </div>

    {notice && <p role="status" className="m-0 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>}
    {error && <p role="alert" className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

    {draft ? <Card className="p-4 sm:p-5">
      <form className="space-y-5" onSubmit={(event) => void save(event)}>
        <div className="flex items-start justify-between gap-3">
          <div><h3 className="m-0 text-base font-semibold text-slate-900">{draft.id ? "Редактирование банка" : "Новый банк вопросов"}</h3><p className="mb-0 mt-1 text-sm text-slate-500">В вопросе 2–30 ответов и ровно один правильный.</p></div>
          <Button aria-label="Закрыть редактор" size="icon" variant="ghost" type="button" onClick={() => setDraft(null)}><X className="size-4" /></Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-sm font-medium text-slate-700 sm:col-span-2">Название банка<input required maxLength={255} className={inputClass} value={draft.title} onChange={(event) => updateDraft({ title: event.target.value })} placeholder="Например: Анатомия сердца" /></label>
          <label className="space-y-1 text-sm font-medium text-slate-700">Дисциплина<select className={inputClass} value={draft.discipline} onChange={(event) => updateDraft({ discipline: Number(event.target.value) as TestDiscipline })}><option value={TestDiscipline.ANATOMY}>Анатомия</option><option value={TestDiscipline.PATHOPHYSIOLOGY}>Патофизиология</option><option value={TestDiscipline.PHYSIOLOGY}>Физиология</option><option value={TestDiscipline.PEDAGOGY}>Педагогика и методика преподавания</option></select></label>
          <label className="space-y-1 text-sm font-medium text-slate-700">Вид теста<select className={inputClass} value={draft.type} onChange={(event) => updateDraft({ type: Number(event.target.value) as TestType, examKind: Number(event.target.value) === TestType.EXAM ? ExamKind.PRE_EXAM : ExamKind.UNSPECIFIED })}>{canManageCurrent && <option value={TestType.CURRENT}>Текущее тестирование</option>}{canManageExam && <option value={TestType.EXAM}>Экзаменационный тест</option>}</select></label>
          {draft.type === TestType.EXAM && <label className="space-y-1 text-sm font-medium text-slate-700">Категория экзамена<select className={inputClass} value={draft.examKind} onChange={(event) => updateDraft({ examKind: Number(event.target.value) as ExamKind })}><option value={ExamKind.PRE_EXAM}>Предэкзаменационное тестирование</option><option value={ExamKind.GIA}>ГИА</option></select></label>}
          <label className="space-y-1 text-sm font-medium text-slate-700">Факультет / программа<select className={inputClass} value={draft.faculty} onChange={(event) => { const faculty = Number(event.target.value) as UserStudentFaculty; const courses = educationCoursesByFaculty[faculty] ?? []; updateDraft({ faculty, course: courses[0] ?? UserStudentCourse.FIRST }); }}>
            {educationFacultyOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select></label>
          <label className="space-y-1 text-sm font-medium text-slate-700">Курс<select className={inputClass} value={draft.course} onChange={(event) => updateDraft({ course: Number(event.target.value) as UserStudentCourse })}>{availableCourses.map((course) => <option key={course} value={course}>{educationCourseTitle(course)}</option>)}</select></label>
          <label className="space-y-1 text-sm font-medium text-slate-700">Специальность<input required className={inputClass} value={draft.specialty} onChange={(event) => updateDraft({ specialty: event.target.value })} placeholder="Код и название программы" /></label>
          <label className="space-y-1 text-sm font-medium text-slate-700">Учебный год<input required maxLength={16} className={inputClass} value={draft.academicYear} onChange={(event) => updateDraft({ academicYear: event.target.value })} placeholder="2026/27" /></label>
          <label className="space-y-1 text-sm font-medium text-slate-700">Сессия<select className={inputClass} value={draft.season} onChange={(event) => updateDraft({ season: event.target.value })}><option value="winter">Зимняя</option><option value="summer">Летняя</option></select></label>
          <label className="space-y-1 text-sm font-medium text-slate-700">Вариантов<select className={inputClass} value={draft.variantCount} onChange={(event) => updateDraft({ variantCount: Number(event.target.value) })}>{Array.from({ length: 100 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</select></label>
          <label className="space-y-1 text-sm font-medium text-slate-700">Минут на попытку<input required min={1} max={600} type="number" className={inputClass} value={draft.durationMinutes} onChange={(event) => updateDraft({ durationMinutes: Number(event.target.value) })} /></label>
        </div>

        <div className="space-y-4">
          {draft.sections.map((section, sectionIndex) => <section key={sectionIndex} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4">
            <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_180px_auto_auto]">
              <label className="space-y-1 text-sm font-medium text-slate-700">{section.readyVariant ? "Название готового теста" : "Название раздела"}<input required className={inputClass} value={section.name} onChange={(event) => updateSection(setDraft, sectionIndex, { name: event.target.value })} /></label>
              <label className="space-y-1 text-sm font-medium text-slate-700">{section.readyVariant ? "Вопросов в тесте" : "Квота вопросов"}<input min={0} max={500} type="number" className={inputClass} disabled={section.readyVariant} value={section.readyVariant ? countQuestions(section) : section.quota} onChange={(event) => updateSection(setDraft, sectionIndex, { quota: Number(event.target.value) })} /></label>
              <label className="flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700"><input type="checkbox" checked={section.readyVariant} onChange={(event) => updateSection(setDraft, sectionIndex, { readyVariant: event.target.checked, quota: event.target.checked ? countQuestions(section) : Math.max(1, section.quota) })} />Отдельный готовый тест</label>
              <Button type="button" variant="ghost" size="icon" aria-label="Удалить раздел" disabled={draft.sections.length <= 1} onClick={() => setDraft((current) => current ? { ...current, sections: current.sections.filter((_, index) => index !== sectionIndex) } : current)}><Trash2 className="size-4 text-slate-500" /></Button>
            </div>
            <p className="m-0 text-xs text-slate-500">В разделе {countQuestions(section)} вопросов. В обычном варианте выберутся случайные вопросы без повторов внутри этого раздела.</p>
            <div className="space-y-3">
              {section.topics.map((topic, topicIndex) => <TopicEditor key={topicIndex} topic={topic} topicIndex={topicIndex} sectionIndex={sectionIndex} setDraft={setDraft} canRemove={section.topics.length > 1} />)}
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => updateSection(setDraft, sectionIndex, { topics: [...section.topics, emptyTopic(`Тема ${section.topics.length + 1}`)] })}><Plus className="mr-1 size-4" />Добавить тему</Button>
          </section>)}
          <Button type="button" variant="outline" onClick={() => setDraft((current) => current ? { ...current, sections: [...current.sections, emptySection(`Раздел ${current.sections.length + 1}`)] } : current)}><Plus className="mr-1.5 size-4" />Добавить раздел</Button>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
          <Button variant="outline" type="button" onClick={() => setDraft(null)}>Отмена</Button>
          <Button type="submit" disabled={busy}><Save className="mr-1.5 size-4" />Сохранить банк</Button>
        </div>
      </form>
    </Card> : loading ? <Card className="p-5 text-sm text-slate-500">Загружаю банки…</Card> : visibleBanks.length === 0 ? <Card className="p-5 text-sm text-slate-500">Банков вопросов пока нет.</Card> : <div className="grid gap-3 xl:grid-cols-2">
      {visibleBanks.map((bank) => {
        const bankVariants = variants.filter((variant) => variant.bankId === bank.id);
        const questionTotal = bank.sections.reduce((sum, section) => sum + countQuestions(section), 0);
        return <Card key={bank.id.toString()} className="space-y-3 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0"><p className="m-0 text-xs font-semibold uppercase tracking-wide text-violet-700">{bank.type === TestType.EXAM ? bank.examKind === ExamKind.GIA ? "ГИА" : "Предэкзаменационное тестирование" : "Текущее тестирование"}</p><h3 className="mb-0 mt-1 break-words text-base font-semibold text-slate-900">{bank.title}</h3><p className="mb-0 mt-1 text-sm text-slate-500">{disciplineTitle(bank.discipline)} · {educationFacultyOptionLabels[bank.faculty] ?? "Факультет"} · {educationCourseTitle(bank.course)}</p></div>
            <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">{questionTotal} вопросов</span>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs text-violet-800"><span className="rounded-md bg-violet-50 px-2 py-1">{bank.sections.length} разделов</span><span className="rounded-md bg-violet-50 px-2 py-1">{bank.variantCount} вариантов</span><span className="rounded-md bg-violet-50 px-2 py-1">{bank.durationMinutes} мин.</span><span className="rounded-md bg-violet-50 px-2 py-1">Редакция {bank.revision.toString()}</span></div>
          {bankVariants.length > 0 && <div className="space-y-1 border-t border-slate-100 pt-2"><p className="m-0 text-xs font-medium text-slate-500">Опубликованные тесты</p><div className="flex flex-wrap gap-1.5">{bankVariants.map((variant) => <span key={variant.id.toString()} className="rounded-md bg-emerald-50 px-2 py-1 text-xs text-emerald-800">{variant.title}</span>)}</div></div>}
          <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3"><Button size="sm" variant="outline" disabled={busy} onClick={() => openEdit(bank)}><Pencil className="mr-1.5 size-3.5" />Изменить банк</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => void remove(bank)}><Trash2 className="mr-1.5 size-3.5" />Удалить</Button><Button size="sm" disabled={busy} onClick={() => void generate(bank)}><Dices className="mr-1.5 size-3.5" />Сформировать тесты</Button></div>
        </Card>;
      })}
    </div>}
  </div>;
}

function TopicEditor({ topic, topicIndex, sectionIndex, setDraft, canRemove }: {
  topic: TopicDraft; topicIndex: number; sectionIndex: number;
  setDraft: Dispatch<SetStateAction<BankDraft | null>>; canRemove: boolean;
}) {
  return <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
    <div className="flex items-end gap-2"><label className="min-w-0 flex-1 space-y-1 text-xs font-medium text-slate-600">Тема<input className={inputClass} value={topic.name} onChange={(event) => updateTopic(setDraft, sectionIndex, topicIndex, { name: event.target.value })} /></label><Button type="button" size="icon" variant="ghost" aria-label="Удалить тему" disabled={!canRemove} onClick={() => setDraft((current) => current ? { ...current, sections: current.sections.map((section, index) => index === sectionIndex ? { ...section, topics: section.topics.filter((_, i) => i !== topicIndex) } : section) } : current)}><Trash2 className="size-4 text-slate-500" /></Button></div>
    {topic.questions.map((question, questionIndex) => <div key={questionIndex} className="space-y-2 rounded-lg bg-slate-50 p-3">
      <div className="flex items-start gap-2"><span className="grid size-6 shrink-0 place-items-center rounded-md bg-white text-xs font-semibold text-slate-500">{questionIndex + 1}</span><textarea required className={`${inputClass} min-h-16 flex-1 resize-y py-2`} value={question.prompt} placeholder="Текст вопроса" onChange={(event) => updateQuestion(setDraft, sectionIndex, topicIndex, questionIndex, { prompt: event.target.value })} /><Button type="button" size="icon" variant="ghost" aria-label="Удалить вопрос" disabled={topic.questions.length <= 1} onClick={() => setDraft((current) => current ? { ...current, sections: current.sections.map((section, si) => si === sectionIndex ? { ...section, topics: section.topics.map((item, ti) => ti === topicIndex ? { ...item, questions: item.questions.filter((_, qi) => qi !== questionIndex) } : item) } : section) } : current)}><Trash2 className="size-4 text-slate-500" /></Button></div>
      <div className="space-y-1.5 pl-8">{question.options.map((option, optionIndex) => <div key={optionIndex} className="flex items-center gap-2"><input aria-label={`Правильный ответ ${optionIndex + 1}`} type="radio" name={`bank-${sectionIndex}-${topicIndex}-${questionIndex}`} checked={option.isCorrect} onChange={() => updateOption(setDraft, sectionIndex, topicIndex, questionIndex, optionIndex, true)} /><input required className={`${inputClass} min-w-0 flex-1`} value={option.text} placeholder={`Вариант ${optionIndex + 1}`} onChange={(event) => updateOption(setDraft, sectionIndex, topicIndex, questionIndex, optionIndex, undefined, event.target.value)} /><Button type="button" size="icon" variant="ghost" aria-label="Удалить вариант" disabled={question.options.length <= 2} onClick={() => setDraft((current) => current ? { ...current, sections: current.sections.map((section, si) => si === sectionIndex ? { ...section, topics: section.topics.map((item, ti) => ti === topicIndex ? { ...item, questions: item.questions.map((q, qi) => qi === questionIndex ? { ...q, options: q.options.filter((_, oi) => oi !== optionIndex) } : q) } : item) } : section) } : current)}><X className="size-4 text-slate-400" /></Button></div>)}
        <Button type="button" size="sm" variant="ghost" disabled={question.options.length >= 30} onClick={() => setDraft((current) => current ? { ...current, sections: current.sections.map((section, si) => si === sectionIndex ? { ...section, topics: section.topics.map((item, ti) => ti === topicIndex ? { ...item, questions: item.questions.map((q, qi) => qi === questionIndex ? { ...q, options: [...q.options, { text: "", isCorrect: false }] } : q) } : item) } : section) } : current)}><Plus className="mr-1 size-3.5" />Добавить вариант</Button>
      </div>
    </div>)}
    <Button type="button" size="sm" variant="outline" onClick={() => setDraft((current) => current ? { ...current, sections: current.sections.map((section, si) => si === sectionIndex ? { ...section, topics: section.topics.map((item, ti) => ti === topicIndex ? { ...item, questions: [...item.questions, emptyQuestion()] } : item) } : section) } : current)}><Plus className="mr-1 size-3.5" />Добавить вопрос</Button>
  </section>;
}

function updateSection(setDraft: Dispatch<SetStateAction<BankDraft | null>>, sectionIndex: number, patch: Partial<SectionDraft>) {
  setDraft((current) => current ? { ...current, sections: current.sections.map((section, index) => index === sectionIndex ? { ...section, ...patch } : section) } : current);
}

function updateTopic(setDraft: Dispatch<SetStateAction<BankDraft | null>>, sectionIndex: number, topicIndex: number, patch: Partial<TopicDraft>) {
  setDraft((current) => current ? { ...current, sections: current.sections.map((section, si) => si === sectionIndex ? { ...section, topics: section.topics.map((topic, ti) => ti === topicIndex ? { ...topic, ...patch } : topic) } : section) } : current);
}

function updateQuestion(setDraft: Dispatch<SetStateAction<BankDraft | null>>, sectionIndex: number, topicIndex: number, questionIndex: number, patch: Partial<QuestionDraft>) {
  setDraft((current) => current ? { ...current, sections: current.sections.map((section, si) => si === sectionIndex ? { ...section, topics: section.topics.map((topic, ti) => ti === topicIndex ? { ...topic, questions: topic.questions.map((question, qi) => qi === questionIndex ? { ...question, ...patch } : question) } : topic) } : section) } : current);
}

function updateOption(setDraft: Dispatch<SetStateAction<BankDraft | null>>, sectionIndex: number, topicIndex: number, questionIndex: number, optionIndex: number, correct?: boolean, text?: string) {
  setDraft((current) => current ? { ...current, sections: current.sections.map((section, si) => si === sectionIndex ? { ...section, topics: section.topics.map((topic, ti) => ti === topicIndex ? { ...topic, questions: topic.questions.map((question, qi) => qi === questionIndex ? { ...question, options: question.options.map((option, oi) => ({ ...option, ...(text !== undefined && oi === optionIndex ? { text } : {}), ...(correct !== undefined ? { isCorrect: oi === optionIndex && correct } : {}) })) } : question) } : topic) } : section) } : current);
}

function countQuestions(section: { topics: { questions: unknown[] }[] }) { return section.topics.reduce((count, topic) => count + topic.questions.length, 0); }

function disciplineTitle(discipline: TestDiscipline) {
  if (discipline === TestDiscipline.PATHOPHYSIOLOGY) return "Патофизиология";
  if (discipline === TestDiscipline.PHYSIOLOGY) return "Физиология";
  if (discipline === TestDiscipline.PEDAGOGY) return "Педагогика и методика преподавания";
  return "Анатомия";
}

const inputClass = "block h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-normal text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100";
