import { createContext, useContext } from "react";

interface HeaderContextType {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  setHeader: (
    title: string,
    description?: string,
    actions?: React.ReactNode,
  ) => void;
}

export const HeaderContext = createContext<HeaderContextType | undefined>(undefined);

export const useHeader = () => {
  const context = useContext(HeaderContext);
  if (!context)
    throw new Error("useHeader должен использоваться внутри HeaderProvider");
  return context;
};
