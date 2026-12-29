import { createContext, useContext } from "react";
import type { PayrollAccessResponse } from "@fesmu/contract/fesmu/salaria/v1/salaria_pb";

export type PayrollAccess = {
  status: "loading" | "ready" | "denied" | "error";
  data?: PayrollAccessResponse;
  canSummarize: boolean;
  canSummarizeUniversity: boolean;
  canManage: boolean;
  hasPersonalPayslips: boolean;
  canAnswerQuestions: boolean;
  canImport: boolean;
  refreshCount: number;
  refresh: () => void;
};

export const PayrollAccessContext = createContext<PayrollAccess | null>(null);
export const usePayrollAccess = () => useContext(PayrollAccessContext);
