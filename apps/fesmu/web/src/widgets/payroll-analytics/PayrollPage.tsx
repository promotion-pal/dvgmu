import type { ReactNode } from "react";
import c from "./analytics.module.css";

export function PayrollPage({ title, children }: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className={c.root} aria-label={title}>
      <h1 className="h1">{title}</h1>
      {children}
    </section>
  );
}
