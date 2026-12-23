import { MoreVerticalIcon } from "lucide-react";
import type { FC, ReactNode } from "react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/shared/ui/dropdown-menu";
import { Button } from "@/shared/ui/button";

export interface CommonPopoverItem {
  label: string;
  icon?: ReactNode;
  style?: string;
  disabled?: boolean;
  onClick: () => void;
}

export interface CommonPopoverProps {
  items: CommonPopoverItem[];
}

const CommonPopover: FC<CommonPopoverProps> = ({ items }) => {
  if (items.length === 0) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label="Действия"
          variant="ghost"
          size="icon-sm"
          className="size-7 shrink-0"
          onClick={(event) => event.stopPropagation()}
          type="button"
        >
          <MoreVerticalIcon aria-hidden="true" className="size-4" />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end">
        {items.map((item, index) => (
          <DropdownMenuItem
            key={`${item.label}-${index}`}
            className={item.style}
            disabled={item.disabled}
            onClick={(event) => event.stopPropagation()}
            onSelect={item.onClick}
          >
            {item.icon}
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export { CommonPopover };
