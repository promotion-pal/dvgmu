import { GuideStep } from "./guide-step.ui";
import { DocImage } from "./doc-image.ui";
import { Link } from "react-router";
import { ArrowRight, CircleHelp } from "lucide-react";
import { ROUTER } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { useAppLanguage } from "@/widgets/test/testing-i18n";

const guides = {
  home: {
    title: "Главная",
    purpose: "На главной странице выберите сервис, с которым хотите работать.",
    steps: ["Откройте меню и выберите «Главная».", "Найдите карточку нужного сервиса.", "Нажмите на карточку, чтобы открыть сервис.", "Чтобы выбрать другой сервис, вернитесь на «Главную»."],
    note: "Набор карточек зависит от вашей роли и прав доступа.",
    href: ROUTER.INDEX,
  },
  profile: {
    title: "Профиль",
    purpose: "Проверьте, правильно ли указаны ваши личные данные, курс и группа.",
    steps: ["Откройте меню и нажмите на своё имя внизу.", "Сверьте имя, фамилию и контактные данные.", "В блоке «Учебный профиль» проверьте курс, группу и факультет."],
    note: "Если вы нашли ошибку или не видите учебных данных, обратитесь в деканат. Самостоятельно исправить их в профиле нельзя.",
    href: ROUTER.PROFILE,
  },
  documents: {
    title: "Руководство",
    purpose: "В руководстве собраны инструкции и материалы для студентов и сотрудников.",
    steps: ["Откройте меню и выберите «Руководство».", "Выберите категорию или введите в поиске ключевое слово, например «справка».", "Нажмите на название инструкции. Внизу статьи можно вернуться к списку или открыть следующую."],
    note: "Если поиск ничего не нашёл, выберите «Все разделы» и сократите запрос.",
    href: ROUTER.DOCUMENTS,
  },
  certificates: {
    title: "Мои справки",
    purpose: "Отправьте заявку в деканат и следите за её статусом в личном кабинете.",
    steps: ["В меню выберите «Мои справки».", "В блоке «Новая заявка» укажите вид справки и количество экземпляров.", "Проверьте данные и нажмите «Отправить».", "Найдите заявку в блоке «История заявок». Рядом с ней указан статус."],
    note: "Если при отправке появилась ошибка, сначала проверьте историю заявок. Повторите отправку, только если заявки там нет.",
    href: ROUTER.MY_DOCUMENT_REQUESTS,
  },
  dormitory: {
    title: "Общежитие",
    purpose: "Запишитесь на свободную дату в следующем месяце.",
    steps: ["В меню «Общежитие» выберите «Дежурство».", "В блоке «Записаться на дежурство» откройте календарь.", "Выберите свободную дату и нажмите «Записаться».", "Убедитесь, что выбранная дата появилась в списке «Мои дежурства»."],
    note: "Если запись недоступна, проверьте корпус и комнату в профиле.",
    href: ROUTER.DORMITORY,
  },
  analytics: {
    title: "Аналитика",
    purpose: "Здесь можно посмотреть, сколько ответов поступило по каждой анкете за выбранный период.",
    steps: ["В меню выберите «Аналитика».", "В блоке «Период ответов» выберите нужные даты.", "Найдите анкету и посмотрите сводку за этот период.", "Чтобы увидеть новые ответы, нажмите «Обновить данные»."],
    note: "В сводку попадают ответы, полученные в выбранные даты.",
    href: ROUTER.ANALYTICS,
  },
} as const;

export type PortalSectionGuideId = keyof typeof guides;

export function PortalSectionGuide({ section }: { section: PortalSectionGuideId }) {
  const { tr } = useAppLanguage();
  const guide = guides[section];

  return (
    <div className="testing-guide-steps">
      <GuideStep number={1} title={tr(guide.title)}>
        <p>{tr(guide.purpose)}</p>
        <ol className="list-decimal space-y-3 pl-5">
          {guide.steps.map((step) => <li key={step}>{tr(step)}</li>)}
        </ol>
        <DocImage src={`/docs/img/sections/${section}.svg`} alt={tr(guide.title)} caption={tr("Схема действий")} />
      </GuideStep>
      <aside className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-relaxed text-amber-900">
        <CircleHelp aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-amber-700" />
        <p className="m-0"><strong>{tr("Полезно знать")}.</strong> {tr(guide.note)}</p>
      </aside>
      <Button asChild size="lg">
        <Link to={guide.href}>{tr("Открыть раздел")}<ArrowRight aria-hidden="true" /></Link>
      </Button>
    </div>
  );
}
