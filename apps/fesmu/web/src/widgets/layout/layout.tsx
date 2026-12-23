import { Outlet } from "react-router-dom";
import { Footer } from "./footer";
import { Header, HeaderProvider } from "./header";
import { AppSidebar } from "./sidebar";
import { SidebarProvider } from "@/shared/ui/sidebar";
import type { FC } from "react";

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
