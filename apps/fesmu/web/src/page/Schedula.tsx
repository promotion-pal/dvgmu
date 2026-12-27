import { Navigate, useLocation } from "react-router-dom";
import { useCan } from "@/features/access";
import { Schedula, useScheduleNotificationKey } from "@/widgets/schedula";
import { ROUTE } from "@/shared/config/path";
import { PermissionSection } from "@/shared/config/permissions";

export default function SchedulaPage() {
    const canEditDrafts = useCan(PermissionSection.SCHEDULE_DRAFTS);
    const { search } = useLocation();
    const notificationKey = useScheduleNotificationKey();
    if (canEditDrafts && new URLSearchParams(search).has("workload")) {
        return <Navigate replace to={{ pathname: ROUTE.SCHEDULA_WORKLOAD, search }} />;
    }
    return (
        <div className="portal-page w-full min-w-0 px-(--gutter) py-4">
            <Schedula key={notificationKey} />
        </div>
    );
}
