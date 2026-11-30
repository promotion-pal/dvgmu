import { PermissionSection, permsFor } from "@/shared/config/permissions";
import { PermissionGate } from "@/widgets/user-gate";
import { SchedulaTerms } from "@/widgets/schedula/schedula-terms.ui";

export default function SchedulaTermsPage() {
    return <div className="mx-auto w-full min-w-0 max-w-5xl px-4 py-4 sm:px-6">
        <PermissionGate permissions={permsFor(PermissionSection.SCHEDULE_CATALOG)}><SchedulaTerms /></PermissionGate>
    </div>;
}
