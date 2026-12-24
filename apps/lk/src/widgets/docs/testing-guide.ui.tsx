import { useState, type ReactNode } from "react";
import { AlertCircle, Award, CalendarCheck, Check, CheckCircle2, Clipboard, ClipboardCheck, ClipboardList, GraduationCap, ListChecks } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { GuideImage, GuideStep } from "./guide-step.ui";
import { ROUTER } from "@/shared/config/path";
import "./testing-guide.css";

const guides = [
  { id: "current", title: "Текущее тестирование", icon: ClipboardList },
  { id: "pre-exam", title: "Предэкзаменационное тестирование", icon: GraduationCap },
  { id: "gia", title: "ГИА", icon: Award },
] as const;
type GuideId = typeof guides[number]["id"];

const phases = [
  { id: "guide-create", title: "Создание теста" },
  { id: "guide-structure", title: "Структура" },
  { id: "guide-issue", title: "Выдача сессии" },
  { id: "guide-take", title: "Прохождение" },
  { id: "guide-status", title: "Статусы" },
  { id: "guide-results", title: "Результаты" },
] as const;
type PhaseId = typeof phases[number]["id"];

function GuidePhase({ id, title, children }: { id: PhaseId; title: string; children: ReactNode }) {
  return <section className="testing-guide-phase" id={id} aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>{title}</h2>
    <div className="testing-guide-phase-steps">{children}</div>
  </section>;
}

const testImportPrompt = `Подготовь текст вопросов для импорта в систему тестирования.

Правила:
- Выведи только вопросы и варианты, без пояснений и Markdown.
- Каждый вопрос начинай с новой строки: 1. Текст вопроса
- Каждый вариант начинай с новой строки. Перед неверным вариантом поставь #, перед правильным — @.
- Нумеруй варианты: #1. Вариант, @2. Правильный вариант.
- Между вопросами оставляй пустую строку.
- Не добавляй вопросы и ответы от себя. Если правильный ответ неясен, оставь варианты без @.
- Для текущего контроля можно отметить несколько правильных ответов. Для экзамена, предэкзаменационного тестирования и ГИА отметь один.
- Сохрани медицинские термины, формулы и единицы измерения. Исправь только явные опечатки.

Образец:
1. Какой орган перекачивает кровь?
#1. Лёгкие
@2. Сердце
#3. Печень

2. Сколько будет 2 + 2?
#1. 3
@2. 4
#3. 5`;

function ImportPrompt() {
  const [copied, setCopied] = useState(false);
  const [copyUnavailable, setCopyUnavailable] = useState(false);
  const copyPrompt = async () => {
    setCopyUnavailable(false);
    try {
      await navigator.clipboard.writeText(testImportPrompt);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyUnavailable(true);
    }
  };

  return <div className="testing-guide-import-prompt">
    <p>Чтобы подготовить вопросы к импорту, скопируйте запрос, откройте Алису, добавьте исходный материал и проверьте полученные ответы.</p>
    <div className="testing-guide-prompt-actions">
      <button type="button" onClick={copyPrompt} className="testing-guide-copy-prompt">
        {copied ? <ClipboardCheck size={18} aria-hidden="true" /> : <Clipboard size={18} aria-hidden="true" />}
        {copied ? "Промт скопирован" : "Скопировать промт"}
      </button>
      <a href="https://alice.yandex.ru/" target="_blank" rel="noreferrer">Открыть Алису</a>
    </div>
    {copyUnavailable && <p role="status">Не удалось скопировать автоматически. Выделите текст ниже и скопируйте его вручную.</p>}
    <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800">{testImportPrompt}</pre>
  </div>;
}

type StatusTone = "ready" | "waiting" | "closed" | "active";
type StatusItem = { label: string; tone: StatusTone; description: string };

function GuideStatusList({ items }: { items: StatusItem[] }) {
  return <dl className="testing-guide-status-list">
    {items.map(({ label, tone, description }) => <div key={label}>
      <dt><span data-tone={tone}>{label}</span></dt>
      <dd>{description}</dd>
    </div>)}
  </dl>;
}

function StatusGuide({ kind }: { kind: GuideId }) {
  return <GuidePhase id="guide-status" title="Статусы тестов, сессий и попыток">
    <GuideStep number={1} title="Статус карточки теста">
      <GuideStatusList items={[
        { label: "Готов к выдаче", tone: "ready", description: kind === "pre-exam" ? "В тесте есть вопросы. Предэкзаменационный тест можно выдать целиком или настроить распределение." : "В тесте есть вопросы и сохранена структура. Можно открыть выдачу сессии." },
        { label: "Требует настройки", tone: "waiting", description: "Проверьте, есть ли вопросы. Для структурированного теста сохраните распределение вопросов по разделам." },
        { label: "Активная сессия", tone: "active", description: "У теста есть связанная сессия в списке. В разделе сессий проверьте её фактическое время доступа." },
      ]} />
      <ul className="testing-guide-icon-legend" aria-label="Иконки карточки теста">
        <li><span className="testing-guide-status-icon bg-slate-100 text-slate-600"><ListChecks aria-hidden="true" /></span><span>Количество вопросов</span></li>
        <li><span className="testing-guide-status-icon bg-emerald-50 text-emerald-700"><CheckCircle2 aria-hidden="true" /></span><span>Тест готов к выдаче</span></li>
        <li><span className="testing-guide-status-icon bg-amber-50 text-amber-700"><AlertCircle aria-hidden="true" /></span><span>Требуется настройка</span></li>
        <li><span className="testing-guide-status-icon bg-violet-50 text-violet-700"><CalendarCheck aria-hidden="true" /></span><span>У теста есть сессия</span></li>
      </ul>
      <p>Действие «В архив» на карточке теста переносит тест и его сессии в архив и закрывает их. Архив можно восстановить. После восстановления проверьте статус сессии перед повторным открытием.</p>
    </GuideStep>
    <GuideStep number={2} title="Статус сессии">
      <GuideStatusList items={[
        { label: "Запланирована", tone: "active", description: "Время открытия ещё не наступило. Начать новую попытку пока нельзя." },
        { label: "Открыта", tone: "ready", description: "Сессия открыта и находится в разрешённом времени. Начать могут назначенные студенты." },
        { label: "Закрыта", tone: "closed", description: "Сессию закрыли вручную или закончилось время доступа. Новые попытки недоступны." },
      ]} />
      <p>В меню сессии доступны редактирование, просмотр теста, закрытие и архивирование в зависимости от прав. Время на уже начатую попытку отсчитывается от её старта.</p>
    </GuideStep>
    <GuideStep number={3} title="Статус попытки в результатах">
      <GuideStatusList items={[
        { label: "Не начинал", tone: "closed", description: "Студенту назначена сессия, попытка ещё не создана." },
        { label: "Проходит", tone: "active", description: "Студент начал попытку. Ответы сохраняются во время прохождения." },
        { label: "Завершил", tone: "ready", description: "Попытка завершена. Сервер подсчитал верные ответы и процент. Повторно изменить ответы нельзя." },
        { label: "Время истекло", tone: "waiting", description: "Если этот статус показан, попытку продолжить нельзя. При обычном истечении таймера система завершает попытку с уже сохранёнными ответами." },
      ]} />
      <p>Для вопросов с несколькими ответами балл засчитывается, когда выбраны все правильные варианты и ни одного лишнего. Оценка зависит от порогов теста.</p>
      <p>В результатах можно выбрать группу и открыть меню действий студента. «Сбросить попытку» удаляет ответы и оценку. Если сессия ещё доступна, студент сможет начать заново.</p>
    </GuideStep>
    {kind !== "current" && <GuideStep number={4} title="Результаты в личном кабинете">
      <p>Пока студентам доступны только результаты текущего тестирования. Оценки экзаменационных тестов, предэкзаменационного тестирования и ГИА в кабинете скрыты.</p>
      <p>Сотрудники с соответствующим доступом могут посмотреть результаты и выгрузить ведомость в разделе сессий.</p>
    </GuideStep>}
  </GuidePhase>;
}

function CreateGuide({ kind }: { kind: GuideId }) {
  const page = kind === "current" ? "Текущий контроль" : kind === "gia" ? "ГИА" : "Экзаменационные тесты";
  const image = kind === "pre-exam" ? "pre" : kind;
  return <GuidePhase id="guide-create" title="Создание теста">
    <GuideStep number={1} title="Откройте конструктор">
      <p>В личном кабинете откройте «{page}». Нажмите «Создать тест» в панели действий.</p>
    </GuideStep>
    <GuideStep number={2} title="Заполните основные сведения">
      <p>Укажите понятное название теста. {kind === "gia" ? "Выберите специальность и курс." : "Выберите факультет, затем курс и дисциплину."}</p>
      <p>Проверьте пороги оценок «Отлично», «Хорошо» и «Удовлетворительно». После заполнения нажмите «Далее».</p>
      <GuideImage name={`${image}-create`} alt="Основные сведения нового теста и пороги оценок" caption="Первый шаг конструктора" />
    </GuideStep>
    <GuideStep number={3} title="Добавьте разделы">
      <p>На шаге «Разделы и вопросы» откройте существующий раздел или нажмите «Добавить раздел». Введите название раздела.</p>
      <p>Для следующей темы нажмите «К разделам», затем «Добавить раздел». Названия разделов должны различаться.</p>
    </GuideStep>
    <GuideStep number={4} title="Заполните вопросы и ответы">
      <p>Откройте раздел. Введите текст вопроса и не менее двух вариантов ответа. Отметьте {kind === "current" ? "один или несколько правильных ответов" : "один правильный ответ"}.</p>
      <p>Нажмите «Добавить вопрос» для следующего вопроса. При необходимости добавьте фото и дополнительные варианты. Вернитесь «К разделам» и повторите действия для остальных тем.</p>
      <GuideImage name={`${image}-questions`} alt="Редактор вопроса с вариантами ответа" caption="Заполнение вопроса внутри раздела" />
    </GuideStep>
    <GuideStep number={5} title="При необходимости импортируйте вопросы">
      <div className="testing-guide-import-rules">
        <p data-tone="blue"><strong>Файл и раздел.</strong> Импортируйте TXT или DOCX размером до 20 МБ. Для TXT используйте UTF-8. Откройте нужный раздел и выберите «Импорт вопросов». Если начать импорт из списка разделов, все вопросы попадут в один раздел. Для разных тем заранее создайте разделы и импортируйте вопросы отдельно.</p>
        <p data-tone="violet"><strong>Формат TXT.</strong> Каждый вопрос начинайте с номера и точки. Варианты пишите с новой строки: неверный — с «#», правильный — с «@». Например: «#1. Лёгкие» и «@2. Сердце». Между вопросами оставляйте пустую строку.</p>
      </div>
      <pre className="testing-guide-import-example">{"1. Какой орган перекачивает кровь?\n#1. Лёгкие\n@2. Сердце\n#3. Печень\n\n2. Сколько будет 2 + 2?\n#1. 3\n@2. 4\n#3. 5"}</pre>
      <div className="testing-guide-import-rules">
        <p data-tone="teal"><strong>Формат DOCX.</strong> Разместите вопрос и каждый вариант в отдельном абзаце. Правильный вариант начните с «@». После импорта проверьте предупреждения, вопросы и отмеченные ответы.</p>
        <p data-tone="amber">{kind === "current" ? "В текущем контроле можно отметить несколько правильных ответов." : "В этом виде тестирования отметьте один правильный ответ."}</p>
      </div>
      <ImportPrompt />
    </GuideStep>
  </GuidePhase>;
}

function StructureGuide({ kind }: { kind: GuideId }) {
  const image = kind === "pre-exam" ? "pre" : kind;
  return <GuidePhase id="guide-structure" title="Структура и сохранение">
    <GuideStep number={1} title="Перейдите к проверке структуры">
      <p>Вернитесь «К разделам» и нажмите «Далее». На шаге «Структура и сохранение» проверьте название теста и общее число вопросов.</p>
      {kind === "pre-exam" && <p>Если нужны все вопросы банка, оставьте «Настроить распределение по разделам» выключенным. Если нужен выбор вопросов по темам, включите эту настройку.</p>}
      <GuideImage name={`${image}-review`} alt="Проверка структуры и сохранение теста" caption="Последний шаг конструктора" />
    </GuideStep>
    {kind !== "pre-exam" && <GuideStep number={2} title="Укажите число вопросов по разделам">
      <p>В строке каждого раздела посмотрите число вопросов «В банке». В поле «В вариант» укажите, сколько вопросов брать из этой темы. Значение не может превышать число вопросов в разделе.</p>
      <p>Проверьте итоговое число выбранных вопросов. Для сохранения должен быть выбран хотя бы один вопрос.</p>
      <GuideImage name={`${kind}-structure`} alt="Настройка структуры теста по разделам" caption="Настройка структуры из карточки теста" />
    </GuideStep>}
    <GuideStep number={kind === "pre-exam" ? 2 : 3} title="Сохраните тест">
      <p>Нажмите «Сохранить тест». В банке найдите карточку и проверьте количество вопросов{kind === "pre-exam" ? "." : " и распределение по разделам."}</p>
      {kind !== "pre-exam" && <p>Для изменения распределения после сохранения откройте карточку и нажмите «Настроить структуру».</p>}
    </GuideStep>
  </GuidePhase>;
}

function IssueGuide({ kind }: { kind: GuideId }) {
  const image = kind === "pre-exam" ? "pre" : kind;
  return <GuidePhase id="guide-issue" title="Выдача сессии">
    <GuideStep number={1} title="Выберите готовый тест">
      <p>На карточке теста нажмите «Выдать». Другой путь — «Сессии» → «Выдать сессию».</p>
      <p>При выдаче через список выберите вид тестирования, затем факультет, курс и {kind === "gia" ? "специальность" : "дисциплину"}. Отметьте нужные тесты и нажмите «Выдать выбранные». Для каждого теста создаётся отдельная сессия.</p>
      {kind === "pre-exam" && <GuideImage name="pre-selection" alt="Выбор предэкзаменационных тестов" caption="Отбор тестов после выбора факультета, курса и дисциплины" />}
    </GuideStep>
    <GuideStep number={2} title="Выберите аудиторию">
      <p>В поле «Кому назначить» выберите «Всему курсу», «Отдельным группам» или «Отдельным студентам».</p>
      <p>Для групп отметьте нужные группы. Для отдельных студентов выберите группу: её участники загрузятся сразу. Отмечайте студентов в разных группах — переход к другой группе не сбрасывает уже сделанный выбор. Можно также найти студента по ФИО или зачётной книжке. Группы и отдельные студенты назначаются в разных режимах. Проверьте выбор и нажмите «Далее».</p>
    </GuideStep>
    <GuideStep number={3} title="Настройте параметры">
      {kind === "current"
        ? <p>Выберите «Самостоятельно» или «Под контролем преподавателя». Для режима под контролем укажите дату, время открытия и закрытия.</p>
        : <p>Укажите дату сессии, время открытия и закрытия. Проверьте, что время закрытия позже открытия.</p>}
      <p>Укажите время на попытку в минутах. {kind === "pre-exam" ? "Если структура не настроена, в сессию войдут все вопросы теста." : "При выдаче структурированного теста выберите «Вариант для сессии» или «Вариант для каждого студента»."}</p>
      {kind === "pre-exam" && <p>Если настроено распределение по разделам, выберите способ распределения.</p>}
      {kind === "gia" && <p>Результаты ГИА доступны сотрудникам с соответствующим доступом.</p>}
      <GuideImage name={`${image}-issue`} alt="Параметры выдачи сессии" caption="Настройки перед проверкой сессии" />
    </GuideStep>
    <GuideStep number={4} title="Проверьте и выдайте">
      <p>Нажмите «Далее». На шаге «Проверка» сверьте аудиторию, формат, число вопросов, длительность и время доступа, если оно задано.</p>
      <p>Нажмите «Выдать сессию» и подтвердите действие. После выдачи откройте «Сессии» и найдите созданную сессию.</p>
    </GuideStep>
  </GuidePhase>;
}

function TakeGuide({ kind }: { kind: GuideId }) {
  const image = kind === "pre-exam" ? "pre" : kind;
  return <GuidePhase id="guide-take" title="Как пройти тест">
    <GuideStep number={1} title="Найдите назначенный тест">
      {kind === "current"
        ? <p>Откройте <Link to={ROUTER.TESTING + "?category=current"}>«Текущий контроль»</Link> и выберите назначенный тест.</p>
        : <p>Откройте <Link to={`/exam-test?category=${kind === "gia" ? "gia" : "exam"}`}>страницу тестирования по зачётной книжке</Link>, введите семь цифр номера и нажмите «Найти мои тесты». Выберите нужный тест.</p>}
      {kind !== "current" && <GuideImage name={`${image}-public`} alt="Поиск тестов по зачётной книжке" caption="Поиск назначенных тестов" />}
    </GuideStep>
    <GuideStep number={2} title="Подтвердите правила и начните">
      <p>Нажмите «Начать тестирование». Прочитайте инструкцию, подтвердите ознакомление и нажмите кнопку начала. Если попытка уже начата, выберите продолжение.</p>
      <GuideImage name={`${image}-student`} alt="Инструкция перед началом тестирования" caption="Подтверждение правил перед началом" />
    </GuideStep>
    <GuideStep number={3} title="Ответьте на вопросы">
      <p>Выберите ответ и переходите по вопросам с помощью кнопок «Назад», «Далее» или навигации по номерам. Ответ отправляется на сервер при выборе.</p>
      <p>{kind === "current" ? "Если в вопросе несколько правильных ответов, отметьте нужные варианты. При уходе со страницы попытка может завершиться автоматически." : "В каждом вопросе выберите один вариант ответа. Следите за оставшимся временем."}</p>
      <p>Если появилось сообщение об ошибке сохранения, проверьте соединение и дождитесь повторной отправки.</p>
    </GuideStep>
    <GuideStep number={4} title="Завершите попытку">
      <p>Когда ответы даны на все вопросы, нажмите «Завершить тест» и подтвердите сдачу. По истечении времени попытка завершается автоматически с сохранёнными ответами.</p>
    </GuideStep>
  </GuidePhase>;
}

function ResultsGuide({ kind }: { kind: GuideId }) {
  return <GuidePhase id="guide-results" title="Просмотр результатов">
    <GuideStep number={1} title="Откройте результаты сессии">
      <p>В разделе {kind === "current" ? "«Текущий контроль»" : kind === "gia" ? "«ГИА»" : "«Экзаменационные тесты»"} перейдите в «Сессии». Найдите нужную сессию и нажмите «Результаты».</p>
      <p>Проверьте список студентов, статус попытки и результат. При необходимости отфильтруйте список по группе. В записи студента можно раскрыть ответы по вопросам и увидеть выбранные и правильные варианты. В аналитике сессии сравните долю правильных ответов и частоту выбора отвлекающих вариантов: вопросы с низкой долей правильных ответов и неработающие варианты стоит пересмотреть.</p>
    </GuideStep>
    <GuideStep number={2} title="Распечатайте или сохраните ведомость">
      <p>На странице результатов откройте меню действий. Выберите «Печать результатов» или {kind === "pre-exam" ? "«Ведомость предэкзаменационного тестирования (DOCX)»" : "«Ведомость результатов (DOCX)»"}.</p>
      {kind === "gia" && <p>Для ГИА также доступна «Экзаменационная ведомость по образцу».</p>}
      <p>В диалоге печати выберите принтер или сохранение в PDF. Документ Word скачивается отдельно.</p>
    </GuideStep>
    <GuideStep number={3} title="Проверьте историю студента">
      {kind === "current"
        ? <p>Студент открывает «Текущий контроль» в личном кабинете и нажимает «Вся история». В журнале отображаются завершённые попытки и результаты.</p>
        : <p>Студент открывает страницу тестирования по зачётной книжке и выполняет поиск доступных сессий. Оценки экзаменационных тестов, предэкзаменационного тестирования и ГИА пока скрыты.</p>}
    </GuideStep>
  </GuidePhase>;
}

export function TestingGuide() {
  const [params] = useSearchParams();
  const selected: GuideId = guides.find((guide) => guide.id === params.get("section"))?.id ?? "current";
  const student = params.get("audience") === "student";
  return <>
    <nav aria-label="Для кого инструкция" className="testing-guide-phase-nav">
      <div>{["student", "teacher"].map((role) => {
        const next = new URLSearchParams(params);
        next.set("audience", role);
        return <Link key={role} to={{ search: next.toString() }} aria-current={student === (role === "student") ? "page" : undefined}>
          {role === "student" ? "Студентам" : "Преподавателям"}
        </Link>;
      })}</div>
    </nav>
    <nav aria-label="Вид тестирования" className="testing-guide-nav">
      <h2>Вид тестирования</h2>
      <div className="testing-guide-options">
        {guides.map(({ id, title, icon: Icon }) => {
          const next = new URLSearchParams(params);
          next.set("doc", "testing-guide");
          next.set("section", id);
          return <Link key={id} to={{ search: "?" + next.toString() }} aria-current={selected === id ? "page" : undefined} className="testing-guide-option">
            <span className="testing-guide-option-icon"><Icon size={22} aria-hidden="true" /></span>
            <span>{title}</span>
            {selected === id && <Check className="testing-guide-selected" size={18} aria-hidden="true" />}
          </Link>;
        })}
      </div>
    </nav>
    {student ? <div className="testing-guide-phases" key={selected}>
      <TakeGuide kind={selected} />
      <GuidePhase id="guide-results" title="Где посмотреть результат">
        <p>{selected === "current" ? "В разделе «Текущий контроль» нажмите «Вся история». Там появится результат после публикации." : "Оценки за экзамены и ГИА на странице поиска пока скрыты. Уточните результат у преподавателя."}</p>
      </GuidePhase>
    </div> : <>
    <nav aria-label="Этапы инструкции" className="testing-guide-phase-nav">
      <h2>На этой странице</h2>
      <div>{phases.map(({ id, title }) => <a key={id} href={`#${id}`}>{title}</a>)}</div>
    </nav>
    <div className="testing-guide-phases" key={selected}>
      <CreateGuide kind={selected} />
      <StructureGuide kind={selected} />
      <IssueGuide kind={selected} />
      <TakeGuide kind={selected} />
      <StatusGuide kind={selected} />
      <ResultsGuide kind={selected} />
    </div>
  </>}
  </>;
}
