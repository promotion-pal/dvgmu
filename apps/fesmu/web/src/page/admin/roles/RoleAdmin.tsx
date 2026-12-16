import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { groupSearchText } from "@/widgets/user-permission-group-admin";
import { CommonWrapper } from "@/shared/components/wrapper";
import { CommonPagination, CommonSearchInput, usePagination } from "@/shared/components/filter";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import {
    BulkBar, IssuedCodeDialog, PortalAccessDialog, ROLES, ROLE_LABEL, RoleUserTable,
    exceptionActive, formatUserFullName, portalPermissions, useRoleAdmin,
} from "@/widgets/role-admin";

const ALL = "all";
const NO_ROLE = "none";
const NO_GROUP = "none";
const EXCEPTIONS = "exceptions";

export function RoleAdmin() {
    const admin = useRoleAdmin();
    const { fetch, users, selected, groups, groupIdsForUser, exceptions } = admin;
    const [accessId, setAccessId] = useState<bigint>();
    const accessUser = users.list.find((user) => user.id === accessId);
    const [search, setSearch] = useState("");
    const [roleFilter, setRoleFilter] = useState<string>(ALL);
    const [params, setParams] = useSearchParams();
    const groupFilter = params.get("group") || ALL;
    const setGroupFilter = (value: string) => {
        const next = new URLSearchParams(params);
        if (value === ALL) next.delete("group");
        else next.set("group", value);
        setParams(next, { replace: true });
    };

    useEffect(() => {
        fetch();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const query = search.trim().toLowerCase();

    const filteredUsers = useMemo(() => {
        const matchingGroups = new Set(groups.filter((g) => groupSearchText(g).includes(query)).map((g) => g.id));
        const codes = portalPermissions.filter(({ code, label }) => [code, label].some((s) => s.toLowerCase().includes(query)));
        return users.list.filter((user) => {
            if (roleFilter === NO_ROLE && user.roles.length > 0) return false;
            if (roleFilter !== ALL && roleFilter !== NO_ROLE && !user.roles.includes(Number(roleFilter))) return false;
            const groupIds = groupIdsForUser(user.id);
            const direct = (exceptions.byUser.get(user.id) ?? []).filter((e) => exceptionActive(e, exceptions.now));
            if (groupFilter === NO_GROUP && groupIds.length > 0) return false;
            if (groupFilter === EXCEPTIONS && !direct.length) return false;
            if (![ALL, NO_GROUP, EXCEPTIONS].includes(groupFilter) && !groupIds.some((id) => String(id) === groupFilter)) return false;
            if (!query || groupIds.some((id) => matchingGroups.has(id))) return true;
            if (codes.length && user.roles.includes(UserRole.ADMIN)) return true;
            if (direct.some((e) => codes.some(({ grants }) => grants.includes(e.permission)))) return true;
            return [formatUserFullName(user), user.email.split("@")[0], user.email]
                .some((value) => value.toLowerCase().includes(query));
        });
    }, [users.list, query, roleFilter, groupFilter, groups, groupIdsForUser, exceptions.byUser, exceptions.now]);

    const usersPage = usePagination(filteredUsers, { resetKey: `${query}|${roleFilter}|${groupFilter}` });
    const allFoundSelected = filteredUsers.length > 0 && filteredUsers.every((user) => selected.has(user.id));

    return (
        <CommonWrapper
            title="Роли и группы прав пользователей"
            description="Роль определяет тип пользователя, группа прав открывает функции портала. Подразделения и должности сотрудника настраиваются в кадровом разделе. Изменения сохраняются сразу."
            filter={{
                render: {
                    count: filteredUsers.length,
                    children: (
                        <>
                            <CommonSearchInput
                                value={search}
                                onChange={setSearch}
                                placeholder="ФИО, логин, email, группа или функция"
                            />
                            <Select value={roleFilter} onValueChange={setRoleFilter}>
                                <SelectTrigger className="w-auto max-w-full min-w-48">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value={ALL}>Все пользователи</SelectItem>
                                    <SelectItem value={NO_ROLE}>Без роли</SelectItem>
                                    {ROLES.map((role) => (
                                        <SelectItem key={role} value={String(role)}>{ROLE_LABEL[role]}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            <Select value={groupFilter} onValueChange={setGroupFilter}>
                                <SelectTrigger className="w-auto max-w-full min-w-48">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value={ALL}>Любые доступы</SelectItem>
                                    <SelectItem value={NO_GROUP}>Без групп прав</SelectItem>
                                    <SelectItem value={EXCEPTIONS} disabled={exceptions.busy || exceptions.error}>С личными исключениями</SelectItem>
                                    {admin.groups.map((g) => (
                                        <SelectItem key={g.id.toString()} value={g.id.toString()}>{g.name}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </>
                    ),
                },
            }}
        >
            <div className="flex flex-col gap-3">
                {exceptions.error && (
                    <p role="alert" className="text-sm text-destructive">
                        Не удалось загрузить индивидуальные исключения. Поиск по функциям может быть неполным.
                    </p>
                )}
                <BulkBar
                    groups={admin.groups}
                    selectedCount={selected.size}
                    foundCount={filteredUsers.length}
                    allFoundSelected={allFoundSelected}
                    progress={admin.bulkProgress}
                    onSelectFound={() => admin.setChecked(filteredUsers.map((user) => user.id), true)}
                    onClear={admin.clearSelected}
                    onApply={admin.applyBulk}
                />
                <RoleUserTable
                    list={usersPage.pageItems}
                    groups={admin.groups}
                    groupIdsForUser={admin.groupIdsForUser}
                    saving={admin.saving}
                    locked={admin.bulkProgress !== null}
                    selected={selected}
                    onCheck={admin.setChecked}
                    onToggleRole={admin.toggleRole}
                    onToggleGroup={admin.toggleGroup}
                    onIssueCode={admin.issueCode}
                    onAccess={(user) => setAccessId(user.id)}
                    exceptionCount={(id) => exceptions.byUser.get(id)?.filter((e) => exceptionActive(e, exceptions.now)).length ?? 0}
                    isLoading={users.loading || (groupFilter === EXCEPTIONS && exceptions.busy)}
                    isError={users.error || (groupFilter === EXCEPTIONS && exceptions.error)}
                    isEmpty={filteredUsers.length === 0}
                />
                <CommonPagination {...usersPage.paginationProps} />
                {accessUser && (
                    <PortalAccessDialog
                        user={accessUser}
                        users={users.list}
                        groups={groups.filter((group) => groupIdsForUser(accessUser.id).includes(group.id))}
                        exceptions={exceptions}
                        onClose={() => setAccessId(undefined)}
                    />
                )}
                <IssuedCodeDialog issued={admin.issued} onClose={admin.closeIssued} />
            </div>
        </CommonWrapper>
    );
}
