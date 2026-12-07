import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

export function Section({
  children,
  className,
  muted,
}: {
  children: ReactNode;
  className?: string;
  muted?: boolean;
}) {
  return (
    <section className={cn("py-14 md:py-20", muted && "border-y border-border/70 bg-muted/65", className)}>
      <div className="container mx-auto px-4">{children}</div>
    </section>
  );
}

export function SectionTitle({
  children,
  center,
}: {
  children: ReactNode;
  center?: boolean;
}) {
  return (
    <h2 className={cn("text-2xl font-semibold tracking-tight md:text-3xl", center && "text-center")}>
      {children}
    </h2>
  );
}

export function Card({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-border/80 bg-card/90 p-6 shadow-sm shadow-foreground/5",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function LinkCard({
  href,
  title,
  description,
  external,
}: {
  href: string;
  title: string;
  description?: string;
  external?: boolean;
}) {
  const inner = (
    <>
      <span className="text-lg font-semibold tracking-tight">{title}</span>
      {description && (
        <span className="mt-2 text-sm text-muted-foreground">{description}</span>
      )}
      <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-primary">
        Подробнее
        <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
      </span>
    </>
  );

  const className =
    "group flex flex-col rounded-2xl border border-border/80 bg-card/90 p-6 shadow-sm shadow-foreground/5 transition-all duration-200 hover:-translate-y-1 hover:border-primary/35 hover:bg-card hover:shadow-xl hover:shadow-primary/8";

  if (external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
        {inner}
      </a>
    );
  }

  return (
    <Link href={href} className={className}>
      {inner}
    </Link>
  );
}

export function Prose({ paragraphs }: { paragraphs: string[] }) {
  return (
    <div className="space-y-4 text-muted-foreground">
      {paragraphs.map((p, i) =>
        p.startsWith("## ") ? (
          <h3 key={i} className="pt-2 text-lg font-semibold text-foreground">
            {p.replace("## ", "")}
          </h3>
        ) : (
          <p key={i}>{p}</p>
        ),
      )}
    </div>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl border border-primary/25 bg-primary/5 p-5 text-sm text-muted-foreground">
      {children}
    </div>
  );
}
