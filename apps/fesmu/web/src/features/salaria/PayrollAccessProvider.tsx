import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { PayrollPermission, type PayrollAccessResponse } from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { useUserProvider } from "@/features/provider/user.provider";
import { isLoopback } from "@/shared/config/access";
import { PayrollAccessContext, type PayrollAccess } from "./payroll-access";
import { payrollClient, payrollDenied } from "./payroll-api";

export default function PayrollAccessProvider({ children }: { children: ReactNode }) {
  const user = useUserProvider((state) => state.user);
  const { pathname } = useLocation();
  const eligible = isLoopback() && user?.roles.some((role) => role === UserRole.STAFF || role === UserRole.ADMIN);
  const actor = eligible ? String(user?.mdmId) : undefined;
  const [refreshCount, setRefreshCount] = useState(0);
  const refresh = useCallback(() => setRefreshCount((count) => count + 1), []);
  const [result, setResult] = useState<{
    actor: string;
    status: PayrollAccess["status"];
    data?: PayrollAccessResponse;
  }>();

  useEffect(() => {
    if (!actor) return;
    const controller = new AbortController();
    payrollClient.payrollAccessFetch({}, { signal: controller.signal }).then(
      (data) => {
        if (!controller.signal.aborted) setResult({ actor, status: "ready", data });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setResult({ actor, status: payrollDenied(error) ? "denied" : "error" });
      },
    );
    return () => controller.abort();
  }, [actor, pathname, refreshCount]);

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
        refreshCount,
        refresh,
      }}
    >
      {children}
    </PayrollAccessContext.Provider>
  );
}
