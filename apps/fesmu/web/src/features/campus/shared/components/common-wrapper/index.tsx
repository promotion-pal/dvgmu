import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

type CommonWrapperProps = ComponentProps<"section"> & {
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
    <section
      className={cn(
        "portal-page mx-auto w-full min-w-0 max-w-[calc(76.25rem+2*var(--gutter))] px-(--gutter) py-4 text-foreground",
        className,
      )}
      {...props}
    >
      <div
        className={cn("w-full min-w-0 space-y-5", contentClassName)}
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
              "portal-filters rounded-2xl bg-muted p-4",
              filtersClassName,
            )}
          >
            {filters}
          </section>
        )}
        {children}
      </div>
    </section>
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
        "flex min-w-0 flex-wrap items-center justify-between gap-3",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        {icon && (
          <span
            className={cn(
              "grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-brand sm:size-11",
              iconClassName,
            )}
          >
            {icon}
          </span>
        )}
        <div className="min-w-0">
          {eyebrow && <p className="mb-1 text-sm font-medium text-brand">{eyebrow}</p>}
          <h1 className="h1 text-foreground">
            {title}
          </h1>
          {description && (
            <p className="mb-0 mt-1 text-sm leading-6 text-muted-foreground">{description}</p>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
    </header>
  );
}
