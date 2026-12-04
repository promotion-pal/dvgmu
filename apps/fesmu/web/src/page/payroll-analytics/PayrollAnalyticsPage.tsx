import { useEffectEvent, useLayoutEffect } from "react";
import { useHeader } from "@/widgets/layout/header";
import { PayrollAnalytics } from "@/widgets/payroll-analytics";
import { sample } from "./sample";
export default function PayrollAnalyticsPage() {
  const { setHeader } = useHeader();
  const title = useEffectEvent((label: string) => setHeader(label));
  useLayoutEffect(() => {
    title("Аналитика зарплаты");
    return () => title("ДВГМУ");
  }, []);
  return <PayrollAnalytics sample={sample} />;
}
