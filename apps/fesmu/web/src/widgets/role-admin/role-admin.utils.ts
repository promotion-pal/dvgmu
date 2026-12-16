import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { UserPermissionGroup } from "@fesmu/contract/mdm/entity/user.entity_pb";
import type { UserPermissionException } from "@fesmu/contract/mdm/service/user.service_pb";
import {
    ACTIONS, LK_ACTIONS, PURCHASE_PERMISSIONS, SECTIONS, hasSingleSectionAction, perm, permsFor,
    purchasePerm, sectionToggleAction, summarizePermissions,
} from "@/shared/config/permissions";

export const portalPermissions = [
    ...SECTIONS.flatMap(({ key }) => {
        const actions = hasSingleSectionAction(key) ? [sectionToggleAction(key)] : ACTIONS;
        return actions.map((action) => {
            const code = perm(key, action);
            return { code, label: summarizePermissions([code])[0], grants: permsFor(key, action) };
        });
    }),
    ...Object.entries(LK_ACTIONS).map(([code, label]) => ({ code, label, grants: [code] })),
    ...PURCHASE_PERMISSIONS.map(({ key, label }) => {
        const code = purchasePerm(key);
        return { code, label, grants: [code] };
    }),
];

export const exceptionActive = (item: Pick<UserPermissionException, "expiresAt">, now: number) =>
    !item.expiresAt || timestampDate(item.expiresAt).getTime() > now;

export function permissionSources(
    groups: Pick<UserPermissionGroup, "name" | "permissions">[],
    exceptions: Pick<UserPermissionException, "permission" | "expiresAt">[],
    admin: boolean,
    now: number,
) {
    const active = exceptions.filter((entry) => exceptionActive(entry, now));
    return portalPermissions.flatMap(({ code, label, grants }) => {
        const sources = groups.filter((g) => grants.some((grant) => g.permissions.includes(grant))).map((g) => g.name);
        for (const entry of active) {
            if (grants.includes(entry.permission)) sources.push(`Исключение (${entry.permission})`);
        }
        if (admin) sources.push("Роль администратора");
        return sources.length ? [{ code, label, sources }] : [];
    });
}
