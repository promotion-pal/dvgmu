import { CheckIcon } from "lucide-react";
import { Checkbox } from "@/widgets/schedula/shared/ui/checkbox";
import { Badge } from "@/widgets/schedula/shared/ui/badge";

type FilterProps = { checked: boolean; onChange: (value: boolean) => void };

export function WorkloadFilter({ checked, onChange, children }: FilterProps & { children: string }) {
    return <label className="flex min-h-11 min-w-0 items-center gap-2 bg-muted px-3 py-2 text-sm font-medium has-aria-checked:text-brand">
        <Checkbox checked={checked} onCheckedChange={value => onChange(value === true)} />
        {children}
    </label>;
}

export function WorkloadRemainingFilter(props: FilterProps) {
    return <WorkloadFilter {...props}>Только непроставленная</WorkloadFilter>;
}

export function WorkloadCompleteBadge({ semester = false }: { semester?: boolean }) {
    return <Badge variant="secondary" className="gap-1.5 rounded-full bg-muted text-success">
        <CheckIcon aria-hidden="true" />
        {semester ? "Вся нагрузка из реестра распределена" : "Полностью распределена"}
    </Badge>;
}
