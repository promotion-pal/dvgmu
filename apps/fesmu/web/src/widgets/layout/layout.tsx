import { useEffectEvent, useLayoutEffect } from "react";
import { Outlet, useLocation, useNavigationType } from "react-router-dom";
import { useNavigation } from "./navigation";
import { Footer } from "./footer";
import { Header, HeaderProvider } from "./header";
import { AppSidebar } from "./sidebar";
import { SidebarProvider } from "@/shared/ui/sidebar";
import type { FC } from "react";

const scrollPositions = new Map<string, number>();

function restoreClippedScroll(top: number) {
  const fits = () => top + window.innerHeight <= document.documentElement.scrollHeight;
  if (fits()) return;
  const events = ["wheel", "pointerdown", "keydown", "focusin"];
  const observer = new ResizeObserver(() => {
    if (!fits()) return;
    stop();
    window.scrollTo(0, top);
  });
  function stop() {
    observer.disconnect();
    for (const event of events) window.removeEventListener(event, stop, true);
  }
  for (const event of events) window.addEventListener(event, stop, { capture: true, passive: true });
  observer.observe(document.body);
  return stop;
}

function usePageScroll() {
  const { pathname, hash, key } = useLocation();
  const navigationType = useNavigationType();
  const resetScroll = useEffectEvent(() => {
    if (navigationType !== "POP" && !hash) window.scrollTo(0, 0);
  });
  useLayoutEffect(() => resetScroll(), [pathname]);
  useLayoutEffect(() => {
    const top = scrollPositions.get(key);
    const cancel = navigationType === "POP" && !hash && top ? restoreClippedScroll(top) : undefined;
    return () => {
      cancel?.();
      scrollPositions.delete(key);
      if (window.scrollY) scrollPositions.set(key, window.scrollY);
      if (scrollPositions.size > 50) scrollPositions.delete(scrollPositions.keys().next().value!);
    };
  }, [key, hash, navigationType]);
}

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
  usePageScroll();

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
