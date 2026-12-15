import { useState } from "react";

export type CommonWrapperViewModeType = "cards" | "table";
export const useCommonWrapperViewMode = (initial: CommonWrapperViewModeType = "cards") => {
  const [viewMode, setViewMode] = useState<CommonWrapperViewModeType>(initial);

  return {
    viewMode,
    setViewMode
  }
}
