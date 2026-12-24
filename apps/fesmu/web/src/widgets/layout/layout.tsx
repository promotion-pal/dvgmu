import { Outlet } from "react-router-dom";
import { useNavigation } from "./navigation";
import { Footer } from "./footer";
import { Header, HeaderProvider } from "./header";
import { AppSidebar } from "./sidebar";
import { SidebarProvider } from "@/shared/ui/sidebar";
import type { FC } from "react";

function PreferenceStatus() {
  const { preferences } = useNavigation();
  if (!preferences.failed) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center justify-center gap-2 p-2 text-sm">
      {preferences.saving ? "Изменения не сохранены." : "Не удалось загрузить избранное и быстрые действия."}
      <button className="portal-link" onClick={preferences.retry}>Повторить</button>
    </div>
  );
}

interface LayoutProps {
  notViewHeader?: boolean;
  notViewFooter?: boolean;
  notViewSidebar?: boolean;
}
export const Layout: FC<LayoutProps> = ({
  notViewHeader = false,
  notViewFooter = false,
  notViewSidebar = false,
}) => {
  const content = (
    <HeaderProvider>
      <div className="flex min-h-screen min-w-0 flex-1 flex-col bg-background">
        {!notViewHeader && <Header />}

        {!notViewSidebar && <PreferenceStatus />}
        <main id="portal-main" tabIndex={-1} className="portal-main">
          <Outlet />
        </main>

        {!notViewFooter && <Footer />}
      </div>
    </HeaderProvider>
  );

  if (notViewSidebar) {
    return content;
  }

  return (
    <SidebarProvider>
      <a
        href="#portal-main"
        className="skip-link"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("portal-main")?.focus();
        }}
      >
        Перейти к содержимому
      </a>
      <AppSidebar>{content}</AppSidebar>
    </SidebarProvider>
  );
};
