import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Search, SlidersHorizontal } from "lucide-react";
import { useUserProvider } from "@/features/provider/user.provider";
import { QuickTaskRequest } from "@/features/tasks/quick-task-request";
import { useTaskAccess } from "@/features/tasks/task-access";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { quickActions, roleNames, useNavigation } from "@/widgets/layout/navigation";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { schedulaClient } from "@/widgets/schedula/schedula.api";
import { usePlannerQuery } from "@/widgets/schedula/schedula-planner.fn";
import { QuickActionSettings } from "@/widgets/overview/quick-action-settings";
import { HomeHighlights } from "@/widgets/overview/home-highlights";
import { DaySchedule } from "@/widgets/overview/day-schedule";
import { campusTime } from "@/widgets/overview/campus-time";
import "@/widgets/overview/overview.css";

function Welcome() {
  const profile = useUserProvider((state) => state.profile);
  const { role, setPanel } = useNavigation();
  const [{ greeting, night, date, nextChange }, setTime] = useState(campusTime);
  useEffect(() => {
    const refresh = () => setTime(campusTime());
    const resume = () => {
      if (!document.hidden) refresh();
    };
    const timer = window.setTimeout(refresh, Math.max(0, nextChange - Date.now()));
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, [nextChange]);
  const name = profile?.firstName.trim();
  return (
    <section className="welcome" data-night={night}>
      <h1>
        {greeting}
        {name && `, ${name}`}!
      </h1>
      <p>
        <span>{date[0].toUpperCase() + date.slice(1)}&nbsp;·</span> {roleNames[role]}
      </p>
      <div className="campus-window">
        <button onClick={() => setPanel("search")}>
          <Search />
          <span>Найти сервис или действие</span>
          <kbd>⌘ K</kbd>
        </button>
      </div>
    </section>
  );
}

function AllSections() {
  const { setPanel } = useNavigation();
  return (
    <button className="portal-link" onClick={() => setPanel("directory")}>
      Все разделы <ArrowRight />
    </button>
  );
}

function Favorites() {
  const { favorites, setPanel } = useNavigation();
  return (
    <section>
      <div className="overview-heading">
        <h2>Избранное</h2>
        <button className="portal-link" onClick={() => setPanel("favorites")}>
          <SlidersHorizontal />
          Настроить
        </button>
      </div>
      {favorites.length ? (
        <div className="saved-links">
          {favorites.map((item) => (
            <Link key={item.url} to={item.url}>
              <item.icon />
              <span>{item.title}</span>
            </Link>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground">Выберите нужные разделы в настройках избранного.</p>
      )}
      <div className="mt-2">
        <AllSections />
      </div>
    </section>
  );
}

function QuickActions({ showCalendar }: { showCalendar: boolean }) {
  const { role, items, preferredActions, actionsKey } = useNavigation();
  const actions = quickActions(role, items, showCalendar, preferredActions);
  const tasks = useTaskAccess();
  return (
    <nav aria-label="Быстрые действия" className="mt-4 flex flex-wrap justify-center gap-2">
      {actions.map(({ url, title, icon: Icon }) =>
        url === ROUTE.TASKS ? (
          <QuickTaskRequest key={url} />
        ) : (
          <Button key={url} variant="outline" className="rounded-full text-brand" asChild>
            <Link to={url}>
              <Icon />
              <span className="min-w-0 whitespace-normal wrap-anywhere">{title}</span>
            </Link>
          </Button>
        ),
      )}
      <QuickActionSettings key={actionsKey} showCalendar={showCalendar} />
      {tasks?.failed && (
        <div role="status">
          Не удалось проверить доступ к очередям заявок.{" "}
          <button className="portal-link" onClick={tasks.retry}>
            Повторить
          </button>
        </div>
      )}
    </nav>
  );
}

export default function HomePage() {
  const { recent, roles } = useNavigation();
  const personal = roles.includes(UserRole.STUDENT) || roles.includes(UserRole.TEACHER);
  const check = usePlannerQuery(schedulaClient.scheduleFetch,
    personal ? { personal: true, checkPersonalLessons: true } : undefined);
  const showCalendar = check?.data?.hasPersonalLessons === true;
  return (
    <div className="overview">
      <Welcome />
      <QuickActions showCalendar={showCalendar} />
      <div className="overview-columns">
        {showCalendar ? <DaySchedule /> : personal && !check ? null : <HomeHighlights />}
        <Favorites />
      </div>
      <section className="border-t pt-3">
        <div className="overview-heading">
          <h2>Недавние разделы</h2>
          <AllSections />
        </div>
        {recent.length ? (
          <div className="recent-links">
            {recent.map((item) => (
              <Link key={item.url} to={item.url}>
                <item.icon />
                <span>{item.title}</span>
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground">Здесь появятся разделы, которые вы открывали.</p>
        )}
      </section>
    </div>
  );
}
