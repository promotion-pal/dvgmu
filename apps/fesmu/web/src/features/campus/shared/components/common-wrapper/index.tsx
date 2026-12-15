import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

type CommonWrapperProps = ComponentProps<"main"> & {
  contentClassName?: string;
  title?: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  icon?: ReactNode;
  iconClassName?: string;
  actions?: ReactNode;
  filters?: ReactNode;
  filtersClassName?: string;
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

export function CommonWrapper({
  children,
  className,
  contentClassName,
  title,
  description,
  eyebrow,
  icon,
  iconClassName,
  actions,
  filters,
  filtersClassName,
  ...props
}: CommonWrapperProps) {
  return (
    <main
      className={cn(
        "min-h-screen w-full min-w-0 bg-slate-100 px-3 py-5 text-slate-800 sm:px-6 sm:py-8 lg:px-8",
        className,
      )}
      {...props}
    >
      <div
        className={cn("mx-auto w-full min-w-0 max-w-7xl space-y-5 sm:space-y-6", contentClassName)}
      >
        {title != null && (
          <CommonWrapperTitle
            title={title}
            description={description}
            eyebrow={eyebrow}
            icon={icon}
            iconClassName={iconClassName}
            actions={actions}
          />
        )}
        {filters != null && (
          <section
            aria-label="Фильтры"
            className={cn(
              "rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4",
              filtersClassName,
            )}
          >
            {filters}
          </section>
        )}
        {children}
      </div>
    </main>
  );
}

export function CommonWrapperTitle({
  title,
  description,
  eyebrow,
  icon,
  iconClassName,
  actions,
  className,
}: CommonWrapperTitleProps) {
  return (
    <header
      className={cn(
        "flex min-w-0 flex-col justify-between gap-3 sm:flex-row sm:items-center",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        {icon && (
          <span
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700 sm:size-11",
              iconClassName,
            )}
          >
            {icon}
          </span>
        )}
        <div className="min-w-0">
          {eyebrow && <p className="mb-1 text-sm font-medium text-blue-700">{eyebrow}</p>}
          <h1 className="m-0 text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl lg:text-3xl">
            {title}
          </h1>
          {description && (
            <p className="mb-0 mt-1 text-sm leading-6 text-slate-500">{description}</p>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 self-start sm:self-auto">
          {actions}
        </div>
      )}
    </header>
  );
}
