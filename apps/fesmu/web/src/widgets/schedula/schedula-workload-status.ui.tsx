import { CheckIcon } from "lucide-react";
import { Badge } from "@/shared/ui/badge";

export function WorkloadCompleteBadge({ semester = false }: { semester?: boolean }) {
    return <Badge className="h-auto whitespace-normal bg-emerald-100 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-200">
        <CheckIcon aria-hidden="true" />
        {semester ? "Вся нагрузка из реестра распределена" : "Полностью распределена"}
    </Badge>;
}
