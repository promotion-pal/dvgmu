import { createContext, type Dispatch, type SetStateAction } from "react";

export const quickTaskParam = "quick";

export type QuickTaskDraft = {
  description: string;
  setDescription: Dispatch<SetStateAction<string>>;
};

export const QuickTaskDraftContext = createContext<QuickTaskDraft | undefined>(undefined);
