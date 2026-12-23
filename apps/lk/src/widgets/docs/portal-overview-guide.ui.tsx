import { Link } from "react-router";
import { ArrowRight, BarChart3, ClipboardCheck, ClipboardList, FileText, House, UserRound } from "lucide-react";
import { ROUTER } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { GuideCatDialog } from "./guide-cat.ui";
import { useAppLanguage } from "@/widgets/test/testing-i18n";

const featureCards = [
  {
    title: "Главная",
    description: "Часто открываете один и тот же сервис? Найдите его карточку на главной.",
    icon: House,
    doc: "portal-home-guide",
  },
  {
    title: "Профиль",
    description: "Сменили группу? Загляните в профиль. Если там ещё указана прежняя группа, сообщите в деканат.",
    icon: UserRound,
    doc: "portal-profile-guide",
  },
  {
    title: "Документы",
    description: "Ищете инструкцию? Попробуйте ввести в поиске одно слово, например «справка».",
    icon: FileText,
    doc: "portal-documents-guide",
  },
  {
    title: "Мои справки",
    description: "Уже заказали справку? В истории заявок видно, готова ли она.",
    icon: ClipboardList,
    doc: "portal-certificates-guide",
  },
  {
    title: "Тестирование",
    description: "Для текущего контроля войдите в кабинет. Для экзамена или ГИА приготовьте номер зачётной книжки.",
    icon: ClipboardCheck,
    doc: "testing-guide&audience=student",
  },
  {
    title: "Общежитие",
    description: "Записались на дежурство? Проверьте дату в списке «Мои дежурства».",
    icon: House,
    doc: "portal-dormitory-guide",
  },
  {
    title: "Аналитика",
    description: "Чтобы узнать, сколько ответов пришло за неделю, выберите её даты в фильтре.",
    icon: BarChart3,
    doc: "portal-analytics-guide",
  },
];

export function PortalOverviewGuide() {
  const { tr } = useAppLanguage();
  return (
    <div className="testing-guide-steps">
      <section className="overflow-hidden rounded-2xl bg-gradient-to-br from-blue-950 via-blue-900 to-indigo-800 px-5 py-5 text-white sm:px-7">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="m-0 text-xl font-bold leading-tight text-white sm:text-2xl">{tr("С чего начать работу в личном кабинете")}</h2>
          <Button asChild className="shrink-0 bg-white text-blue-950 hover:bg-blue-50">
            <Link to={ROUTER.INDEX}>{tr("Открыть личный кабинет")}<ArrowRight aria-hidden="true" /></Link>
          </Button>
        </div>
      </section>
      <h2>{tr("Основные разделы")}</h2>
      <div className="grid gap-4 md:grid-cols-2">
        {featureCards.map(({ title, description, icon: Icon, doc }) => (
          <Link key={doc} to={ROUTER.DOCUMENTS + "?doc=" + doc} className="group flex min-w-0 flex-col gap-3 rounded-[1.25rem] border border-slate-300 bg-white p-4 text-slate-950 no-underline transition-colors hover:border-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-800 sm:p-5">
            <span className="flex items-center gap-3 text-base font-semibold">
              <Icon className="size-5" aria-hidden />
              {tr(title)}
              <ArrowRight className="ml-auto size-4 shrink-0" aria-hidden />
            </span>
            <GuideCatDialog>{tr(description)}</GuideCatDialog>
          </Link>
        ))}
      </div>
    </div>
  );
}
