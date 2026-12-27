type HomeLinkList = "favorites" | "recent";

export const HOME_LINKS_CHANGE_EVENT = "fesmu:home-links-change";
export const SIDEBAR_PANEL_EVENT = "fesmu:sidebar-panel-request";
export type SidebarPanelRequest = "search" | "directory" | "favorites" | "account";

export function requestSidebarPanel(panel: SidebarPanelRequest) {
  window.dispatchEvent(new CustomEvent<SidebarPanelRequest>(SIDEBAR_PANEL_EVENT, { detail: panel }));
}

const limits: Record<HomeLinkList, number> = { favorites: 8, recent: 5 };

function storageKey(userId: string, list: HomeLinkList) {
  return `fesmu:home:${userId}:${list}`;
}

export function readHomeLinks(userId: string, list: HomeLinkList): string[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(storageKey(userId, list)) ?? "null");
    if (!Array.isArray(saved) || !saved.every((item) => typeof item === "string")) return [];
    return [...new Set(saved)].slice(0, limits[list]);
  } catch {
    return [];
  }
}

export function saveHomeLinks(userId: string, list: HomeLinkList, urls: string[]): string[] {
  const normalized = [...new Set(urls)].slice(0, limits[list]);
  try {
    window.localStorage.setItem(storageKey(userId, list), JSON.stringify(normalized));
  } catch {
    // Keep the current selection usable for this page when storage is unavailable.
  }
  window.dispatchEvent(new Event(HOME_LINKS_CHANGE_EVENT));
  return normalized;
}

export function rememberHomeSection(userId: string, url: string) {
  if (url === "/") return;
  saveHomeLinks(userId, "recent", [url, ...readHomeLinks(userId, "recent")]);
}
