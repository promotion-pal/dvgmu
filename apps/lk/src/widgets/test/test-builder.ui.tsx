import { bytesToDataURL } from "./testing.utils";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { AlertCircle, ArrowLeft, BookOpen, CheckCircle2, ChevronLeft, ChevronRight, Copy, Plus, RotateCcw, Shuffle, X } from "lucide-react";
import { TestDiscipline, TestType, copyTestSection, fetchTest, importTestDocument, uploadTestImage, listTeachingSubjects } from "./test.api";
import type { Test, TestSummary } from "./test.api";
import { UserStudentCourse, UserStudentFaculty } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { educationCourseTitle, educationCoursesByFaculty, educationFacultyOptions, educationSpecialtyOptions } from "@/widgets/education/education.catalog";
import { educationDisciplineCatalog } from "@/widgets/education/education.disciplines.data";
import { Button } from "@/shared/ui/button";
import { CommonPopover } from "@/shared/components/menu";
import { Card } from "@/shared/ui/card";
import { useTestingLanguage } from "@/widgets/test/testing-i18n";
import type { TestDraft, TestCategory, TestBuilderSectionDraft, TestBuilderQuestionDraft } from "./testing.types";
import { Field, TestingPagination, inputClass, questionNumber } from "./test-common.ui";
import { sectionQuestionPools, disciplineTitle, errorMessage, testCategoryTitle, questionCountTitle, testDisciplineCode, testRequiresSingleAnswer } from "./testing.utils";
import { useCommonAccess } from "@/shared/components/wrapper";
import { UserPermission } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { useUserProvider } from "@/widgets/session";
import { readBuilderDraft, serializeBuilderDraft, writeBuilderDraft, type BuilderDraft } from "./testing-draft";
import { TestingSteps } from "./testing-workspace.ui";


export function TestBuilder({ category, initialTest, selection, cloning = false, availableBanks = [], busy, onCancel, onCreate }: { category: TestCategory; availableBanks?: TestSummary[]; initialTest?: Test; selection?: import("./test-selection.ui").TestSelection; cloning?: boolean; busy: boolean; onCancel: () => void; onCreate: (input: TestDraft, structure?: { section: string; questionCount: number }[]) => Promise<boolean> }) {
  const { tr } = useTestingLanguage();
  const { hasPermission } = useCommonAccess();
  const scopedCurrent = category.type === TestType.CURRENT && !hasPermission(UserPermission.TEST_MANAGE);
  const [allowedSubjects, setAllowedSubjects] = useState<string[] | null>(null);
  const [subjectError, setSubjectError] = useState("");
  useEffect(() => {
    if (!scopedCurrent) return;
    let live = true;
    listTeachingSubjects().then((items) => { if (live) setAllowedSubjects(items); })
      .catch((cause) => { if (live) { setAllowedSubjects([]); setSubjectError(errorMessage(cause)); } });
    return () => { live = false; };
  }, [scopedCurrent]);
  const userId = useUserProvider((state) => state.user?.id);
  const isGia = category.type === TestType.GIA;
  const singleCorrectAnswer = testRequiresSingleAnswer(category.type);
  const draftKey = userId === undefined ? "" : "fesmu-test-draft:" + JSON.stringify([
    userId.toString(), category.type, cloning ? "clone" : initialTest ? "edit" : "new", initialTest?.id.toString() ?? "",
    selection?.faculty ?? "", selection?.course ?? "", selection?.subject ?? "",
  ]);
  const [original] = useState<BuilderDraft>(() => {
    const initialSections = initialBuilderSections(initialTest);
    return {
      title: cloning && initialTest ? initialTest.title + " (копия)" : initialTest?.title ?? "",
      subject: selection?.subject ?? initialTest?.subject ?? "",
      faculty: selection?.faculty ?? initialTest?.faculty ?? "",
      course: selection?.course ?? initialTest?.course ?? "",
      excellent: initialTest?.excellentFromPercent ?? 90, good: initialTest?.goodFromPercent ?? 80,
      satisfactory: initialTest?.satisfactoryFromPercent ?? 70,
      sections: initialSections, questions: initialBuilderQuestions(initialTest),
      structure: Object.fromEntries(initialSections.flatMap((section) => {
        const quota = initialTest?.sectionQuotas.find((item) => item.section === section.title);
        return quota ? [[section.id, quota.questionCount]] : [];
      })),
      structureEnabled: category.type !== TestType.PRE_EXAM || Boolean(initialTest?.sectionQuotas.length), step: 0,
    };
  });
  const [restored] = useState(() => readBuilderDraft(draftKey));
  const [title, setTitle] = useState(() => restored?.title ?? original.title);
  const [subject, setSubject] = useState(() => restored?.subject ?? original.subject);
  const [faculty, setFaculty] = useState<UserStudentFaculty | "">(() => restored?.faculty ?? original.faculty);
  const [course, setCourse] = useState<UserStudentCourse | "">(() => restored?.course ?? original.course);
  const selectedSpecialty = educationSpecialtyOptions.find((item) => item.facultyCode === faculty);
  const [excellentFromPercent, setExcellentFromPercent] = useState(() => restored?.excellent ?? original.excellent);
  const [goodFromPercent, setGoodFromPercent] = useState(() => restored?.good ?? original.good);
  const [satisfactoryFromPercent, setSatisfactoryFromPercent] = useState(() => restored?.satisfactory ?? original.satisfactory);
  const [gradeError, setGradeError] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState("");
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [importedQuestionCount, setImportedQuestionCount] = useState<number | null>(null);
  const [sectionError, setSectionError] = useState("");
  const [sectionNameError, setSectionNameError] = useState("");
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [sectionPage, setSectionPage] = useState(1);
  const [sectionPageSize, setSectionPageSize] = useState(25);
  const [questionPage, setQuestionPage] = useState(1);
  const [questionPageSize, setQuestionPageSize] = useState(10);
  const [sections, setSections] = useState(() => restored?.sections ?? original.sections);
  const [questions, setQuestions] = useState(() => restored?.questions ?? original.questions);
  const [structure, setStructure] = useState<Record<string, number>>(() => restored?.structure ?? original.structure);
  const [structureEnabled, setStructureEnabled] = useState(() => restored?.structureEnabled ?? original.structureEnabled);
  const [step, setStep] = useState(() => Math.max(0, Math.min(2, restored?.step ?? 0)));
  const [draftStatus, setDraftStatus] = useState<"idle" | "restored" | "saved" | "error">(restored ? "restored" : "idle");
  const savedRef = useRef(false);
  const baseline = useMemo(() => serializeBuilderDraft(original), [original]);
  const snapshot = useMemo<BuilderDraft>(() => ({
    title, subject, faculty, course, excellent: excellentFromPercent, good: goodFromPercent,
    satisfactory: satisfactoryFromPercent, sections, questions, structure, structureEnabled, step,
  }), [title, subject, faculty, course, excellentFromPercent, goodFromPercent, satisfactoryFromPercent, sections, questions, structure, structureEnabled, step]);
  const latest = useRef(snapshot);
  useEffect(() => {
    latest.current = snapshot;
    if (!draftKey || savedRef.current) return;
    const timer = window.setTimeout(() => {
      const value = serializeBuilderDraft(snapshot);
      if (value === baseline) return;
      setDraftStatus(writeBuilderDraft(draftKey, value) ? "saved" : "error");
    }, 500);
    return () => window.clearTimeout(timer);
  }, [snapshot, draftKey, baseline]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!savedRef.current && serializeBuilderDraft(latest.current) !== baseline) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const beforeNavigation = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
      const link = event.target.closest("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.target || link.hasAttribute("download")) return;
      const destination = new URL(link.href, window.location.href);
      if (destination.origin !== window.location.origin || destination.href === window.location.href) return;
      if (!savedRef.current && serializeBuilderDraft(latest.current) !== baseline &&
        !window.confirm(tr("Закрыть редактор? Черновик останется в этой вкладке."))) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", beforeNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", beforeNavigation, true);
      const value = serializeBuilderDraft(latest.current);
      if (!savedRef.current && value !== baseline) writeBuilderDraft(draftKey, value);
    };
  }, [draftKey, baseline, tr]);
  const sectionImportInputRef = useRef<HTMLInputElement | null>(null);
  const nextDraftId = useRef(0);
  const createDraftId = useCallback((kind: "section" | "question") => `new-${kind}-${Date.now()}-${nextDraftId.current++}-${Math.random().toString(36).slice(2, 8)}`, []);
  const disciplineOptionSet = new Set(educationDisciplineCatalog
    .filter((entry) => faculty !== "" && course !== "" && entry.facultyCode === faculty && entry.course === course)
    .map((entry) => entry.subject));
  if (category.type === TestType.CURRENT && course === UserStudentCourse.FIRST) disciplineOptionSet.add("Анатомия");
  if (scopedCurrent) {
    const allowed = new Set((allowedSubjects ?? []).map((value) => value.trim().toLocaleLowerCase()));
    for (const value of disciplineOptionSet) if (!allowed.has(value.trim().toLocaleLowerCase())) disciplineOptionSet.delete(value);
  }
  const disciplineOptions = [...disciplineOptionSet].sort((a, b) => a.localeCompare(b, "ru"));
  if (initialTest && subject === initialTest.subject && faculty === initialTest.faculty && course === initialTest.course && !disciplineOptions.includes(subject)) disciplineOptions.unshift(subject);

  const handleImportDocument = async (event: ChangeEvent<HTMLInputElement>, targetSectionId?: string) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImportError("");
    setImportWarnings([]);
    setImportedQuestionCount(null);
    if (file.size > 20 * 1024 * 1024) {
      setImportError("Размер документа не должен превышать 20 МБ.");
      return;
    }
    setImportBusy(true);
    try {
      const imported = await importTestDocument(file.name, new Uint8Array(await file.arrayBuffer()), category.type);
      const skippedEmpty = imported.questions.length - imported.questions.filter((question) =>
        question.prompt.trim() && question.options.filter((option) => option.text.trim()).length >= 2 && question.options.some((option) => option.isCorrect && option.text.trim()),
      ).length;
      const importedQuestions = imported.questions.flatMap((question) => {
        const prompt = question.prompt.trim();
        const options = question.options.filter((option) => option.text.trim()).map((option) => ({ text: option.text.trim(), isCorrect: option.isCorrect }));
        if (!prompt || options.length < 2 || !options.some((option) => option.isCorrect)) return [];
        return [{ ...question, prompt, options, section: question.section.trim() || "Раздел 1" }];
      });
      if (!importedQuestions.length) {
        setImportError("В документе не найдено вопросов с текстом, двумя ответами и отмеченным правильным ответом.");
        return;
      }
      if (targetSectionId) {
        setQuestionPage(1);
        const importedQuestionDrafts = importedQuestions.map((question) => ({
          id: createDraftId("question"),
          prompt: question.prompt,
          sectionId: targetSectionId,
          imageFileIds: question.imageFileIds,
          imagePreviews: question.previewImages.map((image) => bytesToDataURL(image.mimeType, image.content)),
          options: question.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect })),
        }));
        setQuestions((current) => [...current.filter((question) => !isBlankQuestionDraft(question)), ...importedQuestionDrafts]);
        setActiveSectionId(targetSectionId);
      } else {
        setSectionPage(1);
        setQuestionPage(1);
        const sectionEntries = normalizeBuilderSectionNames(importedQuestions.map((question) => question.section));
        const importSections = sectionEntries.map((section, index) => ({ id: `import-section-${index}`, title: section.title }));
        const sectionIds = new Map(sectionEntries.flatMap((section, index) => section.sources.map((source) => [source, importSections[index].id] as const)));
        setSections(importSections);
        setQuestions(importedQuestions.map((question) => ({
          id: createDraftId("question"),
          prompt: question.prompt,
          sectionId: sectionIds.get(question.section.trim()) ?? importSections[0].id,
          imageFileIds: question.imageFileIds,
          imagePreviews: question.previewImages.map((image) => bytesToDataURL(image.mimeType, image.content)),
          options: question.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect })),
        })));
        setActiveSectionId(null);
      }
      setSectionError("");
      setImportedQuestionCount(importedQuestions.length);
      setImportWarnings(skippedEmpty ? [...imported.warnings, `Пропущено пустых или неполных вопросов: ${skippedEmpty}.`] : imported.warnings);
      setTitle((current) => current.trim() ? current : file.name.replace(/\.[^.]+$/, ""));
    } catch (cause) {
      setImportError(errorMessage(cause));
    } finally {
      setImportBusy(false);
    }
  };

  const addSection = () => {
    const id = createDraftId("section");
    setSections((current) => [...current, { id, title: nextBuilderSectionTitle(current) }]);
    setSectionPage(Math.max(1, Math.ceil((sections.length + 1) / sectionPageSize)));
    setQuestionPage(1);
    setActiveSectionId(id);
    setSectionError("");
    setSectionNameError("");
  };
  const removeSection = (sectionId: string) => {
    const section = sections.find((item) => item.id === sectionId);
    if (!section) return;
    const sectionQuestions = questions.filter((question) => question.sectionId === sectionId);
    const hasContent = sectionQuestions.some((question) => question.prompt.trim() || question.imageFileIds.length > 0 || question.imagePreviews.length > 0 || question.options.some((option) => option.text.trim()));
    if (hasContent && !window.confirm(tr`Удалить раздел «${section.title.trim() || tr("Без названия")}» и его вопросы?`)) return;
    setSections((current) => current.filter((section) => section.id !== sectionId));
    setSectionPage((page) => Math.min(page, Math.max(1, Math.ceil((sections.length - 1) / sectionPageSize))));
    setQuestions((current) => current.filter((question) => question.sectionId !== sectionId));
    setActiveSectionId(null);
    setSectionError("");
    setSectionNameError("");
  };
  const appendCopiedSection = (title: string, copied: Awaited<ReturnType<typeof copyTestSection>>) => {
    const id = createDraftId("section");
    const names = new Set(sections.map((section) => section.title.trim().toLocaleLowerCase("ru")));
    let unique = title;
    for (let n = 1; names.has(unique.toLocaleLowerCase("ru")); n += 1) unique = title + " (копия " + n + ")";
    setSections((current) => [...current, { id, title: unique }]);
    setQuestions((current) => [...current, ...copied.map((question) => ({
      id: createDraftId("question"), prompt: question.prompt, sectionId: id,
      imageFileIds: [...question.imageFileIds], imagePreviews: [],
      options: question.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect })),
    }))]);
    setSectionPage(Math.max(1, Math.ceil((sections.length + 1) / sectionPageSize)));
    setActiveSectionId(null); setCopyDialogOpen(false);
  };
  const cloneSection = (sectionId: string) => {
    const source = sections.find((section) => section.id === sectionId);
    if (!source) return;
    const id = createDraftId("section");
    const names = new Set(sections.map((section) => section.title.trim().toLocaleLowerCase("ru")));
    let title = source.title.trim() + " (копия)";
    for (let n = 2; names.has(title.toLocaleLowerCase("ru")); n += 1) title = source.title.trim() + " (копия " + n + ")";
    setSections((current) => [...current, { id, title }]);
    setQuestions((current) => [...current, ...current.filter((question) => question.sectionId === sectionId).map((question) => ({
      ...question, id: createDraftId("question"), sectionId: id, options: question.options.map((option) => ({ ...option })),
    }))]);
    setSectionPage(Math.max(1, Math.ceil((sections.length + 1) / sectionPageSize)));
    setActiveSectionId(null);
  };
  const updateSectionTitle = (sectionId: string, title: string) => {
    setSections((current) => current.map((section) => section.id === sectionId ? { ...section, title } : section));
    const normalized = title.trim().toLocaleLowerCase("ru");
    setSectionNameError(!normalized ? "Название раздела не может быть пустым." : sections.some((section) => section.id !== sectionId && section.title.trim().toLocaleLowerCase("ru") === normalized) ? "Такое название уже есть у другого раздела." : "");
  };
  const updateQuestion = useCallback((questionId: string, patch: Partial<Omit<TestBuilderQuestionDraft, "id">>) => setQuestions((current) => current.map((question) => question.id === questionId ? { ...question, ...patch } : question)), []);
  const uploadImage = useCallback(async (questionId: string, file: File) => {
    if (file.size > 5 * 1024 * 1024) throw new Error("Размер фото не должен превышать 5 МиБ.");
    const content = new Uint8Array(await file.arrayBuffer());
    const stored = await uploadTestImage(file.name, content, category.type);
    setQuestions((current) => current.map((question) => question.id === questionId ? { ...question, imageFileIds: [...question.imageFileIds, stored.id], imagePreviews: [...question.imagePreviews, bytesToDataURL(stored.mimeType || file.type, content)] } : question));
  }, [category.type]);
  const updateOption = useCallback((questionId: string, optionIndex: number, text: string) => setQuestions((current) => current.map((question) => question.id === questionId ? { ...question, options: question.options.map((option, j) => j === optionIndex ? { ...option, text } : option) } : question)), []);
  const shuffleSectionOptions = useCallback((sectionId: string) => setQuestions((current) => current.map((question) => {
    if (question.sectionId !== sectionId || question.options.length < 2) return question;
    const options = [...question.options];
    for (let index = options.length - 1; index > 0; index -= 1) {
      const otherIndex = Math.floor(Math.random() * (index + 1));
      [options[index], options[otherIndex]] = [options[otherIndex], options[index]];
    }
    if (options.every((option, index) => option === question.options[index])) {
      const first = options.shift();
      if (first) options.push(first);
    }
    return { ...question, options };
  })), []);
  const toggleCorrect = useCallback((questionId: string, optionIndex: number) => setQuestions((current) => current.map((question) => {
    if (question.id !== questionId) return question;
    if (singleCorrectAnswer) return { ...question, options: question.options.map((option, j) => ({ ...option, isCorrect: j === optionIndex })) };
    if (question.options[optionIndex]?.isCorrect && question.options.filter((option) => option.isCorrect).length === 1) return question;
    return { ...question, options: question.options.map((option, j) => j === optionIndex ? { ...option, isCorrect: !option.isCorrect } : option) };
  })), [singleCorrectAnswer]);
  const addQuestion = useCallback((sectionId: string) => {
    const sectionCount = questions.reduce((count, question) => count + Number(question.sectionId === sectionId), 0);
    setQuestionPage(Math.floor(sectionCount / questionPageSize) + 1);
    const question: TestBuilderQuestionDraft = { id: createDraftId("question"), prompt: "", sectionId, imageFileIds: [], imagePreviews: [], options: [{ text: "", isCorrect: true }, { text: "", isCorrect: false }] };
    setQuestions((current) => [...current, question]);
  }, [createDraftId, questionPageSize, questions]);
  const openSection = (sectionId: string) => {
    setQuestionPage(1);
    setActiveSectionId(sectionId);
    if (!questions.some((question) => question.sectionId === sectionId)) addQuestion(sectionId);
  };
  const addOption = useCallback((questionId: string) => setQuestions((current) => current.map((question) => question.id === questionId ? { ...question, options: [...question.options, { text: "", isCorrect: false }] } : question)), []);
  const removeQuestion = useCallback((questionId: string) => setQuestions((current) => current.length > 1 ? current.filter((question) => question.id !== questionId) : current), []);
  const removeOption = useCallback((questionId: string, optionIndex: number) => setQuestions((current) => current.map((question) => {
    if (question.id !== questionId || question.options.length <= 2) return question;
    const removedCorrect = question.options[optionIndex]?.isCorrect;
    const options = question.options.filter((_, j) => j !== optionIndex);
    if (removedCorrect && !options.some((option) => option.isCorrect)) options[0] = { ...options[0], isCorrect: true };
    return { ...question, options };
  })), []);

  const validateDetails = () => {
    const testSubject = isGia ? selectedSpecialty?.label ?? "" : subject;
    if (!title.trim() || !testSubject || faculty === "" || course === "") {
      setStep(0);
      return false;
    }
    if (excellentFromPercent <= goodFromPercent || goodFromPercent <= satisfactoryFromPercent) {
      setGradeError("Пороги должны идти по убыванию: отлично, хорошо, удовлетворительно.");
      setStep(0);
      return false;
    }
    setGradeError("");
    return true;
  };
  const validateContent = () => {
    if (questions.length === 0) {
      setSectionError("Добавьте хотя бы один вопрос.");
      setStep(1);
      return false;
    }
    const unnamedSection = sections.find((section) => !section.title.trim());
    if (unnamedSection) {
      setActiveSectionId(unnamedSection.id);
      setSectionNameError("Укажите название для каждого раздела.");
      setStep(1);
      return false;
    }
    const duplicateSection = sections.find((section, index) => sections.slice(0, index).some((previous) => previous.title.trim().toLocaleLowerCase("ru") === section.title.trim().toLocaleLowerCase("ru")));
    if (duplicateSection) {
      setActiveSectionId(duplicateSection.id);
      setSectionNameError("Названия разделов должны отличаться.");
      setStep(1);
      return false;
    }
    setSectionNameError("");
    const incompleteQuestion = questions.find((question) => !question.prompt.trim() || question.options.some((option) => !option.text.trim()) || !question.options.some((option) => option.isCorrect));
    if (incompleteQuestion) {
      setActiveSectionId(incompleteQuestion.sectionId);
      const index = questions.filter((question) => question.sectionId === incompleteQuestion.sectionId).findIndex((question) => question.id === incompleteQuestion.id);
      setQuestionPage(Math.floor(index / questionPageSize) + 1);
      setSectionError("Заполните текст вопроса и варианты ответа, затем отметьте правильный ответ.");
      setStep(1);
      return false;
    }
    setSectionError("");
    return true;
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!validateDetails()) return;
    if (step === 0) { setStep(1); return; }
    if (!validateContent()) return;
    if (step === 1) { setStep(2); return; }
    if (structureEnabled && structureTotal < 1) {
      setSectionError("Выберите хотя бы один вопрос для структуры.");
      return;
    }
    const success = await onCreate({
      title: title.trim(), subject: isGia ? selectedSpecialty?.label ?? "" : subject, discipline: isGia ? TestDiscipline.UNSPECIFIED : testDisciplineCode(subject), faculty: faculty as UserStudentFaculty, course: course as UserStudentCourse, ...category,
      excellentFromPercent, goodFromPercent, satisfactoryFromPercent,
      questions: questions.map((question) => ({ prompt: question.prompt.trim(), section: sections.find((section) => section.id === question.sectionId)?.title.trim() ?? "", imageFileIds: question.imageFileIds, options: question.options.map((option) => ({ text: option.text.trim(), isCorrect: option.isCorrect })) })),
    }, structureEnabled ? structureRows.filter((row) => row.count > 0).map((row) => ({ section: row.title, questionCount: row.count })) : undefined);
    if (success) {
      savedRef.current = true;
      writeBuilderDraft(draftKey, null);
    }
  };
  const activeSection = sections.find((section) => section.id === activeSectionId) ?? null;
  const activeSectionTitle = activeSection?.title.trim() || (sections.length === 1 ? "Раздел 1" : "Без раздела");
  const sectionQuestionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const question of questions) counts.set(question.sectionId, (counts.get(question.sectionId) ?? 0) + 1);
    return counts;
  }, [questions]);
  const structureRows = sections.map((section) => {
    const available = sectionQuestionCounts.get(section.id) ?? 0;
    return { id: section.id, title: section.title.trim(), available, count: Math.min(available, Math.max(0, structure[section.id] ?? available)) };
  });
  const structureTotal = structureRows.reduce((total, row) => total + row.count, 0);
  const draftStatusText = draftStatus === "error"
    ? tr("Не удалось сохранить черновик в браузере.")
    : draftStatus === "restored"
      ? tr("Черновик восстановлен в этой вкладке.")
      : tr("Черновик сохранён в этой вкладке.");
  const cancel = () => {
    if (serializeBuilderDraft(snapshot) !== baseline && !window.confirm(tr("Закрыть редактор? Черновик останется в этой вкладке."))) return;
    writeBuilderDraft(draftKey, serializeBuilderDraft(snapshot) === baseline ? null : serializeBuilderDraft(snapshot));
    savedRef.current = true;
    onCancel();
  };
  const resetDraft = () => {
    if (!window.confirm(tr("Удалить черновик и вернуть исходные данные?"))) return;
    writeBuilderDraft(draftKey, null);
    setTitle(original.title); setSubject(original.subject); setFaculty(original.faculty); setCourse(original.course);
    setExcellentFromPercent(original.excellent); setGoodFromPercent(original.good); setSatisfactoryFromPercent(original.satisfactory);
    setSections(original.sections); setQuestions(original.questions); setStructure(original.structure);
    setStructureEnabled(original.structureEnabled); setStep(0); setDraftStatus("idle");
    setActiveSectionId(null); setSectionError(""); setSectionNameError(""); setGradeError("");
  };
  const sectionPageCount = Math.max(1, Math.ceil(sections.length / sectionPageSize));
  const currentSectionPage = Math.min(sectionPage, sectionPageCount);
  const visibleSections = sections.slice((currentSectionPage - 1) * sectionPageSize, currentSectionPage * sectionPageSize);
  const activeSectionQuestions = useMemo(() => activeSection ? questions.filter((question) => question.sectionId === activeSection.id) : [], [activeSection?.id, questions]);
  const questionPageCount = Math.max(1, Math.ceil(activeSectionQuestions.length / questionPageSize));
  const currentQuestionPage = Math.min(questionPage, questionPageCount);
  const questionPageOffset = (currentQuestionPage - 1) * questionPageSize;
  const visibleQuestions = activeSectionQuestions.slice(questionPageOffset, questionPageOffset + questionPageSize);
  const handleRemoveQuestion = (questionId: string) => {
    const removesQuestion = questions.length > 1 && activeSectionQuestions.some((question) => question.id === questionId);
    const remaining = activeSectionQuestions.length - Number(removesQuestion);
    const pageCount = Math.max(1, Math.ceil(remaining / questionPageSize));
    setQuestionPage((page) => Math.min(page, pageCount));
    removeQuestion(questionId);
  };
  const canRemoveActiveSection = activeSection !== null;

  return <Card className="w-full border-0 p-0 shadow-none ring-0">
    <form className="space-y-6 p-4 sm:p-6" onSubmit={submit}>
      <header className="flex items-start justify-between gap-3">
        <div><h2 className="m-0 text-lg font-semibold text-slate-900">{cloning ? tr("Копирование банка") : initialTest ? tr("Редактирование теста") : category.type === TestType.CURRENT ? tr("Новый тест текущего контроля") : tr`Новый экзаменационный тест · ${tr(testCategoryTitle(category.type))}`}</h2></div>
        <Button aria-label={tr("Закрыть редактор")} className="shrink-0 gap-2" type="button" variant="outline" onClick={cancel}><ArrowLeft aria-hidden="true" className="size-4" />{tr("Назад")}</Button>
      </header>
      <TestingSteps steps={["Основные сведения", "Разделы и вопросы", "Структура и сохранение"]} current={step} />
      {draftStatus !== "idle" && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
        <span className={`inline-flex min-w-0 items-center gap-2 text-sm ${draftStatus === "error" ? "text-red-700" : "text-slate-600"}`} role="status">
          {draftStatus === "error" ? <AlertCircle aria-hidden="true" className="size-5 shrink-0 text-red-600" /> : draftStatus === "restored" ? <RotateCcw aria-hidden="true" className="size-5 shrink-0 text-blue-600" /> : <CheckCircle2 aria-hidden="true" className="size-5 shrink-0 text-emerald-600" />}
          <span>{draftStatusText}</span>
        </span>
        <Button className="shrink-0 gap-2" type="button" variant="outline" size="sm" onClick={resetDraft}><RotateCcw aria-hidden="true" className="size-4" />{tr("Сбросить черновик")}</Button>
      </div>}
      {step === 0 && <>
      <div className={`grid gap-4 ${isGia ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2"}`}>
        <Field label={tr("Название теста")}><input className={inputClass} required maxLength={180} value={title} onChange={(event) => setTitle(event.target.value)} placeholder={isGia ? tr("Например, ГИА: Педиатрия") : tr("Например, Анатомия: контрольная работа")} /></Field>
        {isGia ? <Field label={tr("Специальность")}><select className={inputClass} required value={faculty} onChange={(event) => { setFaculty(event.target.value === "" ? "" : Number(event.target.value) as UserStudentFaculty); setCourse(""); setSubject(""); }}><option value="">{tr("Выберите специальность")}</option>{educationSpecialtyOptions.map((item) => <option key={item.facultyCode} value={item.facultyCode}>{tr(item.label)}</option>)}</select></Field> : <Field label={tr("Факультет")}><select className={inputClass} required value={faculty} onChange={(event) => { setFaculty(event.target.value === "" ? "" : Number(event.target.value) as UserStudentFaculty); setCourse(""); setSubject(""); }}><option value="">{tr("Выберите факультет")}</option>{educationFacultyOptions.map((item) => <option key={item.value} value={item.value}>{tr(item.label)}</option>)}</select></Field>}
        <Field label={tr("Курс")}><select className={inputClass} required disabled={faculty === ""} value={course} onChange={(event) => { const nextCourse = event.target.value === "" ? "" : Number(event.target.value) as UserStudentCourse; setCourse(nextCourse); if (subject && !educationDisciplineCatalog.some((entry) => entry.facultyCode === faculty && entry.course === nextCourse && entry.subject === subject)) setSubject(""); }}><option value="">{tr("Выберите курс")}</option>{(faculty === "" ? [] : educationCoursesByFaculty[faculty] ?? []).map((value) => <option key={value} value={value}>{tr(educationCourseTitle(value))}</option>)}</select></Field>
        {subjectError && <p role="alert" className="text-red-600">{subjectError}</p>}
        {scopedCurrent && allowedSubjects?.length === 0 && !subjectError && <p className="testing-help">{tr("Для вашей кафедры не назначены дисциплины.")}</p>}
        {!isGia && <Field label={tr("Дисциплина")}><select className={inputClass} required disabled={faculty === "" || course === ""} value={subject} onChange={(event) => setSubject(event.target.value)}><option value="">{faculty === "" ? tr("Сначала выберите факультет") : course === "" ? tr("Сначала выберите курс") : tr("Выберите дисциплину")}</option>{disciplineOptions.map((value) => <option key={value} value={value}>{tr(value)}</option>)}</select></Field>}
      </div>
      <section className="space-y-4 border-t border-slate-100 pt-5">
        <header><h3 className="m-0 text-sm font-semibold text-slate-800">{tr("Пороги оценок")}</h3><p className="mb-0 mt-1 text-xs text-slate-500">{tr("Минимальный процент правильных ответов для каждой оценки.")}</p></header>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={tr("Отлично, от %")}><input className={inputClass} type="number" min={1} max={100} required value={excellentFromPercent} onChange={(event) => setExcellentFromPercent(Number(event.target.value))} /></Field>
          <Field label={tr("Хорошо, от %")}><input className={inputClass} type="number" min={1} max={100} required value={goodFromPercent} onChange={(event) => setGoodFromPercent(Number(event.target.value))} /></Field>
          <Field label={tr("Удовлетворительно, от %")}><input className={inputClass} type="number" min={1} max={100} required value={satisfactoryFromPercent} onChange={(event) => setSatisfactoryFromPercent(Number(event.target.value))} /></Field>
        </div>
        {gradeError && <p className="m-0 text-sm text-red-700" role="alert">{tr(gradeError)}</p>}
      </section>
      </>}
      {step === 1 && <>
      {copyDialogOpen && <SectionCopyDialog banks={availableBanks.filter((bank) => bank.type === category.type && bank.variantSourceTestId === 0n && !bank.archived)} onClose={() => setCopyDialogOpen(false)} onCopy={appendCopiedSection} />}
      <section className="space-y-4" aria-label={activeSection ? tr`Вопросы раздела ${activeSectionTitle}` : tr("Разделы теста")}>
        {!activeSection ? <>
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div><h3 className="m-0 text-sm font-semibold text-slate-800">{category.type === TestType.GIA ? tr("Структура ГИА") : tr("Разделы теста")}</h3><p className="mb-0 mt-1 text-xs text-slate-500">{tr("Откройте раздел, чтобы добавить в него вопросы и ответы.")}</p></div>
            <div className="flex flex-wrap gap-2">
              <Button className="h-9" type="button" variant="outline" onClick={() => setCopyDialogOpen(true)}><Copy className="size-4" />{tr("Копировать из банка")}</Button>
              <Button className="h-9" type="button" variant="outline" onClick={addSection}><Plus className="size-4" />{tr("Добавить раздел")}</Button>
              <label className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 ${importBusy ? "pointer-events-none opacity-60" : ""}`}>
                <input accept=".txt,.docx" className="sr-only" disabled={importBusy} onChange={(event) => void handleImportDocument(event)} type="file" />
                <BookOpen aria-hidden="true" className="size-4" />{importBusy ? tr("Импортирую…") : tr("Импортировать документ")}
              </label>
            </div>
          </header>
          {importError && <p className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{tr(importError)}</p>}
          {importedQuestionCount !== null && <p className="m-0 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800" role="status">{tr("Документ загружен: 1 тест,")} {tr(questionCountTitle(importedQuestionCount))}.</p>}
          {importWarnings.length > 0 && <div className="space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">{importWarnings.map((warning, index) => <p className="m-0" key={index}>{tr(warning)}</p>)}</div>}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {visibleSections.map((section) => {
              const questionCount = sectionQuestionCounts.get(section.id) ?? 0;
              const title = section.title.trim() || (sections.length === 1 ? "Раздел 1" : "Без раздела");
              return <button className="group flex min-h-24 items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-violet-300 hover:bg-violet-50/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600" key={section.id} onClick={() => openSection(section.id)} type="button">
                <span className="testing-card-icon"><BookOpen aria-hidden="true" /></span>
                <span className="min-w-0 flex-1"><span className="block font-semibold text-slate-900">{title}</span><span className="mt-0.5 block text-sm text-slate-500">{tr(questionCountTitle(questionCount))}</span></span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-violet-700" />
              </button>;
            })}
          </div>
          {sections.length > 10 && <TestingPagination page={currentSectionPage} pageCount={sectionPageCount} pageSize={sectionPageSize} totalItems={sections.length} onPageChange={setSectionPage} onPageSizeChange={(size) => { setSectionPageSize(size); setSectionPage(1); }} />}
          {sectionError && <p className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{tr(sectionError)}</p>}
        </> : <div className="space-y-4">
          <header className="flex flex-wrap items-end gap-3">
            <Button className="h-10 shrink-0 gap-2 px-3 text-sm" type="button" variant="outline" onClick={() => setActiveSectionId(null)}><ChevronLeft aria-hidden="true" className="size-4" />{tr("К разделам")}</Button>
            <div className="min-w-[220px] flex-1 space-y-1">
              <label className="flex items-center justify-between gap-3 text-xs font-medium text-slate-600" htmlFor={`section-title-${activeSection.id}`}><span>{tr("Название раздела")}</span><span className="shrink-0 text-[11px] font-normal text-slate-500">{tr(questionCountTitle(activeSectionQuestions.length))}</span></label>
              <input aria-describedby={sectionNameError ? `section-title-error-${activeSection.id}` : undefined} aria-invalid={Boolean(sectionNameError)} className={`${inputClass} h-10 w-full text-sm font-semibold`} id={`section-title-${activeSection.id}`} maxLength={120} required value={activeSection.title} onChange={(event) => updateSectionTitle(activeSection.id, event.target.value)} placeholder={tr("Например, Раздел 1")} />
            </div>
            <input ref={sectionImportInputRef} accept=".txt,.docx" className="sr-only" tabIndex={-1} disabled={importBusy} onChange={(event) => void handleImportDocument(event, activeSection.id)} type="file" />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" className="testing-primary" onClick={() => addQuestion(activeSection.id)}><Plus aria-hidden="true" className="size-4" />{tr("Добавить вопрос")}</Button>
              <Button type="button" variant="outline" disabled={importBusy} onClick={() => sectionImportInputRef.current?.click()}><BookOpen aria-hidden="true" className="size-4" />{importBusy ? tr("Импортирую…") : tr("Импорт вопросов")}</Button>
              <CommonPopover comfortable triggerLabel={tr("Действия")} items={[
              { label: tr("Перемешать ответы раздела"), icon: <Shuffle aria-hidden="true" className="size-4" />, disabled: !activeSectionQuestions.some((question) => question.options.length > 1), onClick: () => shuffleSectionOptions(activeSection.id) },
              { label: tr("Копировать раздел"), icon: <Copy aria-hidden="true" className="size-4" />, onClick: () => cloneSection(activeSection.id) },
              { label: tr("Удалить раздел"), icon: <X aria-hidden="true" className="size-4" />, style: "text-red-700 focus:bg-red-50 focus:text-red-800", disabled: !canRemoveActiveSection, onClick: () => removeSection(activeSection.id) },
            ]} /></div>
          </header>
          {sectionNameError && <p className="m-0 text-sm text-red-700" id={`section-title-error-${activeSection.id}`} role="alert">{tr(sectionNameError)}</p>}
          {importError && <p className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{tr(importError)}</p>}
          {importedQuestionCount !== null && <p className="m-0 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800" role="status">{tr("Импортировано вопросов:")} {tr(questionCountTitle(importedQuestionCount))}.</p>}
          {importWarnings.length > 0 && <div className="space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">{importWarnings.map((warning, index) => <p className="m-0" key={index}>{tr(warning)}</p>)}</div>}
          {sectionError && <p className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{tr(sectionError)}</p>}
          {activeSectionQuestions.length === 0 ? <p className="m-0 rounded-lg bg-white px-3 py-3 text-sm text-slate-500">{tr("В этом разделе пока нет вопросов. Добавьте первый вопрос.")}</p> : <div className="space-y-3">
            {visibleQuestions.map((question, pageIndex) => <MemoTestQuestionEditor key={question.id} question={question} number={questionNumber(questionPageOffset + pageIndex, isGia)} singleAnswer={singleCorrectAnswer} canRemoveQuestion={questions.length > 1} onUpdateQuestion={updateQuestion} onToggleCorrect={toggleCorrect} onUpdateOption={updateOption} onRemoveOption={removeOption} onAddOption={addOption} onRemoveQuestion={handleRemoveQuestion} onUploadImage={uploadImage} onRemoveImage={(questionId, imageIndex) => updateQuestion(questionId, { imageFileIds: question.imageFileIds.filter((_, i) => i !== imageIndex), imagePreviews: question.imagePreviews.filter((_, i) => i !== imageIndex) })} />)}
          </div>}
          {activeSectionQuestions.length > 10 && <TestingPagination page={currentQuestionPage} pageCount={questionPageCount} pageSize={questionPageSize} totalItems={activeSectionQuestions.length} onPageChange={setQuestionPage} onPageSizeChange={(size) => { setQuestionPageSize(size); setQuestionPage(1); }} />}
        </div>}
      </section>
      </>}
      {step === 2 && <section className="testing-panel space-y-4">
        <header><h3 className="m-0 text-base font-semibold">{tr("Проверьте структуру теста")}</h3>
          <p className="mb-0 mt-1 testing-help">{title} · {tr(questionCountTitle(questions.length))}</p>
        </header>
        {category.type === TestType.PRE_EXAM && !initialTest?.sectionQuotas.length && <label className="flex items-center gap-3">
          <input type="checkbox" checked={structureEnabled} onChange={(event) => setStructureEnabled(event.target.checked)} />
          {tr("Настроить распределение по разделам")}
        </label>}
        {structureEnabled ? <>
          <p className="m-0 testing-help">{tr("Укажите число вопросов из каждого раздела. Вариант формируется при выдаче сессии.")}</p>
          <div className="space-y-2">{structureRows.map((row) => <div key={row.id} className="grid items-center gap-2 border-b border-slate-200 py-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div><strong>{row.title}</strong><p className="m-0 testing-help">{tr("В банке:")} {row.available}</p></div>
            <label className="flex items-center gap-2">{tr("В вариант")}
              <input aria-label={tr`Число вопросов из раздела ${row.title}`} className={`${inputClass} !w-24`} type="number" min={0} max={row.available} step={1} value={row.count}
                onChange={(event) => setStructure((current) => ({ ...current, [row.id]: Math.max(0, Math.min(row.available, Math.trunc(Number(event.target.value) || 0))) }))} />
            </label>
          </div>)}</div>
          <p className="m-0 font-semibold">{tr("Выбрано вопросов:")} {structureTotal}</p>
        </> : <p className="m-0 testing-help">{tr("В сессию войдут все вопросы теста.")}</p>}
        {sectionError && <p className="m-0 text-red-700" role="alert">{tr(sectionError)}</p>}
      </section>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4">
        <span className="text-sm text-slate-500">{tr("Всего вопросов:")} {tr(questionCountTitle(questions.length))}</span>
        <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" onClick={step ? () => setStep(step - 1) : cancel}>{step ? tr("Назад") : tr("Отмена")}</Button>
          {step < 2 ? <Button type="submit" className="testing-primary">{tr("Далее")}</Button>
            : <Button type="submit" className="testing-primary" disabled={busy || (structureEnabled && structureTotal < 1)}>{busy ? tr("Сохраняю…") : initialTest ? tr("Сохранить изменения") : tr("Сохранить тест")}</Button>}</div>
      </div>
    </form>
  </Card>;
}

const MemoTestQuestionEditor = memo(function TestQuestionEditor({ question, number, singleAnswer, canRemoveQuestion, onUpdateQuestion, onToggleCorrect, onUpdateOption, onRemoveOption, onAddOption, onRemoveQuestion, onUploadImage, onRemoveImage }: {
  question: TestBuilderQuestionDraft;
  number: string;
  singleAnswer: boolean;
  canRemoveQuestion: boolean;
  onUpdateQuestion: (questionId: string, patch: Partial<Omit<TestBuilderQuestionDraft, "id">>) => void;
  onToggleCorrect: (questionId: string, optionIndex: number) => void;
  onUpdateOption: (questionId: string, optionIndex: number, text: string) => void;
  onRemoveOption: (questionId: string, optionIndex: number) => void;
  onAddOption: (questionId: string) => void;
  onRemoveQuestion: (questionId: string) => void;
  onUploadImage: (questionId: string, file: File) => Promise<void>;
  onRemoveImage: (questionId: string, imageIndex: number) => void;
}) {
  const { tr } = useTestingLanguage();
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageError, setImageError] = useState("");
  return <article className="rounded-lg border border-slate-200 bg-white p-3 sm:p-4">
    <div className="mb-3 flex items-center justify-between gap-3"><h4 className="m-0 text-sm font-semibold text-slate-800">{tr("Вопрос")} {number}</h4><Button className="h-8 px-2 text-slate-500" variant="ghost" type="button" onClick={() => onRemoveQuestion(question.id)} disabled={!canRemoveQuestion}>{tr("Удалить")}</Button></div>
    <Field label={tr("Текст вопроса")}><textarea className={`${inputClass} h-auto min-h-20 resize-y py-2`} required value={question.prompt} onChange={(event) => onUpdateQuestion(question.id, { prompt: event.target.value })} placeholder={tr("Введите текст вопроса")} /></Field>
    <div className="mt-3 space-y-2">
      <label className="block text-xs font-medium text-slate-600">{tr("Фото к вопросу")}</label>
      <input accept="image/jpeg,image/png,image/gif,image/webp" className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-blue-700" disabled={uploadingImage} onChange={async (event) => {
        const input = event.currentTarget;
        const file = input.files?.[0];
        input.value = "";
        if (!file) return;
        setUploadingImage(true); setImageError("");
        try { await onUploadImage(question.id, file); } catch (cause) { setImageError(errorMessage(cause)); } finally { setUploadingImage(false); }
      }} type="file" />
      {question.imageFileIds.length > 0 && <p className="m-0 text-xs text-slate-500">{tr("Сохранено в Files:")} {question.imageFileIds.length} {tr("фото")}</p>}
      {question.imageFileIds.length > 0 && <div className="flex flex-wrap gap-2">{question.imageFileIds.map((id, index) => <div className="relative" key={id.toString()}>{question.imagePreviews[index] ? <img alt={tr`Иллюстрация к вопросу ${number}`} className="h-24 max-w-48 rounded-md border border-slate-200 object-contain" src={question.imagePreviews[index]} /> : <div className="grid h-24 min-w-32 place-items-center rounded-md border border-slate-200 bg-slate-50 px-3 text-xs text-slate-500">{tr("Фото из Files")}</div>}<button aria-label={tr("Удалить фото из вопроса")} className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-full bg-white text-slate-600 shadow ring-1 ring-slate-200" onClick={() => onRemoveImage(question.id, index)} type="button"><X className="size-3.5" /></button></div>)}</div>}
      {imageError && <p className="m-0 text-xs text-red-700" role="alert">{tr(imageError)}</p>}
      <p className="m-0 text-[11px] text-slate-500">{tr("JPEG, PNG, GIF или WebP, до 5 МиБ. Files проверит содержимое изображения.")}</p>
    </div>
    <fieldset className="mt-4 space-y-2">
      <legend className="sr-only">{tr("Варианты ответа")}</legend>
      {question.options.map((option, optionIndex) => <div className="flex items-center gap-2" key={optionIndex}>
        <input aria-label={tr`Вариант ${optionIndex + 1} правильный`} checked={option.isCorrect} className="size-4 accent-blue-700" name={singleAnswer ? `correct-answer-${question.id}` : undefined} onChange={() => onToggleCorrect(question.id, optionIndex)} type={singleAnswer ? "radio" : "checkbox"} />
        <input className={`${inputClass} flex-1`} required value={option.text} onChange={(event) => onUpdateOption(question.id, optionIndex, event.target.value)} placeholder={tr`Вариант ${optionIndex + 1}`} />
        <Button aria-label={tr`Удалить вариант ${optionIndex + 1}`} className="size-8 p-0 text-slate-500" disabled={question.options.length <= 2} type="button" variant="ghost" onClick={() => onRemoveOption(question.id, optionIndex)}><X className="size-4" /></Button>
      </div>)}
      <Button className="h-8 px-2 text-blue-700" type="button" variant="ghost" onClick={() => onAddOption(question.id)}><Plus className="size-4" />{tr("Добавить вариант")}</Button>
    </fieldset>
  </article>;
});

function normalizeBuilderSectionNames(names: string[]) {
  const uniqueNames = [...new Set(names.map((name) => name.trim()))];
  if (uniqueNames.length === 0) uniqueNames.push("");
  const usedTitles = new Set(uniqueNames.filter(Boolean).map((name) => name.toLocaleLowerCase("ru")));
  const entries: { sources: string[]; title: string }[] = [];
  let nextNumber = 1;
  for (const source of uniqueNames) {
    if (source) {
      const existing = entries.find((entry) => entry.title.toLocaleLowerCase("ru") === source.toLocaleLowerCase("ru"));
      if (existing) existing.sources.push(source);
      else entries.push({ sources: [source], title: source });
      continue;
    }
    while (usedTitles.has(`раздел ${nextNumber}`)) nextNumber += 1;
    const title = `Раздел ${nextNumber++}`;
    usedTitles.add(title.toLocaleLowerCase("ru"));
    entries.push({ sources: [source], title });
  }
  return entries;
}

function isBlankQuestionDraft(question: TestBuilderQuestionDraft) {
  return !question.prompt.trim() && question.imageFileIds.length === 0 && question.options.every((option) => !option.text.trim());
}

function nextBuilderSectionTitle(sections: TestBuilderSectionDraft[]) {
  const used = new Set(sections.map((section) => section.title.trim().toLocaleLowerCase("ru")));
  let number = 1;
  while (used.has(`раздел ${number}`)) number += 1;
  return `Раздел ${number}`;
}

function initialBuilderSections(test?: Test): TestBuilderSectionDraft[] {
  return normalizeBuilderSectionNames((test?.questions ?? []).map((question) => question.section)).map(({ title }, index) => ({ id: `section-${index}`, title }));
}

function initialBuilderQuestions(test?: Test): TestBuilderQuestionDraft[] {
  const sectionIds = new Map(normalizeBuilderSectionNames((test?.questions ?? []).map((question) => question.section)).flatMap((section, index) => section.sources.map((source) => [source, `section-${index}`] as const)));
  if (!test?.questions.length) return [];
  return test.questions.map((question, index) => ({
    id: `question-${index}`,
    prompt: question.prompt,
    sectionId: sectionIds.get(question.section.trim()) ?? "section-0",
    imageFileIds: question.imageFileIds,
    imagePreviews: [],
    options: question.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect })),
  }));
}

function SectionCopyDialog({ banks, onClose, onCopy }: { banks: TestSummary[]; onClose: () => void; onCopy: (title: string, questions: Awaited<ReturnType<typeof copyTestSection>>) => void }) {
  const { tr } = useTestingLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const [bankId, setBankId] = useState("");
  const [bank, setBank] = useState<Test | null>(null);
  const [section, setSection] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let cancelled = false;
    setBank(null); setSection(""); setError("");
    if (bankId) {
      setBusy(true);
      void fetchTest(BigInt(bankId)).then((value) => { if (!cancelled) setBank(value); })
        .catch((cause) => { if (!cancelled) setError(errorMessage(cause)); })
        .finally(() => { if (!cancelled) setBusy(false); });
    } else setBusy(false);
    return () => { cancelled = true; };
  }, [bankId]);
  const copy = async () => {
    if (!bank || !section || busy) return;
    setBusy(true); setError("");
    try { onCopy(section, await copyTestSection(bank.id, section)); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  };
  return <dialog ref={dialog} className="m-auto w-[min(36rem,calc(100%-2rem))] rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/50" onCancel={(event) => { if (busy) event.preventDefault(); else onClose(); }}>
    <div className="space-y-4">
      <h2 className="m-0 text-lg font-semibold">{tr("Копировать из банка")}</h2>
      <Field label={tr("Поиск по названию")}><input className={inputClass} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tr("Введите название теста")} /></Field>
      <Field label={tr("Банк тестов")}><select className={inputClass} value={bankId} onChange={(event) => setBankId(event.target.value)}>
        <option value="">{tr("Выберите банк")}</option>
        {banks.filter((item) => item.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).map((item) => <option value={item.id.toString()} key={item.id.toString()}>{item.title} · {tr(disciplineTitle(item.discipline, item.subject))} · {item.course}</option>)}
      </select></Field>
      {bank && <Field label={tr("Раздел")}><select className={inputClass} value={section} onChange={(event) => setSection(event.target.value)}>
        <option value="">{tr("Выберите раздел")}</option>
        {sectionQuestionPools(bank).filter((pool) => pool.section).map((pool) => <option key={pool.section} value={pool.section}>{pool.label} · {pool.available}</option>)}
      </select></Field>}
      {error && <p className="text-sm text-red-700" role="alert">{tr(error)}</p>}
      <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={busy} onClick={onClose}>{tr("Отмена")}</Button>
        <Button type="button" disabled={busy || !section} onClick={() => void copy()}>{busy ? tr("Загрузка…") : tr("Копировать раздел")}</Button></div>
    </div>
  </dialog>;
}
