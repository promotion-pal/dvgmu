import { ChevronDown, MoreVerticalIcon } from "lucide-react";
import type { FC, ReactNode } from "react";
import { DropdownMenu } from "radix-ui";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";
import { appText } from "@/widgets/test/testing-i18n";
import "./menu.css";

export interface CommonPopoverItem {
  label: string;
  icon?: ReactNode;
  style?: string;
  disabled?: boolean;
  onClick: () => void;
}

export interface CommonPopoverProps {
  items: CommonPopoverItem[];
  triggerLabel?: string;
  comfortable?: boolean;
  showTriggerLabel?: boolean;
  triggerClassName?: string;
  triggerVariant?: "default" | "outline" | "secondary" | "ghost" | "destructive" | "link";
}

const CommonPopover: FC<CommonPopoverProps> = ({ items, triggerLabel = "Действия", comfortable = false, showTriggerLabel = false, triggerClassName, triggerVariant }) => {
  if (items.length === 0) return null;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          aria-label={triggerLabel}
          title={appText(triggerLabel)}
          variant={triggerVariant ?? (showTriggerLabel ? "outline" : "ghost")}
          size={showTriggerLabel ? "default" : "icon-sm"}
          className={cn("common-popover-trigger", showTriggerLabel ? "common-popover-trigger-labeled shrink-0" : comfortable ? "size-11 shrink-0" : "size-10 shrink-0", triggerClassName)}
          onClick={(event) => event.stopPropagation()}
          type="button"
        >
          {showTriggerLabel ? <>{triggerLabel}<ChevronDown aria-hidden="true" className="size-4" /></> : <MoreVerticalIcon aria-hidden="true" className="size-4" />}
        </Button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" collisionPadding={8} className={cn("common-popover-content z-50 min-w-52 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-md", comfortable && "testing-menu")}>
          {items.map((item, index) => (
            <DropdownMenu.Item
              key={`${item.label}-${index}`}
              aria-disabled={item.disabled || undefined}
              className={cn("common-popover-item flex cursor-pointer select-none items-center gap-2 rounded-xl px-2.5 py-2 text-sm outline-none focus:bg-slate-100 disabled:pointer-events-none disabled:opacity-50", item.style)}
              disabled={item.disabled}
              onClick={(event) => event.stopPropagation()}
              onSelect={item.onClick}
            >
              {item.icon && (
                <span className="common-popover-icon grid size-8 shrink-0 place-items-center text-current [&_svg]:size-4 [&_svg]:shrink-0">
                  {item.icon}
                </span>
              )}
              {appText(item.label)}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
};

export { CommonPopover };
