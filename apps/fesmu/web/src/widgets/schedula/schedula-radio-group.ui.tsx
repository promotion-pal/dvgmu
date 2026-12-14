import type { ComponentProps } from "react";
import { Circle } from "lucide-react";
import { RadioGroup as Primitive } from "radix-ui";
import { cn } from "@/shared/lib/utils";

export function RadioGroup({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
    return <Primitive.Root className={cn("grid gap-2 text-sm", className)} {...props} />;
}

export function RadioGroupItem({ className, ...props }: ComponentProps<typeof Primitive.Item>) {
    return <Primitive.Item data-slot="radio-group-item" className={cn(
        "size-4 shrink-0 rounded-full border border-input text-primary shadow-xs outline-none transition-shadow dark:bg-input/30",
        "data-[state=checked]:border-primary focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
        className,
    )} {...props}>
        <Primitive.Indicator className="flex items-center justify-center">
            <Circle className="size-2.5 fill-current" />
        </Primitive.Indicator>
    </Primitive.Item>;
}
