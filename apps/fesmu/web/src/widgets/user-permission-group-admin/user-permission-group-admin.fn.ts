import { useState } from "react";
import { useFetchState } from "@/features/lib/fetch";
import type { UserPermissionGroup } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { UserService } from "@fesmu/contract/mdm/service/user.service_pb";
import { connectTransport } from "@/shared/config/api";
import { ConnectError, createClient } from "@connectrpc/connect";
import { toast } from "sonner";
import {
    PermissionAction, type PermissionSection, SECTIONS, hasSingleSectionAction, perm,
    permsFor, sectionToggleAction, summarizePermissions,
} from "@/shared/config/permissions";

const userClient = createClient(UserService, connectTransport);

export const sectionIsOpen = (codes: string[], section: PermissionSection) =>
    permsFor(section).some((code) => codes.includes(code));

const sectionCodes = SECTIONS.flatMap(({ key }) => [perm(key, PermissionAction.FETCH), perm(key, PermissionAction.POST)]);
const effectiveCodes = (codes: string[]) => {
    const active = codes.filter((code) => !sectionCodes.includes(code));
    for (const { key } of SECTIONS) {
        if (!sectionIsOpen(codes, key)) continue;
        active.push(perm(key, sectionToggleAction(key)));
        const post = perm(key, PermissionAction.POST);
        if (!hasSingleSectionAction(key) && codes.includes(post)) active.push(post);
    }
    return active;
};

export const groupLabels = (codes: string[]) => summarizePermissions(effectiveCodes(codes));

export const groupSearchText = (group: Pick<UserPermissionGroup, "name" | "description" | "permissions">) => {
    const codes = effectiveCodes(group.permissions);
    return [group.name, group.description, ...codes, ...codes.flatMap((code) => summarizePermissions([code]))].join(" ").toLowerCase();
};

/** Галочка «Просмотр»/«Изменение» раздела: изменение включает просмотр,
 *  снятый просмотр снимает и изменение. */
const toggleSectionAction = (codes: string[], section: PermissionSection, action: PermissionAction, on: boolean) => {
    if (hasSingleSectionAction(section)) return toggleSections(codes, [section], on);
    const fetch = perm(section, PermissionAction.FETCH);
    const post = perm(section, PermissionAction.POST);
    const next = new Set(codes);
    if (on) {
        next.add(fetch);
        if (action === PermissionAction.POST) next.add(post);
    } else {
        next.delete(post);
        if (action === PermissionAction.FETCH) next.delete(fetch);
        else if (codes.includes(post)) next.add(fetch);
    }
    return [...next].sort();
};

/** Переключатель группы: включить — открыть все её разделы на просмотр,
 *  выключить — снять с них всё. */
const toggleSections = (codes: string[], sections: PermissionSection[], on: boolean) => {
    const next = new Set(codes);
    for (const section of sections) {
        if (!on || hasSingleSectionAction(section)) {
            next.delete(perm(section, PermissionAction.FETCH));
            next.delete(perm(section, PermissionAction.POST));
        }
        if (on) next.add(perm(section, sectionToggleAction(section)));
    }
    return [...next].sort();
};

/** Черновик набора в окне правки; id 0 — новый. */
interface UserPermissionGroupDraft {
    id: bigint;
    name: string;
    description: string;
    permissions: string[];
}

const emptyDraft = (): UserPermissionGroupDraft => ({ id: 0n, name: "", description: "", permissions: [] });

const toDraft = (g: UserPermissionGroup): UserPermissionGroupDraft => ({
    id: g.id,
    name: g.name,
    description: g.description,
    permissions: [...g.permissions],
});

const useUserPermissionGroups = () => {
    const state = useFetchState<UserPermissionGroup>();
    const [counts, setCounts] = useState(new Map<bigint, number>());

    const fetch = async () => {
        state.setLoading(true);
        state.setError(false);
        try {
            const [response, { assignments }] = await Promise.all([
                userClient.userPermissionGroupFetch({}),
                userClient.userPermissionGroupAssignmentsFetch({}),
            ]);
            const members = new Map<bigint, number>();
            for (const { groupId } of assignments) members.set(groupId, (members.get(groupId) ?? 0) + 1);
            setCounts(members);
            state.setList(response.groups);
        } catch (error) {
            console.error("Ошибка при получении наборов доступа:", error);
            state.setError(true);
        } finally {
            state.setLoading(false);
        }
    };

    /** true — сохранено (окно можно закрыть). */
    const save = async (draft: UserPermissionGroupDraft): Promise<boolean> => {
        try {
            const response = await userClient.userPermissionGroupSave(draft);
            const saved = response.group;
            if (saved) {
                state.setList((list) =>
                    draft.id === 0n
                        ? [...list, saved].sort((a, b) => a.name.localeCompare(b.name, "ru"))
                        : list.map((g) => (g.id === saved.id ? saved : g)),
                );
            }
            toast.success(`Доступ «${draft.name.trim()}» сохранён`);
            return true;
        } catch (error) {
            console.error("Ошибка при сохранении набора:", error);
            toast.error(`Не удалось сохранить: ${ConnectError.from(error).rawMessage}`);
            return false;
        }
    };

    const remove = async (group: UserPermissionGroup) => {
        try {
            await userClient.userPermissionGroupDelete({ id: group.id });
            state.setList((list) => list.filter((g) => g.id !== group.id));
            toast.success(`Доступ «${group.name}» удалён`);
        } catch (error) {
            console.error("Ошибка при удалении набора:", error);
            toast.error(`Не удалось удалить: ${ConnectError.from(error).rawMessage}`);
        }
    };

    return { groups: state, counts, fetch, save, remove };
};

export { emptyDraft, toDraft, toggleSectionAction, toggleSections, useUserPermissionGroups };
export type { UserPermissionGroupDraft };
