import { CheckIcon } from "lucide-react";
import { Checkbox } from "@/shared/ui/checkbox";
import { Badge } from "@/shared/ui/badge";

export function WorkloadRemainingFilter({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
    return <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={checked} onCheckedChange={value => onChange(value === true)} />
        Только непроставленная
    </label>;
}

export function WorkloadCompleteBadge({ semester = false }: { semester?: boolean }) {
    return <Badge className="h-auto whitespace-normal bg-emerald-100 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-200">
        <CheckIcon aria-hidden="true" />
        {semester ? "Вся нагрузка из реестра распределена" : "Полностью распределена"}
    </Badge>;
}
