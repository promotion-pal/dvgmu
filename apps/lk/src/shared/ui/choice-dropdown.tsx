import type { ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { appText } from "@/widgets/test/testing-i18n";
import "./choice-dropdown.css";

export type ChoiceOption<T extends string> = { value: T; label: string; icon?: ReactNode };

export function ChoiceDropdown<T extends string>({ label, value, options, icon, onChange, compact = false }: {
  label: string;
  value: T;
  options: readonly ChoiceOption<T>[];
  icon: ReactNode;
  onChange: (value: T) => void;
  compact?: boolean;
}) {
  const selected = options.find((option) => option.value === value);
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild>
      <button type="button" aria-label={`${appText(label)}: ${appText(selected?.label ?? value)}`} className={`choice-dropdown-trigger inline-flex items-center border border-slate-200 bg-white font-medium text-slate-700 shadow-sm outline-none transition-colors hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 data-[state=open]:bg-slate-100 ${compact ? "h-[2.125rem] gap-1.5 rounded-xl px-2.5 text-[0.8125rem]" : "h-9 gap-2 rounded-lg px-2.5 text-sm"}`}>
        <span aria-hidden="true" className="shrink-0 text-slate-500">{icon}</span>
        {!compact && <span className="hidden sm:inline">{appText(selected?.label ?? value)}</span>}
        <ChevronDown aria-hidden="true" className="size-3.5 text-slate-400" />
      </button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content align="end" sideOffset={8} collisionPadding={12} className="z-50 min-w-48 rounded-xl border border-slate-200 bg-white p-1.5 text-slate-800 shadow-lg outline-none">
        <DropdownMenu.Label className="px-2.5 py-1.5 text-xs font-medium text-slate-500">{appText(label)}</DropdownMenu.Label>
        <DropdownMenu.Separator className="my-1 h-px bg-slate-100" />
        <DropdownMenu.RadioGroup value={value} onValueChange={(next) => onChange(next as T)}>
          {options.map((option) => <DropdownMenu.RadioItem key={option.value} value={option.value} className="relative flex cursor-default select-none items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-slate-100 data-[state=checked]:font-medium">
            {option.icon && <span aria-hidden="true" className="text-slate-500">{option.icon}</span>}
            <span className="flex-1">{appText(option.label)}</span>
            <DropdownMenu.ItemIndicator><Check aria-hidden="true" className="size-4 text-blue-600" /></DropdownMenu.ItemIndicator>
          </DropdownMenu.RadioItem>)}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
