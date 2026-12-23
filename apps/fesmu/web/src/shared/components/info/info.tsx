import { cn } from "@/shared/lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/shared/ui/popover";

import { ArrowUpRight, CircleQuestionMarkIcon } from "lucide-react";
import type { FC, ReactNode } from "react";

interface CommonInfoProps {
  title: string;
  link?: {
    href: string;
    label: string;
  };
  style?: string;
  action?: ReactNode;
  description: string;
}
export const CommonInfo: FC<CommonInfoProps> = ({
  link,
  style,
  title,
  description,
}) => {
  return (
    <Popover>
      <PopoverTrigger aria-label={title} className={cn("portal-action-row inline-flex size-11 shrink-0 items-center justify-center rounded-full text-brand", style)}>
        <CircleQuestionMarkIcon className="size-5" />
      </PopoverTrigger>

      <PopoverContent>
        <PopoverHeader>
          <PopoverTitle>{title}</PopoverTitle>
          <PopoverDescription>{description}</PopoverDescription>

          {link && (
            <a
              href={link.href}
              target="_blank"
              className="portal-action-row mt-3 flex min-h-11 items-center justify-between gap-2 rounded-xl px-2 font-medium text-brand transition-colors"
            >
              {link.label}
              <ArrowUpRight />
            </a>
          )}
        </PopoverHeader>
      </PopoverContent>
    </Popover>
  );
};
