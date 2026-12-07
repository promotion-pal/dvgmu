import { FACILITIES_PERMISSIONS } from "@/shared/config/permissions";
import { PermissionGate } from "@/widgets/user-gate";
import { RoomDirectory } from "@/widgets/facilities";

export default function FacilitiesPage() {
    return <PermissionGate permissions={FACILITIES_PERMISSIONS}>
        <RoomDirectory />
    </PermissionGate>;
}
