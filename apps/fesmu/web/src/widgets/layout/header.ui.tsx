import { NotificationBell } from "@/widgets/notifications";
import { appConfig } from "@/shared/config/app";
import { SidebarTrigger } from "@/shared/ui/sidebar";
import { LayoutGrid, Moon, Search, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { roleNames, useNavigation } from "./navigation";
import React, { useState } from "react";
import { HeaderContext, useHeader } from "./header.fn";

export const HeaderProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [title, setTitle] = useState("ДВГМУ");
  const [description, setDescription] = useState<string | undefined>();
  const [actions, setActions] = useState<React.ReactNode | undefined>();

  const setHeader = (newTitle: string, newDesc?: string, newActions?: React.ReactNode) => {
    setTitle(newTitle);
    setDescription(newDesc);
    setActions(newActions);
  };

  return (
    <HeaderContext.Provider value={{ title, description, actions, setHeader }}>
      {children}
    </HeaderContext.Provider>
  );
};

export const Header = () => {
  const { title, description, actions } = useHeader();

  const { role, roles, chooseRole, setPanel } = useNavigation();
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  return (
    <header className="portal-header">
      <div className="portal-toolbar">
        <SidebarTrigger className="portal-icon" />
        {!!roles.length && (
          <div className="portal-roles" role="group" aria-label="Роль">
            {roles.map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={value === role}
                onClick={() => chooseRole(value)}
              >
                {roleNames[value]}
              </button>
            ))}
          </div>
        )}
        <div className="portal-tools">
          <button
            className="portal-icon"
            aria-label="Все разделы"
            onClick={() => setPanel("directory")}
          >
            <LayoutGrid />
          </button>
          <button
            className="portal-icon"
            aria-label="Поиск по порталу"
            onClick={() => setPanel("search")}
          >
            <Search />
          </button>
          <NotificationBell />
          <button
            className="portal-icon"
            aria-label={dark ? "Включить светлую тему" : "Включить тёмную тему"}
            onClick={() => setTheme(dark ? "light" : "dark")}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
        </div>
      </div>
      {(title !== appConfig.name || description || actions) && (
        <div className="portal-context">
          <h1 className="h1">{title}</h1>
          {description && <p className="text-muted-foreground">{description}</p>}
          {actions}
        </div>
      )}
    </header>
  );
};
