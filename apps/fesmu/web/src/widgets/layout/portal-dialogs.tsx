import { useEffect } from "react";
import { Link } from "react-router-dom";
import { LogOut, Star } from "lucide-react";
import { useUserProvider } from "@/features/provider/user.provider";
import { summarizePermissions } from "@/shared/config/permissions";
import { ROUTE } from "@/shared/config/path";
import { signOut } from "@/shared/config/session";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { handleOptionKeys } from "@/shared/components/filter/option-keys";
import { Input } from "@/shared/ui/input";
import { useSidebar } from "@/shared/ui/sidebar-context";
import { roleNames, searchSections, useNavigation } from "./navigation";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";

const titles = {
  search: "Найти раздел",
  directory: "Все разделы",
  favorites: "Настроить избранное",
  account: "Пользователь",
};

function Account({ close }: { close: () => void }) {
  const { user, profile } = useUserProvider();
  const { roles } = useNavigation();
  const permissions = user?.permissions ?? [];
  return (
    <>
      <dl className="grid gap-1">
        <dt className="text-muted-foreground">Учётная запись</dt>
        <dd className="font-semibold">
          {[profile?.firstName, profile?.lastName].filter(Boolean).join(" ") ||
            "Профиль не заполнен"}
        </dd>
        <dd>{profile?.username}</dd>
        <dd>{profile?.email}</dd>
        <dt className="mt-3 text-muted-foreground">Роли и доступы</dt>
        <dd>{roles.map((role) => roleNames[role]).join(", ") || "Роли не назначены"}</dd>
        {!roles.includes(UserRole.ADMIN) && (
          <dd>{permissions.length ? summarizePermissions(permissions).join(", ") : "Права не назначены"}</dd>
        )}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link to={ROUTE.USER.PROFILE} onClick={close}>
            Открыть профиль
          </Link>
        </Button>
        <Button variant="outline" onClick={signOut}>
          <LogOut />
          Выйти
        </Button>
      </div>
    </>
  );
}

function Directory({ close }: { close: () => void }) {
  const { groups, preferences, favorites, recent, toggleFavorite, panel, active, query, setQuery } = useNavigation();
  const suggestions = [
    { label: "Недавние разделы", items: recent },
    { label: "Избранное", items: favorites.filter((item) => !recent.includes(item)) },
  ].filter((group) => group.items.length);
  const matches = panel === "search" && !query.trim() && suggestions.length
    ? suggestions
    : searchSections(groups, query);
  const edit = panel === "favorites";
  return (
    <div className="grid min-w-0 gap-3" onKeyDown={handleOptionKeys}>
      <Input
        type="search"
        aria-label="Поиск по разделам"
        placeholder="Найти сервис или действие"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="grid gap-4">
        {!matches.length && <p role="status">Ничего не найдено</p>}
        {matches.map((group) => (
          <section key={group.label}>
            <h3 className="mb-1 font-semibold">{group.label}</h3>
            {group.items.map((item) => {
              const saved = favorites.some((favorite) => favorite.url === item.url);
              const content = (
                <>
                  <item.icon />
                  <span>{item.title}</span>
                </>
              );
              return edit ? (
                <button
                  className="nav-row"
                  data-option
                  key={item.url}
                  disabled={!preferences.ready}
                  aria-pressed={saved}
                  onClick={() => toggleFavorite(item.url)}
                >
                  {content}
                  <Star className={saved ? "fill-current" : ""} />
                </button>
              ) : (
                <Link
                  className="nav-row"
                  key={item.url}
                  data-option
                  to={item.url}
                  aria-current={active === item.url ? "page" : undefined}
                  onClick={close}
                >
                  {content}
                </Link>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}

export function PortalDialogs() {
  const { panel, setPanel, setQuery } = useNavigation();
  const { setOpenMobile } = useSidebar();
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.code !== "KeyK" || panel) return;
      if (document.querySelector('[data-slot="dialog-content"]')) return;
      event.preventDefault();
      setPanel("search");
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [panel, setPanel]);
  function closePanel() {
    setPanel(undefined);
    setQuery("");
  }
  function followLink() {
    closePanel();
    setOpenMobile(false);
  }
  return (
    <Dialog
      open={!!panel}
      onOpenChange={(open) => {
        if (!open) closePanel();
      }}
    >
      <DialogContent aria-describedby={undefined} className="sm:max-w-xl">
        {panel && (
          <>
            <DialogHeader>
              <DialogTitle>{titles[panel]}</DialogTitle>
            </DialogHeader>
            {panel === "account" ? (
              <Account close={followLink} />
            ) : (
              <Directory close={followLink} />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
