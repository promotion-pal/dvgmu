import { Navigate, useLocation } from "react-router-dom";
import { useCan } from "@/features/access";
import { Schedula } from "@/widgets/schedula";
import { PermissionGate } from "@/widgets/user-gate";
import { useUserProvider } from "@/features/provider/user.provider";
import { ACCESS } from "@/shared/config/access";
import { ROUTE } from "@/shared/config/path";
import { PermissionSection, SCHEDULA_PERMISSIONS } from "@/shared/config/permissions";

export default function SchedulaPage() {
    const personal = useUserProvider((s) => s.hasRole(...ACCESS.STUDENT, ...ACCESS.TEACHER));
    const canEditDrafts = useCan(PermissionSection.SCHEDULE_DRAFTS);
    const { search } = useLocation();
    if (canEditDrafts && new URLSearchParams(search).has("workload")) {
        return <Navigate replace to={{ pathname: ROUTE.SCHEDULA_WORKLOAD, search }} />;
    }
    return (
        <div className="w-full min-w-0 px-4 py-4 sm:px-6">
            {personal ? <Schedula /> : (
                <PermissionGate permissions={SCHEDULA_PERMISSIONS}>
                    <Schedula />
                </PermissionGate>
            )}
        </div>
    );
}
