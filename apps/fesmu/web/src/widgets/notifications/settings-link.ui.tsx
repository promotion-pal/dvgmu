import { SettingsIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { ROUTE } from "@/shared/config/path";

export function SettingsLink({ close, params }: { close?: () => void; params?: URLSearchParams }) {
  const search = new URLSearchParams(params);
  search.set("settings", "1");
  return (
    <Link to={ROUTE.NOTIFICATIONS + "?" + search} onClick={close}
      aria-label="Настройки уведомлений" title="Настройки уведомлений"
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-brand hover:bg-muted">
      <SettingsIcon className="size-5" />
    </Link>
  );
}
