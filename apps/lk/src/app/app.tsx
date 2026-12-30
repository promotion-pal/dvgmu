import { lazy, Suspense, useEffect } from "react";
import PayrollAccessProvider from "@/features/salaria/PayrollAccessProvider";
import { BrowserRouter, Navigate, useLocation } from "react-router";
import { PageRoutes } from "../page";
import { DocumentsPage } from "../page/documents.page";
import { SupportPage } from "../page/support.page";
import { ApplicationHeader, Sidebar } from "@/widgets/layout/sidebar.ui";
import { useUserProvider } from "@/widgets/session";
import { LoginPage } from "@/widgets/auth";
import { clearLegacyAuthStorage } from "@/widgets/auth";
import { AUTH_EXPIRED_EVENT } from "@/shared/lib/connect-transport";
import { ROUTER } from "@/shared/config/path";
import { useAppLanguage } from "@/widgets/test/testing-i18n";
import { InboxProvider } from "@/widgets/notifications";

const PublicExamTestPage = lazy(() => import("../page/test.page").then(({ PublicExamTestPage: page }) => ({ default: page })));
const PublicSchedulaArchivePage = lazy(() => import("../page/schedula.page").then(({ PublicSchedulaArchivePage: page }) => ({ default: page })));

function App() {
  const { language } = useAppLanguage();
  return (
    <div data-app-language={language}>
      <BrowserRouter>
        <RoutedApp />
      </BrowserRouter>
    </div>
  );
}

function RoutedApp() {
  const { pathname } = useLocation();
  if (pathname === ROUTER.AUTH) return <AuthenticatedApp />;
  if (pathname === ROUTER.EXAM_ACCESS) return <PublicLayout><Suspense fallback={<main className="grid min-h-screen place-items-center bg-slate-100 text-sm text-slate-500">Загружаю тесты…</main>}><PublicExamTestPage /></Suspense></PublicLayout>;
  if (pathname === ROUTER.SCHEDULA_PUBLIC) return <PublicLayout><Suspense fallback={<main className="grid min-h-screen place-items-center bg-slate-100 text-sm text-slate-500">Загружаю расписание…</main>}><PublicSchedulaArchivePage /></Suspense></PublicLayout>;
  if (pathname === ROUTER.DOCUMENTS || pathname === ROUTER.DOCUMENTS_LEGACY) return <PublicPageRoute page={<DocumentsPage />} />;
  if (pathname === ROUTER.SUPPORT) return <PublicPageRoute page={<SupportPage />} />;
  return <AuthenticatedApp />;
}

function PublicPageRoute({ page }: { page: React.ReactNode }) {
  const status = useUserProvider((state) => state.status);
  const userId = useUserProvider((state) => state.userId);
  return status === "ready"
    ? <InboxProvider key={userId?.toString()}><Sidebar>{page}</Sidebar></InboxProvider>
    : <PublicLayout>{page}</PublicLayout>;
}

function PublicLayout({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-screen flex-col">
    <ApplicationHeader />
    <div className="min-w-0 flex-1">{children}</div>
  </div>;
}

function AuthenticatedApp() {
  const status = useUserProvider((state) => state.status);
  const me = useUserProvider((state) => state.me);
  const userId = useUserProvider((state) => state.userId);
  const refreshSession = useUserProvider((state) => state.refreshSession);
  const logout = useUserProvider((state) => state.logout);
  const location = useLocation();
  const { pathname } = location;

  useEffect(() => {
    clearLegacyAuthStorage();
    void me();
    const expire = () => void logout();
    window.addEventListener(AUTH_EXPIRED_EVENT, expire);
    const refreshTimer = window.setInterval(() => void refreshSession(), 10 * 60 * 1000);
    return () => {
      window.removeEventListener(AUTH_EXPIRED_EVENT, expire);
      window.clearInterval(refreshTimer);
    };
  }, [logout, me, refreshSession]);

  if (status === "idle" || status === "checking" || status === "loading" && userId !== null) {
    return <main className="grid min-h-screen place-items-center bg-slate-100 text-sm text-slate-500">Загрузка…</main>;
  }

  if (status !== "ready") {
    if (pathname === ROUTER.AUTH) return <LoginPage />;
    return <Navigate to={ROUTER.AUTH} replace state={{ from: `${pathname}${location.search}${location.hash}` }} />;
  }
  if (pathname === ROUTER.AUTH) {
    const from = (location.state as { from?: unknown } | null)?.from;
    const target = typeof from === "string" && from.startsWith("/") && !from.startsWith("//") ? from : ROUTER.INDEX;
    return <Navigate to={target} replace />;
  }

  return <InboxProvider key={userId?.toString()}><PayrollAccessProvider><Sidebar><PageRoutes /></Sidebar></PayrollAccessProvider></InboxProvider>;
}

export default App
