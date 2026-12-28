import type { ReactNode } from "react";
import { UserPermission, UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { useUserProvider } from "@/widgets/session";

export type FacilityCapability = "rooms-read" | "rooms-manage" | "inventory-read" | "inventory-manage";

export function usePortalPermission(permission: UserPermission) {
  const user = useUserProvider((state) => state.user);
  return user?.roles.includes(UserRole.ADMIN) === true || (user?.permission?.permissions.includes(permission) ?? false);
}

export function useFacilityCapability(capability: FacilityCapability) {
  const user = useUserProvider((state) => state.user);
  if (user?.roles.includes(UserRole.ADMIN)) return true;
  const permissions = user?.permission?.permissions ?? [];
  const required = capability === "rooms-read"
    ? [UserPermission.FACILITIES_READ, UserPermission.FACILITIES_MANAGE]
    : capability === "rooms-manage"
      ? [UserPermission.FACILITIES_MANAGE]
      : capability === "inventory-read"
        ? [UserPermission.INVENTORY_READ, UserPermission.INVENTORY_MANAGE]
        : [UserPermission.INVENTORY_MANAGE];
  return required.some((permission) => permissions.includes(permission));
}

export function FacilityPermission({ capability, children }: { capability: FacilityCapability; children: ReactNode }) {
  return useFacilityCapability(capability) ? children : null;
}
