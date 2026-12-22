import { Outlet, useMatch } from "react-router-dom";
import { useSyncExternalStore } from "react";
import { ROUTE } from "@/shared/config/path";
import { Footer } from "./footer";
import { Header, HeaderProvider } from "./header";
import { AppSidebar } from "./sidebar";
import { SidebarInset, SidebarProvider } from "@/shared/ui/sidebar";
import type { FC } from "react";

const drawerQuery = "(width < 64rem)";
function subscribeDrawer(onChange: () => void) {
  const media = window.matchMedia(drawerQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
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
  const notifications = useMatch(ROUTE.NOTIFICATIONS);
  const mailings = useMatch(ROUTE.MAILINGS);
  const notificationShell = !!(notifications || mailings);
  const drawer = useSyncExternalStore(subscribeDrawer, () => window.matchMedia(drawerQuery).matches, () => false);
  const content = (
    <HeaderProvider>
      <div className="flex flex-col min-h-screen bg-background w-full">
        {!notViewHeader && <Header notifications={notificationShell} />}

        <main id={notificationShell ? "notifications-main" : undefined} tabIndex={notificationShell ? -1 : undefined} className="flex-1 min-w-0 flex items-stretch justify-center">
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
    <SidebarProvider drawer={notificationShell ? drawer : undefined} className={notificationShell ? "notifications notification-shell" : undefined}>
      {notificationShell && (
        <a href="#notifications-main" className="sr-only z-50 focus:not-sr-only focus:absolute focus:bg-background focus:p-4">
          Перейти к содержимому
        </a>
      )}
      <AppSidebar
        key={notificationShell ? "notifications" : "default"}
        drawerClassName={notificationShell ? "notifications notification-drawer" : undefined}
      />
      <SidebarInset role={notificationShell ? "presentation" : undefined} className="min-w-0">{content}</SidebarInset>
    </SidebarProvider>
  );
};
