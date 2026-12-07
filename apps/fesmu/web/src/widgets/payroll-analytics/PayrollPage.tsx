import { useEffectEvent, useLayoutEffect, type ReactNode } from "react";
import { ThemeButton } from "@/features/salaria/ThemeButton";
import { useHeader } from "@/widgets/layout/header";
import c from "./analytics.module.css";

export function PayrollPage({ title, profile, action, children }: {
  title: string;
  profile?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { setHeader } = useHeader();
  const updateHeader = useEffectEvent((text: string) => setHeader(text));
  useLayoutEffect(() => {
    updateHeader(title);
    return () => updateHeader("ДВГМУ");
  }, [title]);
  return (
    <section className={c.root} aria-label={title}>
      <div className={c.toolbar}>
        <p className={c.profile}>
          {profile && <>{profile} <span aria-hidden>· </span></>}
          <span className={c.note}>Локальный стенд</span>
        </p>
        <div className={c.actions}>{action}<ThemeButton /></div>
      </div>
      {children}
    </section>
  );
}
