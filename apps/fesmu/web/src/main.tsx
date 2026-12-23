import { ThemeProvider } from "next-themes";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./index.css";
import "./shared/ui/select.css";
import App from "./App.tsx";
import { Toaster } from "./shared/ui/sonner";

// Escape belongs to the open native picker. Radix also listens on document
// and would otherwise dismiss the parent dialog before the browser closes it.
function keepPickerEscapeLocal(event: KeyboardEvent) {
  if (event.key !== "Escape" || !(event.target instanceof Element)) return;
  if (event.target.closest("select")?.matches(":open")) event.stopPropagation();
}
if (CSS.supports("selector(select:open)")) {
  window.addEventListener("keydown", keepPickerEscapeLocal, true);
  import.meta.hot?.dispose(() => window.removeEventListener("keydown", keepPickerEscapeLocal, true));
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" storageKey="fesmu-theme">
      <BrowserRouter>
        <App />
        {/* Every toast() in the app renders here; without it they were silent. */}
        <Toaster richColors position="top-right" />
      </BrowserRouter>
    </ThemeProvider>
  </StrictMode>,
);
