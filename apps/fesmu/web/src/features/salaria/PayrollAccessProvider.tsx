import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { PayrollPermission, type PayrollAccessResponse } from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { useUserProvider } from "@/features/provider/user.provider";
import { payrollServer, ROUTE } from "@/shared/config/path";
import { isLoopback } from "@/shared/config/access";
import { PayrollAccessContext, type PayrollAccess } from "./payroll-access";
import { payrollClient, payrollDenied } from "./payroll-api";

export default function PayrollAccessProvider({ children }: { children: ReactNode }) {
  const user = useUserProvider((state) => state.user);
  const { pathname } = useLocation();
  const [visible, setVisible] = useState(!document.hidden);
  const eligible = isLoopback() && user?.roles.some((role) => role === UserRole.STAFF || role === UserRole.ADMIN);
  const actor = eligible && visible ? user?.uuid : undefined;
  const staffActor = user?.roles.includes(UserRole.STAFF) ? actor : undefined;
  const [overview, setOverview] = useState<{ actor: string; hasPersonalPayslips: boolean; canAnswerQuestions: boolean; canImport: boolean }>();
  const [refreshCount, setRefreshCount] = useState(0);
  const refresh = useCallback(() => setRefreshCount((count) => count + 1), []);
  const [result, setResult] = useState<{
    actor: string;
    status: PayrollAccess["status"];
    data?: PayrollAccessResponse;
  }>();

  useEffect(() => {
    const changed = () => {
      setVisible(!document.hidden);
      if (document.hidden) {
        setOverview(undefined);
        setResult(undefined);
      }
    };
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);

  useEffect(() => {
    if (!actor) return;
    const controller = new AbortController();
    const check = () => payrollClient.payrollAccessFetch({}, { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) setResult({ actor, status: "ready", data });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setResult({ actor, status: payrollDenied(error) ? "denied" : "error" });
      },
    );
    const watch = pathname === payrollServer?.summary.path || pathname === payrollServer?.permissions.path || pathname === ROUTE.USER.USERS;
    let timer: number | undefined;
    const run = async () => {
      await check();
      if (watch && !controller.signal.aborted) timer = window.setTimeout(run, 30_000);
    };
    void run();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [actor, pathname, refreshCount]);

  useEffect(() => {
    if (!staffActor) return;
    const controller = new AbortController();
    const update = (data?: { latest: string; canAnswerQuestions: boolean; canImport: boolean }) => {
      if (!controller.signal.aborted) setOverview({
        actor: staffActor, canImport: data?.canImport === true, hasPersonalPayslips: Boolean(data?.latest), canAnswerQuestions: data?.canAnswerQuestions === true,
      });
    };
    payrollClient.overview({}, { signal: controller.signal }).then(update, () => update());
    return () => controller.abort();
  }, [staffActor, pathname, refreshCount]);

  useEffect(() => {
    if (!actor) return;
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted) refresh();
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", resume);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", resume);
    };
  }, [actor, refresh]);

  const current = actor && result?.actor === actor ? result : undefined;
  const data = current?.data;
  const personal = staffActor && overview?.actor === staffActor ? overview : undefined;
  const canSummarizeUniversity = data?.grants.some(({ permission }) =>
    permission === PayrollPermission.UNIVERSITY_SUMMARY,
  ) ?? false;
  return (
    <PayrollAccessContext.Provider
      value={{
        status: actor ? current?.status ?? "loading" : "denied",
        data,
        canSummarize: canSummarizeUniversity || data?.grants.some(({ permission }) =>
          permission === PayrollPermission.UNIT_SUMMARY,
        ) === true,
        canSummarizeUniversity,
        canManage: data?.canManage === true,
        hasPersonalPayslips: personal?.hasPersonalPayslips === true,
        canImport: personal?.canImport === true,
        canAnswerQuestions: personal?.canAnswerQuestions === true,
        refreshCount,
        refresh,
      }}
    >
      {children}
    </PayrollAccessContext.Provider>
  );
}
