import { useLayoutEffect, useSyncExternalStore } from "react";
import { Sun, Moon } from "lucide-react";
import { Button } from "@/shared/ui/button";

function observeTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

const isDark = () => document.documentElement.classList.contains("dark");

export function ThemeButton() {
  const dark = useSyncExternalStore(observeTheme, isDark);
  // Capture the portal theme after the outgoing section has restored it.
  useLayoutEffect(() => {
    const original = isDark();
    return () => {
      document.documentElement.classList.toggle("dark", original);
    };
  }, []);
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={dark ? "Светлая тема" : "Тёмная тема"}
      onClick={() => document.documentElement.classList.toggle("dark")}
    >
      {dark ? <Sun /> : <Moon />}
    </Button>
  );
}
