import type { FC, ReactNode } from "react";
import { UserIcon, MailIcon, PhoneIcon } from "lucide-react";
import { Card } from "@/shared/ui/card";
import { Checkbox } from "@/shared/ui/checkbox";
import { CommonPopover } from "@/shared/components/menu";
import type { CommonPopoverProps } from "@/shared/components/menu";
import { cn } from "@/shared/lib/utils";

const PersonGrid = ({ children }: { children: ReactNode }) => (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18.5rem),1fr))] gap-4">
        {children}
    </div>
);

interface PersonSummaryProps {
    fullName: string;
    email?: string;
    phone?: string;
    position?: string;
    badges?: ReactNode;
    extra?: ReactNode;
    menuItems?: CommonPopoverProps["items"];
    selected?: boolean;
    onToggleSelect?: () => void;
}

const PersonSummary: FC<PersonSummaryProps> = ({
    fullName,
    email,
    phone,
    position,
    badges,
    extra,
    menuItems,
    selected,
    onToggleSelect,
}) => (
    <Card
        role="group"
        aria-label={fullName}
        className={cn(
            "@container/person gap-2 p-4 wrap-anywhere transition-colors",
            selected ? "bg-muted ring-2 ring-brand" : (onToggleSelect || menuItems?.length) && "portal-action-card",
        )}
    >
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3">
            {onToggleSelect ? (
                <label className="-m-2.5 flex size-11 cursor-pointer items-center justify-center">
                    <Checkbox
                        className="size-5"
                        aria-label={`Выбрать: ${fullName}`}
                        checked={selected ?? false}
                        onCheckedChange={onToggleSelect}
                        onClick={(event) => event.stopPropagation()}
                    />
                </label>
            ) : (
                <UserIcon aria-hidden="true" className="size-6 p-0.5 text-brand" />
            )}
            <p className="text-base font-semibold tracking-tight @max-[12rem]/person:col-span-full @max-[12rem]/person:row-start-2">
                {fullName}
            </p>
            {!!menuItems?.length && (
                <div className="col-start-3 row-start-1 -m-2.5">
                    <CommonPopover items={menuItems} label={`Действия: ${fullName}`} />
                </div>
            )}
        </div>

        {position && <p className="text-sm text-muted-foreground"><span className="sr-only">Должность — </span>{position}</p>}
        {badges && <div className="flex flex-wrap gap-2">{badges}</div>}

        {(email || phone || extra) && (
            <div className="mt-auto flex min-w-0 flex-col gap-1 pt-1 text-sm text-muted-foreground">
                {email && (
                    <span className="flex min-w-0 items-start gap-2">
                        <MailIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                        <span><span className="sr-only">Email — </span>{email}</span>
                    </span>
                )}
                {phone && (
                    <span className="flex min-w-0 items-start gap-2">
                        <PhoneIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                        <span><span className="sr-only">Телефон — </span>{phone}</span>
                    </span>
                )}
                {extra && <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 *:min-w-0">{extra}</div>}
            </div>
        )}
    </Card>
);

export { PersonGrid, PersonSummary };
export type { PersonSummaryProps };
