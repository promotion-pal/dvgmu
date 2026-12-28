import type { ComponentProps, ReactNode } from "react";
import { cn } from "cn";
import { localizeReactNode } from "@/shared/lib/localize-react-node";
import { appText } from "@/widgets/test/testing-i18n";
import "./wrapper.css";

type CommonWrapperProps = ComponentProps<"main"> & {
  contentClassName?: string;
  title?: ReactNode;
  titleVariant?: "default" | "banner";
  description?: ReactNode;
  eyebrow?: ReactNode;
  icon?: ReactNode;
  iconClassName?: string;
  actions?: ReactNode;
  filters?: ReactNode;
  filtersClassName?: string;
};

export type CommonWrapperHeaderProps = {
  title: ReactNode;
  variant?: "default" | "banner";
  description?: ReactNode;
  eyebrow?: ReactNode;
  icon?: ReactNode;
  iconClassName?: string;
  actions?: ReactNode;
  className?: string;
};

export function CommonWrapperPage({
  children,
  className,
  contentClassName,
  title,
  titleVariant = "default",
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
    <main className={cn("min-h-screen w-full min-w-0 bg-slate-100 px-3 py-5 text-slate-800 sm:px-6 sm:py-8 lg:px-8", className)} {...props}>
      <div className={cn("mx-auto w-full min-w-0 max-w-7xl space-y-5 sm:space-y-6", contentClassName)}>
        {title != null && <CommonWrapperHeader className="mb-3" variant={titleVariant} title={localizeReactNode(title)} description={localizeReactNode(description)} eyebrow={localizeReactNode(eyebrow)} icon={icon} iconClassName={iconClassName} actions={localizeReactNode(actions)} />}
        {filters != null && <section aria-label={appText("Фильтры")} className={cn("rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4", filtersClassName)}>{localizeReactNode(filters)}</section>}
        {localizeReactNode(children)}
      </div>
    </main>
  );
}

export const CommonWrapper = CommonWrapperPage;

export function CommonWrapperHeader({ title, description, eyebrow, icon, iconClassName, actions, className, variant = "default" }: CommonWrapperHeaderProps) {
  const banner = variant === "banner";
  return (
    <header className={cn(banner ? "common-wrapper-banner" : "flex min-w-0 flex-col justify-between gap-3 sm:flex-row sm:items-center", className)}>
      <div className={cn("flex min-w-0 items-center gap-3", banner && "common-wrapper-banner-copy")}>
        {icon && <span className={cn(banner ? "common-wrapper-banner-icon" : "grid size-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700 sm:size-11", iconClassName)}>{icon}</span>}
        <div className="min-w-0">
          {eyebrow && <p className={cn("mb-1 text-sm font-medium text-blue-700", banner && "common-wrapper-banner-eyebrow")}>{localizeReactNode(eyebrow)}</p>}
          <h1 className={cn("m-0 text-2xl font-semibold tracking-tight text-slate-900 sm:text-2xl lg:text-2xl", banner && "common-wrapper-banner-title")}>{localizeReactNode(title)}</h1>
          {description && <p className={cn("mb-0 mt-1 text-sm leading-6 text-slate-500", banner && "common-wrapper-banner-description")}>{localizeReactNode(description)}</p>}
        </div>
      </div>
      {actions && <div className={cn("flex shrink-0 flex-wrap items-center gap-2 self-start sm:self-auto", banner && "common-wrapper-banner-actions")}>{actions}</div>}
    </header>
  );
}


export { CommonAccess, CommonAccessPanel, CommonPanel, useCommonAccess, type CommonAccessProps, type CommonAccessValue, type CommonAccessPanelProps, type CommonPanelProps, type CommonPanelModalAction } from "./panel";
