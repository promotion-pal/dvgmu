import type { ReactNode } from "react";
import c from "./analytics.module.css";

export function PayrollPage({ title, profile, children }: {
  title: string;
  profile?: string;
  children: ReactNode;
}) {
  return (
    <section className={c.root} aria-label={title}>
      <h1 className="h1">{title}</h1>
      {profile && <p className={c.profile}>{profile}</p>}
      {children}
    </section>
  );
}
