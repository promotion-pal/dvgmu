import { PermissionSection, permsForAny } from "@/shared/config/permissions";
import { PermissionGate } from "@/widgets/user-gate";
import { RoomDirectory } from "@/widgets/facilities";

export default function FacilitiesPage() {
    return <PermissionGate permissions={permsForAny([PermissionSection.INFRASTRUCTURE, PermissionSection.SCHEDULE_CATALOG, PermissionSection.SCHEDULE_DRAFTS])}>
        <RoomDirectory />
    </PermissionGate>;
}
