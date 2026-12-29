import type { ReactNode } from "react";
import "./facilities.css";

interface FacilitiesWrapperProps {
    title: string;
    description?: ReactNode;
    actions?: ReactNode;
    filters?: ReactNode;
    children: ReactNode;
}

export function FacilitiesWrapper({ title, description, actions, filters, children }: FacilitiesWrapperProps) {
    return (
        <section className="facilities-page portal-page @container/page relative w-full min-w-0 px-(--gutter) py-4">
            <div className="flex flex-col gap-4">
                <header className="flex w-full flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-2">
                        <h1 className="text-[clamp(1.5rem,1rem+1.5vw,2rem)] leading-tight font-semibold tracking-tight">{title}</h1>
                        {description && <p className="text-sm text-muted-foreground">{description}</p>}
                    </div>
                    {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>}
                </header>
                {filters}
            </div>
            <div className="mt-7 grid min-w-0 grid-cols-1 gap-4">{children}</div>
        </section>
    );
}
