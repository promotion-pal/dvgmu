import { Link } from "react-router-dom";
import { usePayrollAccess } from "@/features/salaria/payroll-access";
import { payrollServer, payslipsDemo } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";

// Route salary questions directly to the private service. No ticket body,
// payroll identifier, employee name or attachment enters the dispatcher feed.
export function PayrollQuestions({ view }: { view: "new" | "mine" | "queue" }) {
  const access = usePayrollAccess();
  if (!payrollServer || !payslipsDemo) return null;
  if (view === "queue") {
    return access?.canAnswerQuestions ? (
      <Button asChild variant="outline">
        <Link to={payrollServer.questionQueue.path}>{payrollServer.questionQueue.title}</Link>
      </Button>
    ) : null;
  }
  if (!access?.hasPersonalPayslips) return null;
  return (
    <Button asChild variant="outline">
      <Link to={payslipsDemo.path + (view === "mine" ? "?view=questions" : "")}>
        {view === "mine" ? "Мои вопросы по расчётным листкам" : "Задать вопрос по расчётному листку"}
      </Link>
    </Button>
  );
}
