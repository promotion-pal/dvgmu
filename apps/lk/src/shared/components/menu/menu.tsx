import { MoreVerticalIcon } from "lucide-react";
import type { FC, ReactNode } from "react";
import { DropdownMenu } from "radix-ui";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";
import { appText } from "@/widgets/test/testing-i18n";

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
}

const CommonPopover: FC<CommonPopoverProps> = ({ items, triggerLabel = "Действия" }) => {
  if (items.length === 0) return null;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          aria-label={triggerLabel}
          variant="ghost"
          size="icon-sm"
          className="size-7 shrink-0"
          onClick={(event) => event.stopPropagation()}
          type="button"
        >
          <MoreVerticalIcon aria-hidden="true" className="size-4" />
        </Button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" className="z-50 min-w-32 rounded-md border border-slate-200 bg-white p-1 shadow-md">
          {items.map((item, index) => (
            <DropdownMenu.Item
              key={`${item.label}-${index}`}
              aria-disabled={item.disabled || undefined}
              className={cn("flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none focus:bg-slate-100 disabled:pointer-events-none disabled:opacity-50", item.style)}
              disabled={item.disabled}
              onClick={(event) => event.stopPropagation()}
              onSelect={item.onClick}
            >
              {item.icon && (
                <span className="grid size-4 shrink-0 place-items-center text-current [&_svg]:size-4 [&_svg]:shrink-0">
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
