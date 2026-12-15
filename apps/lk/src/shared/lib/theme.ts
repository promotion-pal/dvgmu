import { useSyncExternalStore } from "react";

export type ThemePreference = "light" | "dark" | "system";
const storageKey = "fesmu-theme";
const listeners = new Set<() => void>();
const media = window.matchMedia("(prefers-color-scheme: dark)");

function readPreference(): ThemePreference {
  try {
    const value = window.localStorage.getItem(storageKey);
    if (value === "light" || value === "dark" || value === "system") return value;
  } catch { /* Storage may be unavailable. */ }
  return "system";
}

let preference = readPreference();
function applyTheme() {
  const dark = preference === "dark" || (preference === "system" && media.matches);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

export function initializeTheme() {
  applyTheme();
  media.addEventListener("change", applyTheme);
  window.addEventListener("storage", (event) => {
    if (event.key !== storageKey && event.key !== null) return;
    preference = readPreference();
    applyTheme();
    listeners.forEach((listener) => listener());
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setThemePreference(next: ThemePreference) {
  preference = next;
  try { window.localStorage.setItem(storageKey, next); } catch { /* Keep the current preference in memory. */ }
  applyTheme();
  listeners.forEach((listener) => listener());
}

export function useThemePreference() {
  return useSyncExternalStore(subscribe, () => preference);
}
