import type { ComponentProps, ReactNode } from "react";
import { cn } from "cn";

type CommonWrapperProps = ComponentProps<"main"> & {
  contentClassName?: string;
};

type CommonWrapperTitleProps = {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  icon?: ReactNode;
  iconClassName?: string;
  actions?: ReactNode;
  className?: string;
};

export function CommonWrapper({ children, className, contentClassName, ...props }: CommonWrapperProps) {
  return (
    <main className={cn("min-h-screen w-full bg-slate-100 px-3 py-5 text-slate-800 sm:px-6 sm:py-10", className)} {...props}>
      <div className={cn("mx-auto w-full max-w-7xl space-y-5", contentClassName)}>{children}</div>
    </main>
  );
}

export function CommonWrapperTitle({ title, description, eyebrow, icon, iconClassName, actions, className }: CommonWrapperTitleProps) {
  return (
    <header className={cn("flex flex-col justify-between gap-4 sm:flex-row sm:items-center", className)}>
      <div className="flex min-w-0 items-center gap-3">
        {icon && <span className={cn("grid size-11 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700", iconClassName)}>{icon}</span>}
        <div className="min-w-0">
          {eyebrow && <p className="mb-1 text-sm font-medium text-blue-700">{eyebrow}</p>}
          <h1 className="m-0 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">{title}</h1>
          {description && <p className="mb-0 mt-1 text-sm leading-6 text-slate-500">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2 self-start sm:self-auto">{actions}</div>}
    </header>
  );
}
