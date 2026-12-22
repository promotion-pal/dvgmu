import { Link } from "react-router-dom";
import { ROUTE } from "@/shared/config/path";
import { NotificationBell } from "@/widgets/notifications";
import { appConfig } from "@/shared/config/app";
import { SidebarTrigger } from "@/shared/ui/sidebar";
import { Separator } from "@/shared/ui/separator";
import React, { useState } from "react";
import { HeaderContext, useHeader } from "./header.fn";

export const HeaderProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [title, setTitle] = useState("ДВГМУ");
  const [description, setDescription] = useState<string | undefined>();
  const [actions, setActions] = useState<React.ReactNode | undefined>();

  const setHeader = (
    newTitle: string,
    newDesc?: string,
    newActions?: React.ReactNode,
  ) => {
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

export const Header = ({ notifications = false }: { notifications?: boolean }) => {
  const { title, description, actions } = useHeader();

  if (notifications) {
    return (
      <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b px-3 py-2 sm:px-6">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <SidebarTrigger aria-label="Меню портала" className="size-11 rounded-full text-brand" />
          <Link className="flex min-h-11 items-center font-serif text-2xl font-semibold text-brand" to={ROUTE.HOME}>
            {appConfig.name}
          </Link>
        </div>
        <NotificationBell />
      </header>
    );
  }

  return (
    <header className="w-full border-b bg-background/95 backdrop-blur sticky top-0 z-50">
      <div className="grid min-h-16 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-3 py-2 sm:px-6">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="h-6" />

          <div className="flex min-w-0 flex-1 flex-col justify-center">
            <div className="flex flex-wrap items-center gap-2 wrap-anywhere">
              <span className="hidden text-sm font-semibold tracking-wide text-foreground/60 uppercase sm:inline">
                {appConfig.name}
              </span>
              <span className="hidden text-muted-foreground/30 font-light sm:inline">/</span>
              <h1 className="text-base font-bold text-foreground tracking-tight transition-all">
                {title}
              </h1>
            </div>

            {description && (
              <p className="text-xs text-muted-foreground mt-0.5 transition-all">
                {description}
              </p>
            )}
          </div>
          {actions && (
            <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2 transition-all">
              {actions}
            </div>
          )}
        </div>
        <div className="flex self-start"><NotificationBell /></div>
      </div>
    </header>
  );
};
