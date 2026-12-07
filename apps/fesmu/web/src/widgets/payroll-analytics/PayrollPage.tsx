import { useEffectEvent, useLayoutEffect, type ReactNode } from "react";
import { useHeader } from "@/widgets/layout/header";
import c from "./analytics.module.css";

export function PayrollPage({ title, profile, children }: {
  title: string;
  profile?: string;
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
      <p className={c.profile}>
        {profile && <>{profile} <span aria-hidden>· </span></>}
        <span className={c.note}>Локальный стенд</span>
      </p>
      {children}
    </section>
  );
}
