import {
  TestDiscipline,
  TestType,
  ExamKind,
  type Test,
  importTestDocument,
  uploadTestImage,
} from "./test.api";
import type { UserStudentFaculty, UserStudentCourse } from "@fesmu/contract/mdm/enum/user.enum_pb";
import {
  questionImages,
  testImageTypes,
  testImageSizeMiB,
  bytesToDataURL,
} from "./testing-images";
import {
  testRequiresSingleAnswer,
  disciplineTitle,
  errorMessage,
  testDisciplineCode,
  examKindTitle,
  inputClass,
  questionCountTitle,
  questionNumber,
} from "./testing.utils";
import {
  useState,
  useRef,
  useCallback,
  type ChangeEvent,
  type FormEvent,
  useMemo,
  memo,
} from "react";
import {
  educationSpecialtyOptions,
  educationFacultyOptions,
  educationCoursesByFaculty,
  educationCourseTitle,
} from "@/features/campus/widgets/education/education.catalog";
import {
  educationDisciplineCatalog,
} from "@/features/campus/widgets/education/education.disciplines.data";
import { Card } from "@/shared/ui/card";
import { Button } from "@/shared/ui/button";
import { ArrowLeft, Plus, BookOpen, ChevronRight, ChevronLeft, Shuffle, X } from "lucide-react";
import { Field, TabButton } from "./testing-shared.ui";
import { Pagination } from "@/features/campus/shared/components/pagination/pagination";
import { CommonPopover } from "@/features/campus/shared/components/menu";

export type TestDraft = {
  title: string;
  subject: string;
  discipline: TestDiscipline;
  faculty: UserStudentFaculty;
  course: UserStudentCourse;
  excellentFromPercent: number;
  goodFromPercent: number;
  satisfactoryFromPercent: number;
  type: TestType;
  examKind: ExamKind;
  questions: {
    prompt: string;
    section: string;
    imageFileIds: bigint[];
    options: { text: string; isCorrect: boolean }[];
  }[];
};

export type TestCategory = { type: TestType; examKind: ExamKind };

type TestBuilderSectionDraft = { id: string; title: string };

type TestBuilderQuestionDraft = {
  id: string;
  prompt: string;
  sectionId: string;
  images: ReturnType<typeof questionImages>;
  options: { text: string; isCorrect: boolean }[];
};

export function TestBuilder({
  category,
  initialTest,
  busy,
  onCancel,
  onCreate,
}: {
  category: TestCategory;
  initialTest?: Test;
  busy: boolean;
  onCancel: () => void;
  onCreate: (input: TestDraft) => Promise<void>;
}) {
  const isGia = category.type === TestType.EXAM && category.examKind === ExamKind.GIA;
  const singleCorrectAnswer = testRequiresSingleAnswer(category.type, category.examKind);
  const [title, setTitle] = useState(() => initialTest?.title ?? "");
  const [subject, setSubject] = useState(
    () =>
      initialTest?.subject ||
      disciplineTitle(initialTest?.discipline ?? TestDiscipline.UNSPECIFIED),
  );
  const [faculty, setFaculty] = useState<UserStudentFaculty | "">(() => initialTest?.faculty ?? "");
  const [course, setCourse] = useState<UserStudentCourse | "">(() => initialTest?.course ?? "");
  const selectedSpecialty = educationSpecialtyOptions.find((item) => item.facultyCode === faculty);
  const [excellentFromPercent, setExcellentFromPercent] = useState(
    () => initialTest?.excellentFromPercent ?? 90,
  );
  const [goodFromPercent, setGoodFromPercent] = useState(() => initialTest?.goodFromPercent ?? 80);
  const [satisfactoryFromPercent, setSatisfactoryFromPercent] = useState(
    () => initialTest?.satisfactoryFromPercent ?? 70,
  );
  const [gradeError, setGradeError] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState("");
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [importedQuestionCount, setImportedQuestionCount] = useState<number | null>(null);
  const [sectionError, setSectionError] = useState("");
  const [sectionNameError, setSectionNameError] = useState("");
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [builderTab, setBuilderTab] = useState<"sections" | "questions">("sections");
  const [sectionPage, setSectionPage] = useState(1);
  const [sectionPageSize, setSectionPageSize] = useState(25);
  const [questionPage, setQuestionPage] = useState(1);
  const [questionPageSize, setQuestionPageSize] = useState(10);
  const [sections, setSections] = useState(() => initialBuilderSections(initialTest));
  const [questions, setQuestions] = useState(() => initialBuilderQuestions(initialTest));
  const sectionImportInputRef = useRef<HTMLInputElement | null>(null);
  const nextDraftId = useRef(0);
  const createDraftId = useCallback(
    (kind: "section" | "question") => `new-${kind}-${nextDraftId.current++}`,
    [],
  );
  const disciplineOptionSet = new Set(
    educationDisciplineCatalog
      .filter(
        (entry) =>
          faculty !== "" &&
          course !== "" &&
          entry.facultyCode === faculty &&
          entry.course === course,
      )
      .map((entry) => entry.subject),
  );

  const disciplineOptions = [...disciplineOptionSet].sort((a, b) => a.localeCompare(b, "ru"));
  if (
    initialTest &&
    subject === initialTest.subject &&
    faculty === initialTest.faculty &&
    course === initialTest.course &&
    disciplineOptions.length > 0 &&
    !disciplineOptions.includes(subject)
  )
    disciplineOptions.unshift(subject);

  const handleImportDocument = async (
    event: ChangeEvent<HTMLInputElement>,
    targetSectionId?: string,
  ) => {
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
      const imported = await importTestDocument(
        file.name,
        new Uint8Array(await file.arrayBuffer()),
        category.type,
      );
      const skippedEmpty =
        imported.questions.length -
        imported.questions.filter(
          (question) =>
            question.prompt.trim() &&
            question.options.filter((option) => option.text.trim()).length >= 2 &&
            question.options.some((option) => option.isCorrect && option.text.trim()),
        ).length;
      const importedQuestions = imported.questions.flatMap((question) => {
        const prompt = question.prompt.trim();
        const options = question.options
          .filter((option) => option.text.trim())
          .map((option) => ({ text: option.text.trim(), isCorrect: option.isCorrect }));
        if (!prompt || options.length < 2 || !options.some((option) => option.isCorrect)) return [];
        return [{ ...question, prompt, options, section: question.section.trim() || "Раздел 1" }];
      });
      if (!importedQuestions.length) {
        setImportError(
          "В документе не найдено вопросов с текстом, двумя ответами и отмеченным правильным ответом.",
        );
        return;
      }
      if (targetSectionId) {
        setQuestionPage(1);
        const importedQuestionDrafts = importedQuestions.map((question) => ({
          id: createDraftId("question"),
          prompt: question.prompt,
          sectionId: targetSectionId,
          images: questionImages(question),
          options: question.options.map((option) => ({
            text: option.text,
            isCorrect: option.isCorrect,
          })),
        }));
        setQuestions((current) => [
          ...current.filter((question) => !isBlankQuestionDraft(question)),
          ...importedQuestionDrafts,
        ]);
        setActiveSectionId(targetSectionId);
      } else {
        setSectionPage(1);
        setQuestionPage(1);
        const sectionEntries = normalizeBuilderSectionNames(
          importedQuestions.map((question) => question.section),
        );
        const importSections = sectionEntries.map((section, index) => ({
          id: `import-section-${index}`,
          title: section.title,
        }));
        const sectionIds = new Map(
          sectionEntries.flatMap((section, index) =>
            section.sources.map((source) => [source, importSections[index].id] as const),
          ),
        );
        setSections(importSections);
        setQuestions(
          importedQuestions.map((question) => ({
            id: createDraftId("question"),
            prompt: question.prompt,
            sectionId: sectionIds.get(question.section.trim()) ?? importSections[0].id,
            images: questionImages(question),
            options: question.options.map((option) => ({
              text: option.text,
              isCorrect: option.isCorrect,
            })),
          })),
        );
        setActiveSectionId(null);
      }
      setSectionError("");
      setImportedQuestionCount(importedQuestions.length);
      setImportWarnings(
        skippedEmpty
          ? [...imported.warnings, `Пропущено пустых или неполных вопросов: ${skippedEmpty}.`]
          : imported.warnings,
      );
      setTitle((current) => (current.trim() ? current : file.name.replace(/\.[^.]+$/, "")));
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
    const hasContent = sectionQuestions.some(
      (question) =>
        question.prompt.trim() ||
        question.images.length > 0 ||
        question.options.some((option) => option.text.trim()),
    );
    if (
      hasContent &&
      !window.confirm(`Удалить раздел «${section.title.trim() || "Без названия"}» и его вопросы?`)
    )
      return;
    setSections((current) => current.filter((section) => section.id !== sectionId));
    setSectionPage((page) =>
      Math.min(page, Math.max(1, Math.ceil((sections.length - 1) / sectionPageSize))),
    );
    setQuestions((current) => current.filter((question) => question.sectionId !== sectionId));
    setActiveSectionId(null);
    setBuilderTab("sections");
    setSectionError("");
    setSectionNameError("");
  };
  const updateSectionTitle = (sectionId: string, title: string) => {
    setSections((current) =>
      current.map((section) => (section.id === sectionId ? { ...section, title } : section)),
    );
    const normalized = title.trim().toLocaleLowerCase("ru");
    setSectionNameError(
      !normalized
        ? "Название раздела не может быть пустым."
        : sections.some(
              (section) =>
                section.id !== sectionId &&
                section.title.trim().toLocaleLowerCase("ru") === normalized,
            )
          ? "Такое название уже есть у другого раздела."
          : "",
    );
  };
  const updateQuestion = useCallback(
    (questionId: string, patch: Partial<Omit<TestBuilderQuestionDraft, "id">>) =>
      setQuestions((current) =>
        current.map((question) =>
          question.id === questionId ? { ...question, ...patch } : question,
        ),
      ),
    [],
  );
  const uploadImage = useCallback(
    async (questionId: string, file: File) => {
      if (file.type && !testImageTypes.includes(file.type)) {
        throw new Error("Выберите изображение JPEG, PNG или WebP.");
      }
      if (file.size > testImageSizeMiB * 1024 * 1024) {
        throw new Error(`Размер фото не должен превышать ${testImageSizeMiB} МиБ.`);
      }
      const content = new Uint8Array(await file.arrayBuffer());
      const stored = await uploadTestImage(file.name, content, category.type);
      setQuestions((current) =>
        current.map((question) =>
          question.id === questionId
            ? {
                ...question,
                images: [
                  ...question.images,
                  { id: stored.id, preview: bytesToDataURL(stored.mimeType || file.type, content) },
                ],
              }
            : question,
        ),
      );
    },
    [category.type],
  );
  const updateOption = useCallback(
    (questionId: string, optionIndex: number, text: string) =>
      setQuestions((current) =>
        current.map((question) =>
          question.id === questionId
            ? {
                ...question,
                options: question.options.map((option, j) =>
                  j === optionIndex ? { ...option, text } : option,
                ),
              }
            : question,
        ),
      ),
    [],
  );
  const shuffleSectionOptions = useCallback(
    (sectionId: string) =>
      setQuestions((current) =>
        current.map((question) => {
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
        }),
      ),
    [],
  );
  const toggleCorrect = useCallback(
    (questionId: string, optionIndex: number) =>
      setQuestions((current) =>
        current.map((question) => {
          if (question.id !== questionId) return question;
          if (singleCorrectAnswer)
            return {
              ...question,
              options: question.options.map((option, j) => ({
                ...option,
                isCorrect: j === optionIndex,
              })),
            };
          if (
            question.options[optionIndex]?.isCorrect &&
            question.options.filter((option) => option.isCorrect).length === 1
          )
            return question;
          return {
            ...question,
            options: question.options.map((option, j) =>
              j === optionIndex ? { ...option, isCorrect: !option.isCorrect } : option,
            ),
          };
        }),
      ),
    [singleCorrectAnswer],
  );
  const addQuestion = useCallback(
    (sectionId: string) => {
      const sectionCount = questions.reduce(
        (count, question) => count + Number(question.sectionId === sectionId),
        0,
      );
      setQuestionPage(Math.floor(sectionCount / questionPageSize) + 1);
      const question: TestBuilderQuestionDraft = {
        id: createDraftId("question"),
        prompt: "",
        sectionId,
        images: [],
        options: [
          { text: "", isCorrect: true },
          { text: "", isCorrect: false },
        ],
      };
      setQuestions((current) => [...current, question]);
    },
    [createDraftId, questionPageSize, questions],
  );
  const openSection = (sectionId: string) => {
    setQuestionPage(1);
    setActiveSectionId(sectionId);
    setBuilderTab("questions");
    if (!questions.some((question) => question.sectionId === sectionId)) addQuestion(sectionId);
  };
  const addOption = useCallback(
    (questionId: string) =>
      setQuestions((current) =>
        current.map((question) =>
          question.id === questionId
            ? { ...question, options: [...question.options, { text: "", isCorrect: false }] }
            : question,
        ),
      ),
    [],
  );
  const removeQuestion = useCallback(
    (questionId: string) =>
      setQuestions((current) =>
        current.length > 1 ? current.filter((question) => question.id !== questionId) : current,
      ),
    [],
  );
  const removeOption = useCallback(
    (questionId: string, optionIndex: number) =>
      setQuestions((current) =>
        current.map((question) => {
          if (question.id !== questionId || question.options.length <= 2) return question;
          const removedCorrect = question.options[optionIndex]?.isCorrect;
          const options = question.options.filter((_, j) => j !== optionIndex);
          if (removedCorrect && !options.some((option) => option.isCorrect))
            options[0] = { ...options[0], isCorrect: true };
          return { ...question, options };
        }),
      ),
    [],
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const testSubject = isGia ? (selectedSpecialty?.label ?? "") : subject.trim();
    if (testSubject === "" || faculty === "" || course === "") return;
    if (excellentFromPercent <= goodFromPercent || goodFromPercent <= satisfactoryFromPercent) {
      setGradeError("Пороги должны идти по убыванию: отлично, хорошо, удовлетворительно.");
      return;
    }
    if (questions.length === 0) {
      setSectionError("Добавьте хотя бы один вопрос.");
      return;
    }
    const unnamedSection = sections.find((section) => !section.title.trim());
    if (unnamedSection) {
      setActiveSectionId(unnamedSection.id);
      setBuilderTab("questions");
      setSectionNameError("Укажите название для каждого раздела.");
      return;
    }
    const duplicateSection = sections.find((section, index) =>
      sections
        .slice(0, index)
        .some(
          (previous) =>
            previous.title.trim().toLocaleLowerCase("ru") ===
            section.title.trim().toLocaleLowerCase("ru"),
        ),
    );
    if (duplicateSection) {
      setActiveSectionId(duplicateSection.id);
      setBuilderTab("questions");
      setSectionNameError("Названия разделов должны отличаться.");
      return;
    }
    setSectionNameError("");
    const incompleteQuestion = questions.find(
      (question) =>
        !question.prompt.trim() ||
        question.options.some((option) => !option.text.trim()) ||
        !question.options.some((option) => option.isCorrect),
    );
    if (incompleteQuestion) {
      setActiveSectionId(incompleteQuestion.sectionId);
      setBuilderTab("questions");
      setSectionError(
        "Заполните текст вопроса и варианты ответа, затем отметьте правильный ответ.",
      );
      return;
    }
    setSectionError("");
    setGradeError("");
    void onCreate({
      title: title.trim(),
      subject: testSubject,
      discipline: isGia ? TestDiscipline.UNSPECIFIED : testDisciplineCode(subject),
      faculty,
      course,
      ...category,
      excellentFromPercent,
      goodFromPercent,
      satisfactoryFromPercent,
      questions: questions.map((question) => ({
        prompt: question.prompt.trim(),
        section: sections.find((section) => section.id === question.sectionId)?.title.trim() ?? "",
        imageFileIds: question.images.map(({ id }) => id),
        options: question.options.map((option) => ({
          text: option.text.trim(),
          isCorrect: option.isCorrect,
        })),
      })),
    });
  };
  const activeSection = sections.find((section) => section.id === activeSectionId) ?? null;
  const activeSectionTitle =
    activeSection?.title.trim() || (sections.length === 1 ? "Раздел 1" : "Без раздела");
  const sectionQuestionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const question of questions)
      counts.set(question.sectionId, (counts.get(question.sectionId) ?? 0) + 1);
    return counts;
  }, [questions]);
  const sectionPageCount = Math.max(1, Math.ceil(sections.length / sectionPageSize));
  const currentSectionPage = Math.min(sectionPage, sectionPageCount);
  const visibleSections = sections.slice(
    (currentSectionPage - 1) * sectionPageSize,
    currentSectionPage * sectionPageSize,
  );
  const activeSectionQuestions = useMemo(
    () =>
      activeSection ? questions.filter((question) => question.sectionId === activeSection.id) : [],
    [activeSection, questions],
  );
  const questionPageCount = Math.max(
    1,
    Math.ceil(activeSectionQuestions.length / questionPageSize),
  );
  const currentQuestionPage = Math.min(questionPage, questionPageCount);
  const questionPageOffset = (currentQuestionPage - 1) * questionPageSize;
  const visibleQuestions = activeSectionQuestions.slice(
    questionPageOffset,
    questionPageOffset + questionPageSize,
  );
  const handleRemoveQuestion = (questionId: string) => {
    const removesQuestion =
      questions.length > 1 && activeSectionQuestions.some((question) => question.id === questionId);
    const remaining = activeSectionQuestions.length - Number(removesQuestion);
    const pageCount = Math.max(1, Math.ceil(remaining / questionPageSize));
    setQuestionPage((page) => Math.min(page, pageCount));
    removeQuestion(questionId);
  };
  const canRemoveActiveSection = activeSection !== null;

  return (
    <Card className="w-full p-3.5 sm:p-4">
      <form className="space-y-4" onSubmit={submit}>
        <header className="flex items-start justify-between gap-3">
          <div>
            <h2 className="m-0 text-lg font-semibold text-foreground">
              {initialTest
                ? "Редактирование теста"
                : category.type === TestType.CURRENT
                  ? "Новый тест текущего контроля"
                  : `Новый экзаменационный тест · ${examKindTitle(category.examKind)}`}
            </h2>
          </div>
          <Button
            aria-label="Назад к выбору теста"
            className="shrink-0 gap-2"
            type="button"
            variant="outline"
            onClick={onCancel}
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Назад
          </Button>
        </header>
        <div className={`grid gap-3 ${isGia ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2"}`}>
          <Field label="Название">
            <input
              className={inputClass}
              required
              maxLength={180}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={
                isGia ? "Например, ГИА: Педиатрия" : "Например, Анатомия: контрольная работа"
              }
            />
          </Field>
          {isGia ? (
            <Field label="Специальность">
              <select
                className={inputClass}
                required
                value={faculty}
                onChange={(event) => {
                  setFaculty(
                    event.target.value === ""
                      ? ""
                      : (Number(event.target.value) as UserStudentFaculty),
                  );
                  setCourse("");
                  setSubject("");
                }}
              >
                <option value="">Выберите специальность</option>
                {educationSpecialtyOptions.map((item) => (
                  <option key={item.facultyCode} value={item.facultyCode}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <Field label="Факультет">
              <select
                className={inputClass}
                required
                value={faculty}
                onChange={(event) => {
                  setFaculty(
                    event.target.value === ""
                      ? ""
                      : (Number(event.target.value) as UserStudentFaculty),
                  );
                  setCourse("");
                  setSubject("");
                }}
              >
                <option value="">Выберите факультет</option>
                {educationFacultyOptions.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Курс">
            <select
              className={inputClass}
              required
              disabled={faculty === ""}
              value={course}
              onChange={(event) => {
                const nextCourse =
                  event.target.value === ""
                    ? ""
                    : (Number(event.target.value) as UserStudentCourse);
                setCourse(nextCourse);
                if (
                  subject &&
                  !educationDisciplineCatalog.some(
                    (entry) =>
                      entry.facultyCode === faculty &&
                      entry.course === nextCourse &&
                      entry.subject === subject,
                  )
                )
                  setSubject("");
              }}
            >
              <option value="">Выберите курс</option>
              {(faculty === "" ? [] : (educationCoursesByFaculty[faculty] ?? [])).map((value) => (
                <option key={value} value={value}>
                  {educationCourseTitle(value)}
                </option>
              ))}
            </select>
          </Field>
          {!isGia && (
            <Field label="Дисциплина">
              {faculty !== "" && course !== "" && disciplineOptions.length === 0 ? (
                <input
                  className={inputClass}
                  required
                  placeholder="Введите название дисциплины"
                  value={subject}
                  onChange={(event) => setSubject(event.target.value)}
                />
              ) : (
                <select
                  className={inputClass}
                  required
                  disabled={faculty === "" || course === ""}
                  value={subject}
                  onChange={(event) => setSubject(event.target.value)}
                >
                  <option value="">
                    {faculty === ""
                      ? "Сначала выберите факультет"
                      : course === ""
                        ? "Сначала выберите курс"
                        : "Выберите дисциплину"}
                  </option>
                  {disciplineOptions.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
        </div>
        <section className="space-y-2 border-t border-border pt-3">
          <header>
            <h3 className="m-0 text-sm font-semibold text-foreground">Пороги оценок</h3>
            <p className="mb-0 mt-1 text-xs text-muted-foreground">
              Минимальный процент правильных ответов для каждой оценки.
            </p>
          </header>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Отлично, от %">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={100}
                required
                value={excellentFromPercent}
                onChange={(event) => setExcellentFromPercent(Number(event.target.value))}
              />
            </Field>
            <Field label="Хорошо, от %">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={100}
                required
                value={goodFromPercent}
                onChange={(event) => setGoodFromPercent(Number(event.target.value))}
              />
            </Field>
            <Field label="Удовлетворительно, от %">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={100}
                required
                value={satisfactoryFromPercent}
                onChange={(event) => setSatisfactoryFromPercent(Number(event.target.value))}
              />
            </Field>
          </div>
          {gradeError && (
            <p className="m-0 text-sm text-red-700 dark:text-red-300" role="alert">
              {gradeError}
            </p>
          )}
        </section>
        <section
          className="space-y-4"
          aria-label={
            builderTab === "questions" && activeSection
              ? `Вопросы раздела ${activeSectionTitle}`
              : "Разделы теста"
          }
        >
          <div
            aria-label="Разделы банка"
            className="flex w-fit flex-wrap gap-1 rounded-lg border border-border bg-card p-1"
            role="tablist"
          >
            <TabButton
              active={builderTab === "sections"}
              onClick={() => {
                setBuilderTab("sections");
                setActiveSectionId(null);
              }}
            >
              Разделы
            </TabButton>
            <TabButton
              active={builderTab === "questions"}
              disabled={!activeSectionId}
              onClick={() => {
                if (activeSectionId) openSection(activeSectionId);
              }}
            >
              Вопросы
            </TabButton>
          </div>
          {builderTab !== "questions" || !activeSection ? (
            <>
              <header className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="m-0 text-sm font-semibold text-foreground">
                    {category.examKind === ExamKind.GIA ? "Структура ГИА" : "Разделы теста"}
                  </h3>
                  <p className="mb-0 mt-1 text-xs text-muted-foreground">
                    Откройте раздел, чтобы добавить в него вопросы и ответы.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button className="h-9" type="button" variant="outline" onClick={addSection}>
                    <Plus className="size-4" />
                    Добавить раздел
                  </Button>
                  <label
                    className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted ${importBusy ? "pointer-events-none opacity-60" : ""}`}
                  >
                    <input
                      accept=".txt,.docx"
                      className="sr-only"
                      disabled={importBusy}
                      onChange={(event) => void handleImportDocument(event)}
                      type="file"
                    />
                    <BookOpen aria-hidden="true" className="size-4" />
                    {importBusy ? "Импортирую…" : "Импортировать документ"}
                  </label>
                </div>
              </header>
              {importError && (
                <p className="m-0 rounded-lg bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-700 dark:text-red-300" role="alert">
                  {importError}
                </p>
              )}
              {importedQuestionCount !== null && (
                <p
                  className="m-0 rounded-lg bg-emerald-50 dark:bg-emerald-950 px-3 py-2 text-sm font-medium text-emerald-800 dark:text-emerald-200"
                  role="status"
                >
                  Документ загружен: 1 тест, {questionCountTitle(importedQuestionCount)}.
                </p>
              )}
              {importWarnings.length > 0 && (
                <div
                  className="space-y-1 rounded-lg bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-900 dark:text-amber-200"
                  role="status"
                >
                  {importWarnings.map((warning, index) => (
                    <p className="m-0" key={index}>
                      {warning}
                    </p>
                  ))}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {visibleSections.map((section) => {
                  const questionCount = sectionQuestionCounts.get(section.id) ?? 0;
                  const title =
                    section.title.trim() || (sections.length === 1 ? "Раздел 1" : "Без раздела");
                  return (
                    <button
                      className="group flex min-h-24 items-center gap-3 rounded-xl border border-border bg-card p-4 text-left shadow-sm transition hover:border-violet-300 dark:hover:border-violet-800 hover:bg-violet-50/40 dark:hover:bg-violet-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600"
                      key={section.id}
                      onClick={() => openSection(section.id)}
                      type="button"
                    >
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-violet-50 dark:bg-violet-950 text-violet-700 dark:text-violet-300">
                        <BookOpen aria-hidden="true" className="size-5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-foreground">{title}</span>
                        <span className="mt-0.5 block text-sm text-muted-foreground">
                          {questionCountTitle(questionCount)}
                        </span>
                      </span>
                      <ChevronRight
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-violet-700 dark:group-hover:text-violet-300"
                      />
                    </button>
                  );
                })}
              </div>
              {sections.length > sectionPageSize && (
                <Pagination
                  page={currentSectionPage}
                  pageCount={sectionPageCount}
                  pageSize={sectionPageSize}
                  totalItems={sections.length}
                  onPageChange={setSectionPage}
                  onPageSizeChange={(size) => {
                    setSectionPageSize(size);
                    setSectionPage(1);
                  }}
                />
              )}
              {sectionError && (
                <p className="m-0 rounded-lg bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-700 dark:text-red-300" role="alert">
                  {sectionError}
                </p>
              )}
            </>
          ) : (
            <div className="space-y-4">
              <header className="flex flex-wrap items-end gap-3">
                <Button
                  className="h-10 shrink-0 gap-2 px-3 text-sm"
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setActiveSectionId(null);
                    setBuilderTab("sections");
                  }}
                >
                  <ChevronLeft aria-hidden="true" className="size-4" />К разделам
                </Button>
                <div className="min-w-[220px] flex-1 space-y-1">
                  <label
                    className="flex items-center justify-between gap-3 text-xs font-medium text-muted-foreground"
                    htmlFor={`section-title-${activeSection.id}`}
                  >
                    <span>Название раздела</span>
                    <span className="shrink-0 text-[11px] font-normal text-muted-foreground">
                      {questionCountTitle(activeSectionQuestions.length)}
                    </span>
                  </label>
                  <input
                    aria-describedby={
                      sectionNameError ? `section-title-error-${activeSection.id}` : undefined
                    }
                    aria-invalid={Boolean(sectionNameError)}
                    className={`${inputClass} h-10 w-full text-sm font-semibold`}
                    id={`section-title-${activeSection.id}`}
                    maxLength={120}
                    required
                    value={activeSection.title}
                    onChange={(event) => updateSectionTitle(activeSection.id, event.target.value)}
                  />
                </div>
                <input
                  ref={sectionImportInputRef}
                  accept=".txt,.docx"
                  className="sr-only"
                  disabled={importBusy}
                  onChange={(event) => void handleImportDocument(event, activeSection.id)}
                  type="file"
                />
                <div className="flex h-10 shrink-0 items-center">
                  <CommonPopover
                    items={[
                      {
                        label: importBusy ? "Импортирую…" : "Импорт вопросов",
                        icon: <BookOpen aria-hidden="true" className="size-4" />,
                        disabled: importBusy,
                        onClick: () => sectionImportInputRef.current?.click(),
                      },
                      {
                        label: "Добавить вопрос",
                        icon: <Plus aria-hidden="true" className="size-4" />,
                        onClick: () => addQuestion(activeSection.id),
                      },
                      {
                        label: "Перемешать ответы раздела",
                        icon: <Shuffle aria-hidden="true" className="size-4" />,
                        disabled: !activeSectionQuestions.some(
                          (question) => question.options.length > 1,
                        ),
                        onClick: () => shuffleSectionOptions(activeSection.id),
                      },
                      {
                        label: "Удалить раздел",
                        icon: <X aria-hidden="true" className="size-4" />,
                        style: "text-red-700 dark:text-red-300 focus:bg-red-50 dark:focus:bg-red-950 focus:text-red-800 dark:focus:text-red-200",
                        disabled: !canRemoveActiveSection,
                        onClick: () => removeSection(activeSection.id),
                      },
                    ]}
                  />
                </div>
              </header>
              {sectionNameError && (
                <p
                  className="m-0 text-sm text-red-700 dark:text-red-300"
                  id={`section-title-error-${activeSection.id}`}
                  role="alert"
                >
                  {sectionNameError}
                </p>
              )}
              {importError && (
                <p className="m-0 rounded-lg bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-700 dark:text-red-300" role="alert">
                  {importError}
                </p>
              )}
              {importedQuestionCount !== null && (
                <p
                  className="m-0 rounded-lg bg-emerald-50 dark:bg-emerald-950 px-3 py-2 text-sm font-medium text-emerald-800 dark:text-emerald-200"
                  role="status"
                >
                  Импортировано вопросов: {questionCountTitle(importedQuestionCount)}.
                </p>
              )}
              {importWarnings.length > 0 && (
                <div
                  className="space-y-1 rounded-lg bg-amber-50 dark:bg-amber-950 px-3 py-2 text-sm text-amber-900 dark:text-amber-200"
                  role="status"
                >
                  {importWarnings.map((warning, index) => (
                    <p className="m-0" key={index}>
                      {warning}
                    </p>
                  ))}
                </div>
              )}
              {sectionError && (
                <p className="m-0 rounded-lg bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-700 dark:text-red-300" role="alert">
                  {sectionError}
                </p>
              )}
              {activeSectionQuestions.length === 0 ? (
                <p className="m-0 rounded-lg bg-card px-3 py-3 text-sm text-muted-foreground">
                  В этом разделе пока нет вопросов. Добавьте первый вопрос.
                </p>
              ) : (
                <div className="space-y-3">
                  {visibleQuestions.map((question, pageIndex) => (
                    <MemoTestQuestionEditor
                      key={question.id}
                      question={question}
                      number={questionNumber(questionPageOffset + pageIndex, isGia)}
                      singleAnswer={singleCorrectAnswer}
                      canRemoveQuestion={questions.length > 1}
                      onUpdateQuestion={updateQuestion}
                      onToggleCorrect={toggleCorrect}
                      onUpdateOption={updateOption}
                      onRemoveOption={removeOption}
                      onAddOption={addOption}
                      onRemoveQuestion={handleRemoveQuestion}
                      onUploadImage={uploadImage}
                      onRemoveImage={(questionId, imageIndex) =>
                        updateQuestion(questionId, {
                          images: question.images.filter((_, i) => i !== imageIndex),
                        })
                      }
                    />
                  ))}
                </div>
              )}
              {activeSectionQuestions.length > questionPageSize && (
                <Pagination
                  page={currentQuestionPage}
                  pageCount={questionPageCount}
                  pageSize={questionPageSize}
                  totalItems={activeSectionQuestions.length}
                  onPageChange={setQuestionPage}
                  onPageSizeChange={(size) => {
                    setQuestionPageSize(size);
                    setQuestionPage(1);
                  }}
                />
              )}
            </div>
          )}
        </section>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
          <span className="text-sm text-muted-foreground">
            Всего вопросов: {questionCountTitle(questions.length)}
          </span>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onCancel}>
              Отмена
            </Button>
            <Button className="bg-blue-700 text-white hover:bg-blue-800" disabled={busy}>
              {busy ? "Сохраняю…" : initialTest ? "Сохранить изменения" : "Сохранить тест"}
            </Button>
          </div>
        </div>
      </form>
    </Card>
  );
}

const MemoTestQuestionEditor = memo(function TestQuestionEditor({
  question,
  number,
  singleAnswer,
  canRemoveQuestion,
  onUpdateQuestion,
  onToggleCorrect,
  onUpdateOption,
  onRemoveOption,
  onAddOption,
  onRemoveQuestion,
  onUploadImage,
  onRemoveImage,
}: {
  question: TestBuilderQuestionDraft;
  number: string;
  singleAnswer: boolean;
  canRemoveQuestion: boolean;
  onUpdateQuestion: (
    questionId: string,
    patch: Partial<Omit<TestBuilderQuestionDraft, "id">>,
  ) => void;
  onToggleCorrect: (questionId: string, optionIndex: number) => void;
  onUpdateOption: (questionId: string, optionIndex: number, text: string) => void;
  onRemoveOption: (questionId: string, optionIndex: number) => void;
  onAddOption: (questionId: string) => void;
  onRemoveQuestion: (questionId: string) => void;
  onUploadImage: (questionId: string, file: File) => Promise<void>;
  onRemoveImage: (questionId: string, imageIndex: number) => void;
}) {
  const [uploadingImage, setUploadingImage] = useState(false);
  const [imageError, setImageError] = useState("");
  return (
    <article className="rounded-lg border border-border bg-card p-3 sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h4 className="m-0 text-sm font-semibold text-foreground">Вопрос {number}</h4>
        <Button
          className="h-8 px-2 text-muted-foreground"
          variant="ghost"
          type="button"
          onClick={() => onRemoveQuestion(question.id)}
          disabled={!canRemoveQuestion}
        >
          Удалить
        </Button>
      </div>
      <Field label="Текст вопроса">
        <textarea
          className={`${inputClass} h-auto min-h-20 resize-y py-2`}
          required
          value={question.prompt}
          onChange={(event) => onUpdateQuestion(question.id, { prompt: event.target.value })}
        />
      </Field>
      <div className="mt-3 space-y-2">
        <label className="block text-xs font-medium text-muted-foreground">Фото к вопросу</label>
        <input
          accept={testImageTypes.join(",")}
          className="block w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border-0 file:bg-blue-50 dark:file:bg-blue-950 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-blue-700 dark:file:text-blue-300"
          disabled={uploadingImage}
          onChange={async (event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            input.value = "";
            if (!file) return;
            setUploadingImage(true);
            setImageError("");
            try {
              await onUploadImage(question.id, file);
            } catch (cause) {
              setImageError(errorMessage(cause));
            } finally {
              setUploadingImage(false);
            }
          }}
          type="file"
        />
        {question.images.length > 0 && (
          <p className="m-0 text-xs text-muted-foreground">
            Сохранено изображений: {question.images.length}
          </p>
        )}
        {question.images.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {question.images.map(({ id, preview }, index) => (
              <div className="relative" key={id.toString()}>
                {preview ? (
                  <img
                    alt={`Иллюстрация к вопросу ${number}`}
                    className="h-24 max-w-48 rounded-md border border-border object-contain"
                    src={preview}
                  />
                ) : (
                  <div className="grid h-24 min-w-32 place-items-center rounded-md border border-border bg-muted px-3 text-xs text-muted-foreground">
                    Фото №{String(id)}
                  </div>
                )}
                <button
                  aria-label="Удалить фото из вопроса"
                  className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-full bg-card text-muted-foreground shadow ring-1 ring-border"
                  onClick={() => onRemoveImage(question.id, index)}
                  type="button"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        {imageError && (
          <p className="m-0 text-xs text-red-700 dark:text-red-300" role="alert">
            {imageError}
          </p>
        )}
        <p className="m-0 text-[11px] text-muted-foreground">
          JPEG, PNG или WebP до {testImageSizeMiB} МиБ. Для изображений в DOCX лимит 5 МиБ.
        </p>
      </div>
      <fieldset className="mt-4 space-y-2">
        <legend className="sr-only">Варианты ответа</legend>
        {question.options.map((option, optionIndex) => (
          <div className="flex items-center gap-2" key={optionIndex}>
            <input
              aria-label={`Вариант ${optionIndex + 1} правильный`}
              checked={option.isCorrect}
              className="size-4 accent-blue-700"
              name={singleAnswer ? `correct-answer-${question.id}` : undefined}
              onChange={() => onToggleCorrect(question.id, optionIndex)}
              type={singleAnswer ? "radio" : "checkbox"}
            />
            <input
              className={`${inputClass} flex-1`}
              required
              value={option.text}
              onChange={(event) => onUpdateOption(question.id, optionIndex, event.target.value)}
              placeholder={`Вариант ${optionIndex + 1}`}
            />
            <Button
              aria-label={`Удалить вариант ${optionIndex + 1}`}
              className="size-8 p-0 text-muted-foreground"
              disabled={question.options.length <= 2}
              type="button"
              variant="ghost"
              onClick={() => onRemoveOption(question.id, optionIndex)}
            >
              <X className="size-4" />
            </Button>
          </div>
        ))}
        <Button
          className="h-8 px-2 text-blue-700 dark:text-blue-300"
          type="button"
          variant="ghost"
          onClick={() => onAddOption(question.id)}
        >
          <Plus className="size-4" />
          Добавить вариант
        </Button>
      </fieldset>
    </article>
  );
});

function normalizeBuilderSectionNames(names: string[]) {
  const uniqueNames = [...new Set(names.map((name) => name.trim()))];
  if (uniqueNames.length === 0) uniqueNames.push("");
  const usedTitles = new Set(
    uniqueNames.filter(Boolean).map((name) => name.toLocaleLowerCase("ru")),
  );
  const entries: { sources: string[]; title: string }[] = [];
  let nextNumber = 1;
  for (const source of uniqueNames) {
    if (source) {
      const existing = entries.find(
        (entry) => entry.title.toLocaleLowerCase("ru") === source.toLocaleLowerCase("ru"),
      );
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
  return (
    !question.prompt.trim() &&
    question.images.length === 0 &&
    question.options.every((option) => !option.text.trim())
  );
}

function nextBuilderSectionTitle(sections: TestBuilderSectionDraft[]) {
  const used = new Set(sections.map((section) => section.title.trim().toLocaleLowerCase("ru")));
  let number = 1;
  while (used.has(`раздел ${number}`)) number += 1;
  return `Раздел ${number}`;
}

function initialBuilderSections(test?: Test): TestBuilderSectionDraft[] {
  return normalizeBuilderSectionNames(
    (test?.questions ?? []).map((question) => question.section),
  ).map(({ title }, index) => ({ id: `section-${index}`, title }));
}

function initialBuilderQuestions(test?: Test): TestBuilderQuestionDraft[] {
  const sectionIds = new Map(
    normalizeBuilderSectionNames(
      (test?.questions ?? []).map((question) => question.section),
    ).flatMap((section, index) =>
      section.sources.map((source) => [source, `section-${index}`] as const),
    ),
  );
  if (!test?.questions.length) return [];
  return test.questions.map((question, index) => ({
    id: `question-${index}`,
    prompt: question.prompt,
    sectionId: sectionIds.get(question.section.trim()) ?? "section-0",
    images: questionImages(question),
    options: question.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect })),
  }));
}
