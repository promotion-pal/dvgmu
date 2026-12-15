import { Children, isValidElement, type ReactNode } from "react";
import { BriefcaseBusiness, ExternalLink as ExternalLinkIcon, LifeBuoy as LifeBuoyIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";
import { DocImage } from "./doc-image.ui";

export interface DocEntry {
  id: string;
  title: string;
  summary?: string;
  content: ReactNode;
}

export interface DocGroup {
  title: string;
  items: DocEntry[];
}

export interface DocCategory {
  id: string;
  title: string;
  icon: LucideIcon;
  groups: DocGroup[];
}

type TableProps = { children: ReactNode; className?: string };

function Table({ children }: TableProps) {
  return <div className="w-full min-w-0"><table className="w-full table-fixed border-collapse text-sm">{children}</table></div>;
}
function TableHeader({ children }: TableProps) {
  return <thead className="border-b border-slate-200 bg-slate-50 text-left text-slate-700">{children}</thead>;
}
function TableBody({ children }: TableProps) {
  return <tbody className="divide-y divide-slate-200">{children}</tbody>;
}
function TableRow({ children }: TableProps) {
  return <tr className="align-top">{children}</tr>;
}
function TableHead({ children }: TableProps) {
  return <th className="break-words px-2 py-2 text-left text-xs font-semibold sm:px-3">{children}</th>;
}
function TableCell({ children, className }: TableProps) {
  return <td className={cn("break-words px-2 py-2 align-top sm:px-3", className)}>{children}</td>;
}

export const DOCS: DocCategory[] = [
  {
    id: "staff",
    title: "Сотрудникам",
    icon: BriefcaseBusiness,
    groups: [
      {
        title: "Обучение",
        items: [
          {
            id: "testing-guide",
            title: "Руководство по тестированию",
            summary: "Создание тестов, выдача сессий и прохождение в личном кабинете.",
            content: (
              <>
                <p>В портале доступны текущий контроль, экзаменационное тестирование и ГИА. Набор действий зависит от вида теста и выданных прав.</p>
                <h4 className="h4">Текущий контроль</h4>
                <ol className="list-decimal space-y-1 pl-5">
                  <li>Откройте «Текущий контроль» и создайте тест. Укажите дисциплину, факультет и курс, добавьте разделы, вопросы и варианты ответов.</li>
                  <li>Выберите тест и выдайте сессию группе или студентам. Укажите продолжительность и режим прохождения. Для контролируемой сессии задайте время открытия и закрытия.</li>
                  <li>Студент открывает текущий контроль в личном кабинете, знакомится с правилами и начинает тест. При переключении вкладки или приложения попытка может автоматически завершиться.</li>
                </ol>
                <h4 className="h4">Экзаменационное тестирование</h4>
                <ol className="list-decimal space-y-1 pl-5">
                  <li>Создайте тест в разделе предэкзаменационного тестирования и добавьте вопросы с одним правильным ответом.</li>
                  <li>Выдайте сессию, выберите получателей, время доступа и продолжительность попытки.</li>
                  <li>Студент находит назначенный тест в кабинете или по номеру зачётной книжки на странице экзаменов. Перед началом подтвердите ознакомление с правилами.</li>
                </ol>
                <h4 className="h4">ГИА</h4>
                <ol className="list-decimal space-y-1 pl-5">
                  <li>В «Банке тестов» создайте банк вопросов ГИА и распределите вопросы по разделам.</li>
                  <li>В меню карточки банка выберите «Настроить структуру ГИА». Укажите число вопросов из каждого раздела и сохраните структуру.</li>
                  <li>Откройте «Выдать» и укажите получателей и время доступа. Включите случайный подбор, чтобы каждый студент получил свой набор вопросов. При выключенной галочке набор будет общим для сессии.</li>
                  <li>Студент открывает назначенную ГИА по номеру зачётной книжки и подтверждает правила перед началом.</li>
                </ol>
                <h4 className="h4">Прохождение и результаты</h4>
                <p>Ответы сохраняются по мере выбора. Досрочная сдача доступна после ответа на все вопросы. По окончании времени попытка завершается с сохранёнными ответами. В экзаменационных тестах и ГИА переключение вкладок не останавливает таймер.</p>
                <p>Откройте «Сессии и результаты», чтобы посмотреть статистику. Результаты экзаменов и ГИА отображаются студентам при разрешённой публикации после подтверждения отделом тестирования.</p>
              </>
            ),
          },
        ],
      },
      {
        title: "Единый вход (SSO)",
        items: [
          {
            id: "staff-sso-guide",
            title: "Как войти в рабочую почту — подробная инструкция",
            summary: "Каждый шаг: что видно на экране, куда нажать, что напечатать",
            content: (
              <>
                <p>
                  Эта инструкция — для входа в <strong>рабочую почту Яндекс&nbsp;360</strong>{" "}
                  (и другие рабочие сервисы — принцип тот же). Делайте всё{" "}
                  <strong>по порядку</strong>, не пропуская шаги. Если что-то на
                  экране выглядит не так, как описано, — остановитесь и позвоните в
                  IT-отдел.
                </p>

                <div className="wrapper-card">
                  <p className="font-medium">Быстрый способ</p>
                  <p>
                    Страницу входа можно открыть сразу одной кнопкой — тогда
                    Шаги 2–4 не понадобятся:
                  </p>
                  <Button asChild size="lg" className="mt-1">
                    <a href="https://360.yandex.ru" target="_blank" rel="noreferrer">
                      Открыть Яндекс&nbsp;360
                      <ExternalLinkIcon />
                    </a>
                  </Button>
                </div>

                <h4 className="h4">Шаг 1. Проверьте, что вы знаете свой логин и пароль</h4>
                <p>
                  Нужны <strong>рабочие (доменные)</strong> логин и пароль — <u>те же
                  самые</u>, которыми вы включаете рабочий компьютер утром.
                </p>
                <ul className="list-disc pl-5 space-y-1">
                  <li>
                    <strong>Логин</strong> — короткое имя латинскими буквами, обычно
                    фамилия и инициалы: <strong>ivanov_ii</strong>. Если не помните —
                    посмотрите на экране входа в компьютер (там подписано имя
                    пользователя) или спросите в IT-отделе.
                  </li>
                  <li>
                    <strong>Пароль</strong> — тот же, что вводите при входе в
                    компьютер. Это <u>не</u> пароль от вашего личного Яндекса и{" "}
                    <u>не</u> какой-то новый пароль.
                  </li>
                </ul>
                <p className="text-muted-foreground">
                  Забыли логин или пароль — сначала обратитесь в IT-отдел, пусть
                  сбросят. Без них войти не получится.
                </p>

                <h4 className="h4">Шаг 2. Откройте браузер</h4>
                <p>
                  Браузер — программа для интернета. Подойдёт любой:{" "}
                  <strong>Google Chrome</strong>, <strong>Яндекс&nbsp;Браузер</strong>,{" "}
                  <strong>Microsoft Edge</strong>, <strong>Mozilla Firefox</strong>.
                </p>
                <p>
                  <strong>Что делать:</strong> найдите значок браузера на рабочем столе
                  (главный экран компьютера) или в полосе значков внизу экрана и
                  дважды щёлкните по нему левой кнопкой мыши. Откроется окно браузера.
                </p>

                <h4 className="h4">Шаг 3. Перейдите на страницу почты Яндекса</h4>
                <p>
                  <strong>Что на экране:</strong> вверху окна браузера есть длинная
                  белая строка — это <strong>адресная строка</strong> (в ней написан
                  адрес сайта, например <span className="text-muted-foreground">yandex.ru</span>).
                </p>
                <p>
                  <strong>Что делать:</strong>
                </p>
                <ol className="list-decimal pl-5 space-y-1">
                  <li>Щёлкните левой кнопкой мыши один раз по адресной строке — весь текст в ней выделится синим.</li>
                  <li>
                    Напечатайте с клавиатуры: <strong>mail.yandex.ru</strong>{" "}
                    (маленькими буквами, без пробелов, точки как показано).
                  </li>
                  <li>
                    Нажмите на клавиатуре клавишу <strong>Enter</strong> (большая
                    клавиша справа от букв).
                  </li>
                </ol>
                <p>Откроется страница Яндекс&nbsp;Почты.</p>

                <h4 className="h4">Шаг 4. Нажмите кнопку «Войти»</h4>
                <p>
                  <strong>Что на экране:</strong> страница Яндекса. В{" "}
                  <strong>правом верхнем углу</strong> — кнопка <strong>«Войти»</strong>{" "}
                  (рядом может быть оранжевая кнопка «Подключить» — она не нужна).
                </p>
                <p>
                  <strong>Что делать:</strong> щёлкните по кнопке <strong>«Войти»</strong>{" "}
                  левой кнопкой мыши один раз.
                </p>
                <DocImage
                  n={1}
                  alt="Главная страница Яндекс 360, стрелка указывает на кнопку «Войти» в правом верхнем углу рядом с кнопкой «Подключить»"
                  caption="Шаг 4. Кнопка «Войти» — в правом верхнем углу страницы"
                />

                <h4 className="h4">Шаг 5. Введите АДРЕС рабочей почты (с @fesmu.ru)</h4>
                <p>
                  <strong>Что на экране:</strong> тёмная карточка{" "}
                  <strong>«Войдите с ID»</strong>, переключатель{" "}
                  <strong>«Почта / Телефон»</strong> (оставьте <strong>«Почта»</strong>)
                  и поле <strong>«Логин или email»</strong>.
                </p>
                <p>
                  <strong>Что делать:</strong> напечатайте в поле <u>полный адрес</u>{" "}
                  вашей рабочей почты — <strong>с окончанием @fesmu.ru</strong>. Например:
                </p>
                <div className="wrapper-card">
                  <p className="font-medium">ivanov_ii@fesmu.ru</p>
                </div>
                <DocImage
                  n={2}
                  alt="Карточка «Войдите с ID»: вкладка «Почта», пустое поле «Логин или email». Подсказка: укажите свои инициалы + @fesmu.ru, например konoplev_rr@fesmu.ru"
                  caption="Шаг 5. В поле «Логин или email» — адрес рабочей почты полностью, с @fesmu.ru"
                />
                <p>
                  Затем нажмите кнопку <strong>«Далее»</strong> под полем.
                </p>
                <DocImage
                  n={3}
                  alt="Та же карточка: в поле введён адрес рабочей почты konoplev_rr@fesmu.ru, ниже кнопка «Далее»"
                  caption="Шаг 5. Поле заполнено — нажмите «Далее»"
                />
                <p className="text-muted-foreground">
                  Здесь <strong>@fesmu.ru нужно</strong> — по этому окончанию Яндекс
                  понимает, что вы сотрудник ДВГМУ, и отправляет вас на страницу
                  входа университета.
                </p>

                <h4 className="h4">Шаг 6. Дождитесь, пока откроется авторизационное окно университета</h4>
                <p>
                  <strong>Что на экране:</strong> через 1–2 секунды страница
                  сменится сама. Откроется <strong>окно авторизации</strong>{" "}
                  по центру экрана. На ней написано:
                </p>
                <ul className="list-disc pl-5 space-y-1">
                  <li>крупно — <strong>«Вход»</strong></li>
                  <li>ниже серым — <strong>«Доменная учётная запись»</strong></li>
                  <li>два поля: <strong>«Логин»</strong> и <strong>«Пароль»</strong></li>
                  <li>синяя кнопка <strong>«Войти»</strong></li>
                </ul>
                <p className="font-medium">
                  Если вы видите именно это окно авторизации с надписью «Доменная
                  учётная запись» — вы на правильной странице.
                </p>
                <DocImage
                  n={4}
                  alt="Тёмная карточка «Вход» с подписью «Доменная учётная запись», поля «Логин» (заполнено konoplev_rr, без @fesmu.ru) и «Пароль», синяя кнопка «Войти». Подсказки: логин без @fesmu.ru, пароль — от почты или рабочего компьютера"
                  caption="Шаг 6. Окно «Вход» университета. Дальше: логин — без @fesmu.ru (Шаг 7), пароль — рабочий (Шаг 8)"
                />
                <p className="text-muted-foreground">
                  Если вместо окна авторизации осталась обычная белая страница
                  Яндекса и она просит пароль — не вводите там ничего, закройте
                  вкладку и начните заново с Шага&nbsp;3. Возможно, вы случайно
                  вошли в личный Яндекс.
                </p>

                <h4 className="h4">Шаг 7. В поле «Логин» напечатайте ТОЛЬКО короткое имя (БЕЗ @fesmu.ru)</h4>
                <p>
                  <strong>Что делать:</strong> щёлкните мышкой по полю{" "}
                  <strong>«Логин»</strong> и напечатайте <u>только</u> ваше короткое
                  имя. Без «собаки», без точек в конце, без домена (как на картинке
                  к Шагу&nbsp;6 — там в поле «Логин» стоит <strong>konoplev_rr</strong>,
                  а не konoplev_rr@fesmu.ru).
                </p>
                <div className="wrapper-card p-0 overflow-hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>✅ Напишите так</TableHead>
                        <TableHead>❌ Так писать НЕЛЬЗЯ</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow>
                        <TableCell className="whitespace-normal">
                          <strong>ivanov_ii</strong>
                        </TableCell>
                        <TableCell className="whitespace-normal text-muted-foreground">
                          ivanov_ii@fesmu.ru
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="whitespace-normal">
                          <strong>ivanov_ii</strong>
                        </TableCell>
                        <TableCell className="whitespace-normal text-muted-foreground">
                          ivanov_ii@dvgmu.local
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="whitespace-normal">
                          <strong>ivanov_ii</strong>
                        </TableCell>
                        <TableCell className="whitespace-normal text-muted-foreground">
                          DVGMU\ivanov_ii
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>
                <p className="text-muted-foreground">
                  Почему без «@fesmu.ru»: на <u>этой</u> странице система добавляет
                  окончание сама. Если вы напишете его ещё раз, получится{" "}
                  <span className="text-muted-foreground">ivanov_ii@fesmu.ru@fesmu.ru</span>{" "}
                  — и вход не пройдёт.
                </p>

                <h4 className="h4">Шаг 8. В поле «Пароль» введите рабочий пароль</h4>
                <p>
                  <strong>Что делать:</strong> щёлкните по полю <strong>«Пароль»</strong>{" "}
                  и наберите ваш рабочий (доменный) пароль — тот же, что для входа в
                  компьютер.
                </p>
                <h4 className="h4">Шаг 9. Нажмите синюю кнопку «Войти»</h4>
                <p>
                  <strong>Что делать:</strong> щёлкните по синей кнопке{" "}
                  <strong>«Войти»</strong> внизу карточки один раз и подождите.
                </p>
                <p>
                  Ваш логин и пароль проверятся на сервере университета. Это занимает
                  1–3 секунды. Пароль <strong>нигде не сохраняется</strong> — ни на
                  этой странице, ни в Яндексе.
                </p>

                <h4 className="h4">Шаг 10. Готово — вы в почте</h4>
                <p>
                  Тёмное окно закроется, и вы окажетесь <strong>внутри рабочей
                  почты</strong>: слева список папок («Входящие», «Отправленные»…),
                  справа — письма. Это значит, что вход выполнен.
                </p>
                <p>
                  Проверить, что вы вошли под <u>рабочей</u> учётной записью: нажмите
                  на кружок с аватаром в <strong>правом верхнем углу</strong> — во
                  всплывающем меню будет ваша фамилия и адрес{" "}
                  <strong>…@fesmu.ru</strong>.
                </p>
                <DocImage
                  n={5}
                  alt="Меню аккаунта Яндекс 360 в правом верхнем углу: фамилия сотрудника, адрес рабочей почты …@fesmu.ru, пункты «Почта», «Диск», «Справка», «Поддержка», «Выйти»"
                  caption="Шаг 10. Клик по аватару справа вверху: здесь видно рабочий адрес и кнопка «Выйти»"
                />

                <h4 className="h4">Что будет дальше</h4>
                <ul className="list-disc pl-5 space-y-1">
                  <li>
                    <strong>В течение рабочего дня</strong> при открытии других
                    рабочих сервисов (диск, календарь) пароль спрашивать не будут —
                    вход произойдёт сам.
                  </li>
                  <li>
                    <strong>На следующий день</strong> или после перезагрузки
                    компьютера, возможно, попросят войти снова — повторите с Шага&nbsp;2.
                  </li>
                  <li>
                    <strong>Чтобы выйти</strong> (например, если за компьютером
                    работает несколько человек): нажмите на кружок с аватаром в
                    правом верхнем углу → <strong>«Выйти»</strong> (см. картинку к
                    Шагу&nbsp;10).
                  </li>
                </ul>

                <h4 className="h4">Ничего не помогло — оставьте заявку в Help Desk</h4>
                <p>
                  Обязательно укажите <strong>ФИО</strong> и{" "}
                  <strong>номер кабинета</strong> — по логину не всегда можно
                  однозначно найти сотрудника. Текст заявки можно скопировать и
                  просто дополнить своими данными:
                </p>
                <div className="wrapper-card">
                  <p className="font-medium">
                    Не могу авторизоваться в Яндекс&nbsp;360.
                    <br />
                    ФИО: Иванов Иван Иванович
                    <br />
                    Кабинет: 305
                  </p>
                </div>
                <Button asChild size="lg" className="mt-1">
                  <a href="https://hd.fesmu.ru" target="_blank" rel="noreferrer">
                    <LifeBuoyIcon />
                    Открыть Help Desk
                  </a>
                </Button>
              </>
            ),
          },
          {
            id: "staff-sso-problems",
            title: "Не получается войти — что делать",
            summary: "Частые ошибки по шагам и что написать в IT-отдел",
            content: (
              <>
                <p>
                  Найдите свою ситуацию в таблице и выполните, что указано. Если не
                  помогло — напишите в IT-отдел (что именно сообщить — в конце
                  страницы).
                </p>

                <div className="wrapper-card p-0 overflow-hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Что происходит</TableHead>
                        <TableHead>Что делать</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      <TableRow>
                        <TableCell className="whitespace-normal">
                          <strong>Шаг&nbsp;5–6.</strong> Вместо окна авторизации
                          «Доменная учётная запись» осталась обычная белая страница
                          Яндекса и просит пароль
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          Вы вводите личный Яндекс, а не рабочий. Закройте вкладку,
                          начните заново с Шага&nbsp;3 и на Шаге&nbsp;5 впишите адрес{" "}
                          <strong>с @fesmu.ru</strong>.
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="whitespace-normal">
                          <strong>Шаг&nbsp;9.</strong> «Неверный логин или пароль»
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          В поле «Логин» — только короткое имя{" "}
                          <strong>без @fesmu.ru</strong> (Шаг&nbsp;7). Проверьте
                          раскладку и <strong>Caps&nbsp;Lock</strong>. Пароль — тот
                          же, что для входа в компьютер. Недавно меняли пароль —
                          подождите 5–10&nbsp;минут. Много раз ошиблись подряд —
                          учётка могла временно заблокироваться, подождите
                          ~30&nbsp;минут.
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="whitespace-normal">
                          <strong>Шаг&nbsp;9.</strong> «Сервис аутентификации
                          временно недоступен»
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          Чаще всего у учётной записи не заполнен рабочий e-mail.
                          Заявка в IT-отдел: «прошу добавить рабочую почту (атрибут
                          mail) для учётной записи <strong>ivanov_ii</strong>». Если
                          то же самое у коллег — это временный сбой, попробуйте позже.
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="whitespace-normal">
                          <strong>После Шага&nbsp;9.</strong> Вход прошёл, но Яндекс
                          пишет «пользователь не найден» / «нет доступа к организации»
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          Вас ещё не завели в организацию Яндекс&nbsp;360 либо адрес в
                          Яндексе отличается от рабочей почты. Заявка в IT-отдел с
                          логином и ФИО.
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="whitespace-normal">
                          <strong>Шаг&nbsp;4.</strong> Сразу открывается чужой аккаунт,
                          окно входа не появляется
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          На компьютере сохранён чужой вход. Откройте приватное окно
                          браузера (<strong>Ctrl+Shift+N</strong> в Chrome,{" "}
                          <strong>Ctrl+Shift+P</strong> в Firefox) и войдите там; либо
                          выйдите из чужого аккаунта (аватар справа вверху →
                          «Выйти»).
                        </TableCell>
                      </TableRow>
                      <TableRow>
                        <TableCell className="whitespace-normal">
                          <strong>Шаг&nbsp;6.</strong> Страница не открывается / «не
                          удаётся соединиться»
                        </TableCell>
                        <TableCell className="whitespace-normal">
                          Проверьте интернет. Если у коллег тоже не открывается —
                          сообщите в IT-отдел, проблема на стороне сервиса.
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>

                <h4 className="h4">Что сообщить в IT-отдел</h4>
                <p>Чтобы заявку обработали быстрее, укажите сразу всё:</p>
                <ul className="list-disc pl-5 space-y-1">
                  <li>рабочий логин (например, <strong>ivanov_ii</strong>) и ФИО</li>
                  <li>на каком <strong>шаге</strong> инструкции появилась ошибка</li>
                  <li>
                    <strong>точный текст ошибки</strong> — лучше скриншот всего экрана
                  </li>
                  <li>дата и время попытки</li>
                  <li>
                    что уже пробовали (сменить браузер, приватное окно, подождать)
                  </li>
                </ul>

                <h4 className="h4">Ничего не помогло — оставьте заявку в Help Desk</h4>
                <p>
                  Обязательно укажите <strong>ФИО</strong> и{" "}
                  <strong>номер кабинета</strong> — по логину не всегда можно
                  однозначно найти сотрудника. Текст заявки можно скопировать и
                  просто дополнить своими данными:
                </p>
                <div className="wrapper-card">
                  <p className="font-medium">
                    Не могу авторизоваться в Яндекс&nbsp;360.
                    <br />
                    ФИО: Иванов Иван Иванович
                    <br />
                    Кабинет: 305
                  </p>
                </div>
                <Button asChild size="lg" className="mt-1">
                  <a href="https://hd.fesmu.ru" target="_blank" rel="noreferrer">
                    <LifeBuoyIcon />
                    Открыть Help Desk
                  </a>
                </Button>
              </>
            ),
          },
        ],
      },
    ],
  },
];

function nodeText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  return Children.toArray(node).map((child) => {
    if (!isValidElement(child)) return nodeText(child);
    const props = child.props as {
      children?: ReactNode;
      alt?: string;
      caption?: string;
      title?: string;
      href?: string;
      "aria-label"?: string;
    };
    return [nodeText(props.children), props.alt, props.caption, props.title, props.href, props["aria-label"]]
      .filter(Boolean)
      .join(" ");
  }).join(" ");
}

export interface SearchableDoc extends DocEntry {
  category: DocCategory;
  group: DocGroup;
  searchText: string;
}

export const DOC_INDEX: SearchableDoc[] = DOCS.flatMap((category) =>
  category.groups.flatMap((group) => group.items.map((entry) => ({
    ...entry,
    category,
    group,
    searchText: [category.title, category.id, group.title, entry.title, entry.summary, nodeText(entry.content)]
      .filter(Boolean)
      .join(" ")
      .toLocaleLowerCase("ru-RU"),
  }))),
);
