import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, useLocation } from "react-router";
import { IndexPage } from "./page";
import { DocumentsPage } from "./page/documents.page";
import { SupportPage } from "./page/support.page";
import { Sidebar } from "@/widgets/layout/sidebar";
import { useUserProvider } from "@/features/provider/user.provider";
import { LoginPage } from "@/features/provider/login.page";
import { clearLegacyAuthStorage } from "@/features/provider/auth.session";
import { AUTH_EXPIRED_EVENT } from "@/shared/lib/connect-transport";
import { ROUTER } from "@/shared/config/path";

const PublicExamTestWidget = lazy(() => import("@/widgets/test").then(({ PublicExamTestWidget: widget }) => ({ default: widget })));

function App() {
  return (
    <BrowserRouter>
      <RoutedApp />
    </BrowserRouter>
  );
}

function RoutedApp() {
  const { pathname } = useLocation();
  if (pathname === ROUTER.EXAM_ACCESS) return <Suspense fallback={<main className="grid min-h-screen place-items-center bg-slate-100 text-sm text-slate-500">Загружаю тесты…</main>}><PublicExamTestWidget /></Suspense>;
  if (pathname === ROUTER.DOCUMENTS || pathname === ROUTER.DOCUMENTS_LEGACY) return <PublicPageRoute page={<DocumentsPage />} />;
  if (pathname === ROUTER.SUPPORT) return <PublicPageRoute page={<SupportPage />} />;
  return <AuthenticatedApp />;
}

function PublicPageRoute({ page }: { page: React.ReactNode }) {
  const status = useUserProvider((state) => state.status);
  return status === "ready" ? <Sidebar>{page}</Sidebar> : page;
}

function AuthenticatedApp() {
  const status = useUserProvider((state) => state.status);
  const me = useUserProvider((state) => state.me);
  const userId = useUserProvider((state) => state.userId);
  const refreshSession = useUserProvider((state) => state.refreshSession);
  const logout = useUserProvider((state) => state.logout);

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

  if (status !== "ready") return <LoginPage />;

  return (
    <Sidebar>
      <IndexPage />
    </Sidebar>
  );
}

export default App
