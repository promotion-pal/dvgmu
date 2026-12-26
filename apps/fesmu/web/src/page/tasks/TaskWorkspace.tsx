import { Navigate, NavLink, Outlet, useLocation } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { useTaskAccess } from "@/features/tasks/task-access";
import { workSections } from "@/features/tasks/workspace";
import { ACCESS } from "@/shared/config/access";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";

export function TaskWorkspace() {
  const access = useTaskAccess();
  const admin = useUserProvider(s => s.hasRole(...ACCESS.ADMIN));
  const { pathname } = useLocation();
  const links = workSections(access?.rights, admin);
  const entry = pathname === ROUTE.TASK_WORK;
  if (entry && !access?.failed) {
    if (!access?.rights) return <p role="status">Проверяем доступ…</p>;
    return <Navigate replace to={links[0]?.to ?? ROUTE.MY_TASKS} />;
  }
  return (
    <div className="w-full min-w-0">
      {access?.failed && (
        <p role="alert" className="px-(--gutter) py-3">Не удалось обновить разделы. <Button onClick={access.retry}>Повторить</Button></p>
      )}
      {!!links.length && (
        <nav aria-label="Работа с заявками" className="flex flex-wrap gap-1 border-b px-(--gutter) py-2">
          {links.map(({ to, label, count }) => (
            <NavLink key={to} to={to} className={({ isActive }) =>
              "inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium " +
              (isActive ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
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
