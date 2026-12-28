import { Link, Navigate, NavLink, Outlet, useLocation } from "react-router";
import { useUserProvider } from "@/widgets/session";
import { useTaskAccess } from "@/features/tasks/task-access";
import { workSections } from "@/features/tasks/workspace";
import { UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";

export function TaskWorkspace() {
  const access = useTaskAccess();
  const admin = useUserProvider(s => s.user?.roles.includes(UserRole.ADMIN) === true);
  const pathname = useLocation().pathname.replace(/\/+$/, "");
  const links = workSections(access?.rights, admin);
  const mine = pathname === ROUTE.MY_TASKS || pathname.startsWith(ROUTE.MY_TASKS + "/");
  const entry = pathname === ROUTE.TASK_WORK;
  if (entry && !access?.failed) {
    if (!access?.rights) return <p role="status">Проверяем доступ…</p>;
    const start = access.rights.canDispatch ? ROUTE.TASK_DISPATCH
      : access.rights.canExecute ? ROUTE.ASSIGNED_TASKS : links[0]?.to;
    return <Navigate replace to={start ?? ROUTE.MY_TASKS} />;
  }
  return (
    <div className="w-full min-w-0">
      {!mine && access?.failed && (
        <p role="alert" className="px-(--gutter) py-3">Не удалось обновить разделы. <Button onClick={access.retry}>Повторить</Button></p>
      )}
      {!!links.length && (
        <nav aria-label="Разделы заявок" className="flex flex-wrap gap-1 border-b px-(--gutter) py-2">
          {[[ROUTE.MY_TASKS, "Мои заявки"], [ROUTE.TASK_WORK, "Работа с заявками"]].map(([to, label]) => {
            const current = mine === (to === ROUTE.MY_TASKS);
            return (
              <Link key={to} to={to} aria-current={current ? "page" : undefined}
                className={"inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium " +
                  (current ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
                {label}
              </Link>
            );
          })}
        </nav>
      )}
      {!mine && !!links.length && (
        <nav aria-label="Работа с заявками" className="flex flex-wrap gap-1 border-b px-(--gutter) py-2">
          {links.map(({ to, label, count }) => (
            <NavLink key={to} to={to} className={({ isActive }) =>
              "inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-medium " +
              (isActive ? "bg-muted text-primary" : "hover:bg-muted")}>
              {label}
              {count !== undefined && <span className="rounded-full bg-background px-2 text-xs leading-5 text-foreground tabular-nums">{count}</span>}
            </NavLink>
          ))}
        </nav>
      )}
      <Outlet />
    </div>
  );
}
