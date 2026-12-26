import { createContext, useContext } from "react";
import type { GetMyTaskAccessResponse } from "@fesmu/contract/tasks/service/task_service_pb";

export type TaskCapability = "canViewRegistry" | "canDispatch" | "canExecute" | "canViewQueues" | "canViewAnalytics";
export type TaskAccess = Pick<GetMyTaskAccessResponse, Exclude<TaskCapability, "canDispatch" | "canViewRegistry">> & Partial<Pick<GetMyTaskAccessResponse, "canViewRegistry" | "canExportRegistry" | "canDispatch" | "dispatchCount" | "reviewCount" | "activeCount" | "completedCount" | "assignedCount">>;

export const TaskAccessContext = createContext<{
  rights?: TaskAccess;
  failed: boolean;
  retry: () => void;
} | null>(null);

export const useTaskAccess = () => useContext(TaskAccessContext);
