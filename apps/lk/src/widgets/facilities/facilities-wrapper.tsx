import type { ReactNode } from "react";
import { CommonWrapperHeader, type CommonWrapperHeaderProps } from "@/shared/components/wrapper";
import "./facilities.css";

interface FacilitiesWrapperProps extends Pick<CommonWrapperHeaderProps, "title" | "description" | "icon" | "actions"> {
    filters?: ReactNode;
    children: ReactNode;
}

export function FacilitiesWrapper({ filters, children, ...header }: FacilitiesWrapperProps) {
    return (
        <section className="facilities-page portal-page @container/page relative w-full min-w-0 px-(--gutter) py-4">
            <div className="flex flex-col gap-4">
                <CommonWrapperHeader
                    {...header}
                    variant="banner"
                    className="flex-wrap [&>.common-wrapper-banner-actions]:min-w-0 [&>.common-wrapper-banner-actions]:max-w-full [&>.common-wrapper-banner-actions]:shrink"
                />
                {filters}
            </div>
            <div className="mt-7 grid min-w-0 grid-cols-1 gap-4">{children}</div>
        </section>
    );
}
