import { GuideStep } from "./guide-step.ui";
import { Link } from "react-router";
import { ArrowRight, BriefcaseBusiness, ExternalLink, GraduationCap } from "lucide-react";
import { ROUTER } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { useAppLanguage } from "@/widgets/test/testing-i18n";
import { DocImage } from "./doc-image.ui";
import { GuideCatDialog } from "./guide-cat.ui";
import "./testing-guide.css";

export function PortalLoginGuide() {
  const { tr } = useAppLanguage();

  return (
    <div className="testing-guide portal-login-guide">
      <div className="portal-login-options">
        <section className="portal-login-option">
          <LoginOption title="Студент" description="Вход по номеру зачётной книжки и паролю студенческого аккаунта." icon={GraduationCap} href={`${ROUTER.DOCUMENTS}?doc=portal-student-login-guide`} />
          <DocImage src="/docs/img/portal-auth/student-login.png" alt={tr("Экран входа студента")} caption={tr("Экран входа студента")} />
        </section>
        <section className="portal-login-option">
          <LoginOption title="Сотрудник" description="Вход по рабочей почте и паролю доменной учётной записи." icon={BriefcaseBusiness} href={`${ROUTER.DOCUMENTS}?doc=portal-employee-login-guide`} />
          <DocImage src="/docs/img/portal-auth/employee-login.png" alt={tr("Экран входа сотрудника")} caption={tr("Экран входа сотрудника")} />
        </section>
      </div>
    </div>
  );
}

function LoginOption({
  title,
  description,
  icon: Icon,
  href,
}: {
  title: string;
  description: string;
  icon: typeof GraduationCap;
  href: string;
}) {
  const { tr } = useAppLanguage();
  return (
    <Link
      to={href}
      className="group flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 transition-all hover:border-blue-200 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700">
        <Icon aria-hidden="true" className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-slate-900">{tr(title)}</span>
        <span className="mt-1 block text-sm leading-relaxed text-slate-600">{tr(description)}</span>
        <span className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-blue-700">
          {tr("Подробная инструкция")}
          <ArrowRight aria-hidden="true" className="size-3.5 transition-transform group-hover:translate-x-0.5" />
        </span>
      </span>
    </Link>
  );
}

export function StudentLoginGuide() {
  const { tr } = useAppLanguage();
  return (
    <div className="space-y-5">
      <p>{tr("Для входа понадобятся номер зачётной книжки и пароль студента.")}</p>
      <Button asChild size="lg">
        <Link to={ROUTER.INDEX}>
          {tr("Открыть личный кабинет")}
          <ArrowRight aria-hidden="true" />
        </Link>
      </Button>

      <GuideStep number={1} title={tr("Что подготовить")}>
        <ul className="list-disc space-y-2 pl-5">
          <li>{tr("Номер зачётной книжки полностью, без пробелов.")}</li>
          <li>{tr("Пароль студенческой учётной записи. Для первого входа используйте первичный пароль.")}</li>
        </ul>
      </GuideStep>
      <GuideStep number={2} title={tr("Вход студента по шагам")}>
        <ol className="list-decimal space-y-2 pl-5">
          <li>{tr("Откройте страницу личного кабинета.")}</li>
          <li>{tr("Введите номер зачётной книжки без пробелов в первое поле.")}</li>
          <li>{tr("Введите пароль студенческой учётной записи и нажмите «Войти».")}</li>
          <li>{tr("После успешного входа откроется главная страница личного кабинета.")}</li>
        </ol>
        <GuideCatDialog>{tr("Копируете номер зачётной книжки? Проверьте, нет ли пробела в конце.")}</GuideCatDialog>
        <DocImage
          src="/docs/img/portal-auth/student-login.png"
          alt={tr("Форма входа студента с номером зачётной книжки 1234567")}
          caption={tr("Экран входа студента")}
        />
      </GuideStep>

      <GuideStep number={3} title={tr("Как сменить пароль")}>
        <p>{tr("Студенты без роли сотрудника могут сменить пароль в профиле.")}</p>
        <ol className="list-decimal space-y-2 pl-5">
          <li>{tr("Откройте меню и нажмите на своё имя внизу.")}</li>
          <li>{tr("В профиле нажмите на три точки справа и выберите «Сменить пароль».")}</li>
        </ol>
        <DocImage
          src="/docs/img/portal-auth/password-menu.png"
          alt={tr("Профиль студента с открытым меню действий и пунктом «Сменить пароль»")}
        />
        <ol start={3} className="list-decimal space-y-2 pl-5">
          <li>{tr("Введите текущий пароль, придумайте новый пароль длиной не менее 8 символов и повторите его.")}</li>
          <li>{tr("Нажмите «Сохранить пароль» и дождитесь сообщения «Пароль изменён». При следующем входе используйте новый пароль.")}</li>
        </ol>
        <DocImage
          src="/docs/img/portal-auth/password-change.png"
          alt={tr("Окно смены пароля с полями текущего, нового и повторного пароля")}
        />
      </GuideStep>
      <aside className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-relaxed text-amber-950">
        <strong>{tr("Не удаётся войти?")}</strong>{" "}
        {tr(
          "Проверьте номер зачётной книжки, раскладку клавиатуры и Caps Lock. Если забыли пароль или не получили начальный, обратитесь в IT-поддержку. Пароль в обращении указывать не нужно.",
        )}
      </aside>
      <Button asChild variant="outline">
        <a href={ROUTER.HELP_DESK} target="_blank" rel="noreferrer">
          {tr("Оставить заявку в IT-поддержку")}
          <ExternalLink aria-hidden="true" />
        </a>
      </Button>
    </div>
  );
}

export function EmployeeLoginGuide() {
  const { tr } = useAppLanguage();
  return (
    <div className="testing-guide space-y-5">
      <p>{tr("Войдите с рабочей почтой университета и доменным паролем.")}</p>
      <Button asChild size="lg">
        <Link to={ROUTER.INDEX}>
          {tr("Открыть личный кабинет")}
          <ArrowRight aria-hidden="true" />
        </Link>
      </Button>

      <GuideStep number={1} title={tr("Что подготовить")}>
        <ul className="list-disc space-y-2 pl-5">
          <li>{tr("Рабочий адрес электронной почты с окончанием @fesmu.ru.")}</li>
          <li>{tr("Действующий доменный пароль, который вы используете для входа в рабочие сервисы университета.")}</li>
        </ul>
      </GuideStep>
      <GuideStep number={2} title={tr("Вход сотрудника по шагам")}>
        <ol className="list-decimal space-y-2 pl-5">
          <li>{tr("Откройте страницу личного кабинета.")}</li>
          <li>{tr("В поле «Email или номер зачётной книжки» введите полный рабочий адрес, например primer_ii@fesmu.ru.")}</li>
          <li>{tr("Введите доменный пароль и нажмите «Войти».")}</li>
          <li>{tr("После проверки данных откроется личный кабинет.")}</li>
        </ol>
        <GuideCatDialog>
          {tr("Введите адрес целиком, вместе с @fesmu.ru. Подойдёт тот же пароль, что и для рабочих сервисов.")}
        </GuideCatDialog>
        <DocImage
          src="/docs/img/portal-auth/employee-login.png"
          alt={tr("Форма входа сотрудника с корпоративной почтой primer_ii@fesmu.ru")}
          caption={tr("Экран входа сотрудника")}
        />
      </GuideStep>

      <section className="rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm leading-relaxed text-slate-700">
        <h2 className="mb-2 mt-0 text-base font-semibold text-slate-900">{tr("Как система проверяет вход")}</h2>
        <p className="m-0">
          {tr(
            "Рабочая почта используется для поиска профиля сотрудника в MDM. Затем пароль проверяется через AD FS. Преобразование адреса в доменную учётную запись выполняется автоматически.",
          )}
        </p>
        <p className="mb-0 mt-2 font-medium">
          {tr("Введите именно рабочую почту @fesmu.ru. Указывать AD ID или вручную менять адрес на доменный не нужно.")}
        </p>
      </section>

      <GuideStep number={3} title={tr("Если вы одновременно студент и сотрудник")}>
        <p>
          {tr(
            "Для входа как сотрудник используйте рабочую почту и доменный пароль. Для входа как студент — номер зачётной книжки и пароль студенческой учётной записи.",
          )}
        </p>
      </GuideStep>
      <GuideStep number={4} title={tr("Не удаётся войти?")}>
        <ul className="list-disc space-y-2 pl-5">
          <li>{tr("Убедитесь, что указали полный рабочий адрес с окончанием @fesmu.ru и без пробелов.")}</li>
          <li>{tr("Проверьте раскладку клавиатуры и Caps Lock. Используйте тот же доменный пароль, что и для рабочих сервисов.")}</li>
          <li>
            {tr(
              "Если пароль доменной учётной записи забыт или заблокирован, обратитесь в IT-поддержку. Изменить доменный пароль в личном кабинете нельзя.",
            )}
          </li>
        </ul>
        <Button asChild variant="outline">
          <a href={ROUTER.HELP_DESK} target="_blank" rel="noreferrer">
            {tr("Оставить заявку в IT-поддержку")}
            <ExternalLink aria-hidden="true" />
          </a>
        </Button>
      </GuideStep>
    </div>
  );
}
