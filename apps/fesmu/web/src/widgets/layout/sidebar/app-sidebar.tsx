import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowRight, ChevronRight, LayoutGrid, Search, Star, Terminal } from "lucide-react";
import { useUserProvider } from "@/features/provider/user.provider";
import { ROUTE } from "@/shared/config/path";
import { Sidebar, SidebarFooter } from "@/shared/ui/sidebar";
import { useSidebar } from "@/shared/ui/sidebar-context";
import {
  NavigationContext,
  roleNames,
  useNavigation,
  useNavigationModel,
  type Section,
} from "../navigation";
import { PortalDialogs } from "../portal-dialogs";
import "../portal.css";

function SectionLink({ item }: { item: Section }) {
  const { active } = useNavigation();
  const { setOpenMobile } = useSidebar();
  return (
    <Link
      className="nav-row"
      to={item.url}
      data-active={item.url === active}
      aria-current={item.url === active ? "page" : undefined}
      onClick={() => setOpenMobile(false)}
    >
      <item.icon />
      <span>{item.title}</span>
    </Link>
  );
}

function SectionGroup({ group }: { group: ReturnType<typeof useNavigation>["groups"][number] }) {
  const { active } = useNavigation();
  const selected = group.items.some((item) => item.url === active);
  const [expanded, setExpanded] = useState(selected);
  const links = group.items.map((item) => <SectionLink key={item.url} item={item} />);
  if ("direct" in group || group.items.length === 1) return links;
  return (
    <div>
      <button className="nav-row" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <group.icon />
        <span>{group.label}</span>
        <ChevronRight className={expanded ? "rotate-90" : ""} />
      </button>
      {expanded && <div className="ms-3 border-s ps-1">{links}</div>}
    </div>
  );
}

function FavoriteRow({ item }: { item: Section }) {
  const { toggleFavorite, active, preferences } = useNavigation();
  const { setOpenMobile } = useSidebar();
  return (
    <div className="nav-favorite flex items-center">
      <Link
        className="nav-row"
        to={item.url}
        aria-current={item.url === active ? "page" : undefined}
        onClick={() => setOpenMobile(false)}
      >
        <item.icon />
        <span>{item.title}</span>
      </Link>
      <button
        className="portal-icon"
        disabled={!preferences.ready}
        aria-label={`Убрать из избранного «${item.title}»`}
        onClick={() => toggleFavorite(item.url)}
      >
        <Star className="fill-current" />
      </button>
    </div>
  );
}

function MainNavigation() {
  const { groups, active, role, favorites, setPanel } = useNavigation();
  const { setOpenMobile, isMobile } = useSidebar();
  const profile = useUserProvider((state) => state.profile);
  const name =
    [profile?.firstName, profile?.lastName].filter(Boolean).join(" ") ||
    profile?.username ||
    "Профиль";
  const { pathname } = useLocation();
  const mark = (
    <Link
      to={ROUTE.HOME}
      className="portal-mark"
      aria-current={pathname === ROUTE.HOME ? "page" : undefined}
      onClick={() => setOpenMobile(false)}
    >
      <Terminal />
      <span>
        ДВГМУ<small>FESMU</small>
      </span>
    </Link>
  );
  return (
    <Sidebar>
      <nav aria-label="Основная навигация" className="portal-nav">
        {isMobile && <div className="shrink-0 px-3 pt-2">{mark}</div>}
        <div className="portal-nav-scroll">
          {!isMobile && mark}
          <button className="nav-row nav-search" onClick={() => setPanel("search")}>
            <Search />
            <span>Найти раздел</span>
            <kbd>⌘ K</kbd>
          </button>
          <div className="flex items-center justify-between ps-2">
            <h2>Избранное</h2>
            <button className="portal-link px-2" onClick={() => setPanel("favorites")}>
              {favorites.length ? "Ещё" : "Настроить"}
            </button>
          </div>
          {favorites.slice(0, 4).map((item) => (
            <FavoriteRow key={item.url} item={item} />
          ))}
          <h2 className="mx-2 mt-4 border-t pt-3 pb-1">Разделы</h2>
          <div key={role + ":" + active}>
            {groups.map((group) => (
              <SectionGroup key={group.label} group={group} />
            ))}
          </div>
        </div>
        <SidebarFooter className="shrink-0 px-3 pt-0">
          <div className="border-y py-1 text-brand">
            <button className="nav-row" onClick={() => setPanel("directory")}>
              <LayoutGrid />
              <span>Все разделы</span>
              <ArrowRight />
            </button>
          </div>
          <button className="nav-row py-2" onClick={() => setPanel("account")}>
            <b
              className="grid size-10 shrink-0 place-items-center rounded-full bg-muted text-brand"
              aria-hidden
            >
              {name
                .split(" ")
                .slice(0, 2)
                .map((part) => part[0])
                .join("")
                .toUpperCase()}
            </b>
            <span>
              <strong className="block">{name}</strong>
              <span className="text-sm font-normal text-muted-foreground">{roleNames[role]}</span>
            </span>
            <ChevronRight />
          </button>
        </SidebarFooter>
        {isMobile && <PortalDialogs />}
      </nav>
    </Sidebar>
  );
}

export function AppSidebar({ children }: { children?: ReactNode }) {
  const model = useNavigationModel();
  const { openMobile, isMobile } = useSidebar();
  return (
    <NavigationContext.Provider value={model}>
      <MainNavigation />
      {children}
      {(!openMobile || !isMobile) && <PortalDialogs />}
    </NavigationContext.Provider>
  );
}
