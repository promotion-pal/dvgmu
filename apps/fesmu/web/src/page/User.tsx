import { CommonServiceError } from "@/shared/components/state";
import { CommonWrapper } from "@/shared/components/wrapper";
import { SectionButton, SectionNav } from "@/shared/components/section-nav";
import { CommonFilterSelect, CommonPagination, CommonSearchInput, usePagination } from "@/shared/components/filter";
import { ROLES, ROLE_LABEL } from "@/widgets/role-admin";
import { filterDirectory } from "@/widgets/user/directory-filter";
import { USER_STATUS_LABEL, UserList, exportUsersToWord, useUser } from "@/widgets/user";
import { FileDownIcon, PlusIcon, SquareCheckBigIcon, Trash2Icon } from "lucide-react";
import { UserImportButton } from "@/widgets/user-import";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Button } from "@/shared/ui/button";
import { RoleAdmin } from "./admin/roles/RoleAdmin";
import { PermissionGroupAdmin } from "./admin/permission-groups/PermissionGroupAdmin";
import { useSearchParams } from "react-router-dom";
import { ENV } from "@/shared/config/env";
import { payrollServer } from "@/shared/config/path";
import { useUserProvider } from "@/features/provider/user.provider";
import { usePayrollAccess } from "@/features/salaria/payroll-access";
import { TaskAccessAdmin } from "./tasks/TaskAccessAdmin";

const PayrollPermissions = payrollServer && lazy(payrollServer.permissions.load);

const STATUS_OPTIONS = Object.entries(USER_STATUS_LABEL).map(([value, label]) => ({ value, label }));
const ROLE_OPTIONS = [
    ...ROLES.map((role) => ({ value: String(role), label: ROLE_LABEL[role] })),
    { value: "none", label: "Без роли" },
];

export default function UserPage() {
    const payroll = usePayrollAccess();
    const actor = useUserProvider((state) => state.user?.mdmId);
    const canManagePayroll = PayrollPermissions && actor !== undefined && payroll?.status === "ready" && payroll.canManage;
    const [searchParams, setSearchParams] = useSearchParams();
    const tab = searchParams.get("tab");
    const checkingPayroll = tab === "salaria" && PayrollPermissions && (payroll?.status === "loading" || payroll?.status === "error");
    const section = tab === "roles" || tab === "permissions" ||
        (tab === "tasks" && ENV.LOCAL_TASKS) || (tab === "salaria" && (canManagePayroll || checkingPayroll)) ? tab : "directory";
    const setSection = (value: "directory" | "roles" | "permissions" | "tasks" | "salaria") => {
        const next = new URLSearchParams(searchParams);
        next.delete("group");
        if (value === "directory") next.delete("tab");
        else next.set("tab", value);
        setSearchParams(next, { replace: true });
    };

    return (
        <div className="flex flex-col gap-2">
            <SectionNav label="Разделы управления пользователями" className="mx-(--gutter) pt-4">
                <SectionButton active={section === "directory"} onClick={() => setSection("directory")}>
                    Пользователи
                </SectionButton>
                <SectionButton active={section === "roles"} onClick={() => setSection("roles")}>
                    Роли и группы прав
                </SectionButton>
                <SectionButton active={section === "permissions"} onClick={() => setSection("permissions")}>
                    Права по функциям
                </SectionButton>
                {ENV.LOCAL_TASKS && (
                    <SectionButton active={section === "tasks"} onClick={() => setSection("tasks")}>
                        Права на заявки
                    </SectionButton>
                )}
                {canManagePayroll && (
                    <SectionButton active={section === "salaria"} onClick={() => setSection("salaria")}>
                        Права Salaria
                    </SectionButton>
                )}
            </SectionNav>
            {section === "tasks" && <TaskAccessAdmin />}
            {checkingPayroll && (payroll?.status === "error"
                ? <CommonServiceError onRetry={payroll.refresh} />
                : <p role="status">Загрузка…</p>)}
            {section === "salaria" && canManagePayroll && PayrollPermissions && (
                <Suspense fallback={<p role="status">Загрузка…</p>}>
                    <PayrollPermissions key={String(actor)} />
                </Suspense>
            )}
            {section === "directory" && <UserDirectory />}
            {section === "roles" && <RoleAdmin key={String(actor)} />}
            {section === "permissions" && <PermissionGroupAdmin />}
        </div>
    );
}

function UserDirectory() {
    const {
        fetch, list, loading, error, empty, userModal, activeMenu,
        selectedIds, toggleSelected, clearSelected, selectAll, removeSelected,
    } = useUser();
    const [search, setSearch] = useState("");
    const [role, setRole] = useState<string>();
    const [status, setStatus] = useState<string>();
    const filtered = Boolean(search.trim() || role || status);

    useEffect(() => {
        fetch();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const filteredList = useMemo(() => filterDirectory(list, search, status, role), [list, search, status, role]);
    const { pageItems, paginationProps } = usePagination(filteredList, { resetKey: JSON.stringify([search, role, status]) });
    const selection = filteredList.filter((item) => selectedIds.has(item.id));
    const hiddenSelection = selectedIds.size - selection.length;
    const exportTarget = selectedIds.size ? selection : filteredList;
    const allSelected = filteredList.length > 0 && selection.length === filteredList.length;
    const resetFilters = () => {
        setSearch("");
        setRole(undefined);
        setStatus(undefined);
    };

    return (
        <CommonWrapper
            title="Пользователи"
            description="Список пользователей (MDM)"
            action={
                <div className="flex max-w-full flex-wrap items-center gap-2">
                    <UserImportButton kind="employee" />
                    {selection.length > 0 && (
                        <Button variant="outline"
                            className="gap-1 text-destructive"
                            onClick={() => removeSelected(selection.map((item) => item.id))}
                            aria-label={`Удалить выбранных (${selection.length})`}
                        >
                            <Trash2Icon className="size-4" />
                            {selection.length}
                        </Button>
                    )}
                    <Button variant="outline"
                        size="icon"
                        disabled={!filteredList.length}
                        onClick={() => (allSelected ? clearSelected() : selectAll(filteredList.map((item) => item.id)))}
                        aria-label={allSelected ? "Снять выделение" : `Выбрать всех (${filteredList.length})`}
                    >
                        <SquareCheckBigIcon className="size-4" />
                    </Button>
                    <Button variant="outline"
                        size="icon"
                        disabled={!exportTarget.length}
                        onClick={() => exportUsersToWord(exportTarget)}
                        aria-label={
                            selectedIds.size > 0
                                ? `Экспорт выбранных (${selection.length}) в Word`
                                : "Экспорт всех в Word"
                        }
                    >
                        <FileDownIcon className="size-4" />
                    </Button>
                    <Button onClick={() => userModal.openModal("create")}>
                        <PlusIcon />Добавить пользователя
                    </Button>
                </div>
            }
            filter={{
                render: {
                    count: loading || error ? undefined : filteredList.length,
                    defaultExpanded: false,
                    onReset: filtered ? resetFilters : undefined,
                    collapsedSummary: [
                        STATUS_OPTIONS.find((option) => option.value === status)?.label,
                        ROLE_OPTIONS.find((option) => option.value === role)?.label,
                    ].filter(Boolean).join(" · "),
                    search: (
                        <CommonSearchInput
                            value={search}
                            onChange={setSearch}
                            placeholder="Поиск по ФИО, email или телефону"
                        />
                    ),
                    children: (
                        <>
                            <CommonFilterSelect label="Статус" allLabel="Все статусы" options={STATUS_OPTIONS}
                                value={status} onChange={setStatus} />
                            <CommonFilterSelect label="Роль" allLabel="Все роли" options={ROLE_OPTIONS}
                                value={role} onChange={setRole} />
                        </>
                    ),
                },
            }}
        >
            <>
                {hiddenSelection > 0 && (
                    <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                        <span role="status">За пределами фильтра осталось выбранных пользователей — {hiddenSelection}. Действия применяются только к найденным.</span>
                        <Button type="button" variant="outline" onClick={clearSelected}>Снять всё выделение</Button>
                    </div>
                )}
                <UserList
                    list={pageItems}
                    userModal={userModal}
                    activeMenu={activeMenu}
                    selectedIds={selectedIds}
                    toggleSelected={toggleSelected}
                    isLoading={loading}
                    isError={!!error}
                    filtered={filtered}
                    isEmpty={empty || !filteredList.length}
                />

                <CommonPagination {...paginationProps} />
            </>
        </CommonWrapper>
    );
}
