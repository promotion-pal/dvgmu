import { CommonServiceError } from "@/shared/components/state";
import { CommonWrapper } from "@/shared/components/wrapper";
import { CommonPagination, CommonSearchInput, usePagination } from "@/shared/components/filter";
import { UserList, exportUsersToWord, useUser } from "@/widgets/user";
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
            <nav aria-label="Разделы управления пользователями" className="flex flex-wrap gap-2 px-4 pt-4 sm:px-6">
                <Button aria-pressed={section === "directory"} variant={section === "directory" ? "default" : "outline"} onClick={() => setSection("directory")}>
                    Пользователи
                </Button>
                <Button aria-pressed={section === "roles"} variant={section === "roles" ? "default" : "outline"} onClick={() => setSection("roles")}>
                    Роли и группы прав
                </Button>
                <Button aria-pressed={section === "permissions"} variant={section === "permissions" ? "default" : "outline"} onClick={() => setSection("permissions")}>
                    Права по функциям
                </Button>
                {ENV.LOCAL_TASKS && (
                    <Button aria-pressed={section === "tasks"} variant={section === "tasks" ? "default" : "outline"} onClick={() => setSection("tasks")}>
                        Права на заявки
                    </Button>
                )}
                {canManagePayroll && (
                    <Button aria-pressed={section === "salaria"} variant={section === "salaria" ? "default" : "outline"} onClick={() => setSection("salaria")}>
                        Права Salaria
                    </Button>
                )}
            </nav>
            {section === "tasks" && <div className="p-4 sm:px-6"><TaskAccessAdmin /></div>}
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

    useEffect(() => {
        fetch();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const filteredList = useMemo(() => {
        const query = search.trim().toLowerCase();
        if (!query) return list;

        return list.filter((item) => {
            const fullName = `${item.lastName} ${item.firstName} ${item.patronymic ?? ""}`.toLowerCase();
            return (
                fullName.includes(query) ||
                item.email?.toLowerCase().includes(query) ||
                item.phone?.toLowerCase().includes(query)
            );
        });
    }, [list, search]);

    const { pageItems, paginationProps } = usePagination(filteredList, { resetKey: search });

    const allSelected = filteredList.length > 0 && filteredList.every((item) => selectedIds.has(item.id));

    const handleExport = () => {
        const target =
            selectedIds.size > 0
                ? filteredList.filter((item) => selectedIds.has(item.id))
                : filteredList;

        exportUsersToWord(target);
    };

    return (
        <CommonWrapper
            title="Пользователи"
            description="Список пользователей (MDM)"
            action={
                <div className="flex max-w-full flex-wrap items-center gap-2">
                    <UserImportButton />
                    {selectedIds.size > 0 && (
                        <Button variant="outline"
                            className="gap-1 text-destructive"
                            onClick={removeSelected}
                            aria-label={`Удалить выбранных (${selectedIds.size})`}
                        >
                            <Trash2Icon className="size-4" />
                            {selectedIds.size}
                        </Button>
                    )}
                    <Button variant="outline"
                        size="icon"
                        onClick={() => (allSelected ? clearSelected() : selectAll(filteredList.map((item) => item.id)))}
                        aria-label={allSelected ? "Снять выделение" : `Выбрать всех (${filteredList.length})`}
                    >
                        <SquareCheckBigIcon className="size-4" />
                    </Button>
                    <Button variant="outline"
                        size="icon"
                        onClick={handleExport}
                        aria-label={
                            selectedIds.size > 0
                                ? `Экспорт выбранных (${selectedIds.size}) в Word`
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
                    count: filteredList.length,
                    children: (
                        <CommonSearchInput
                            value={search}
                            onChange={setSearch}
                            placeholder="Поиск по ФИО, email или телефону"
                        />
                    ),
                },
            }}
        >
            <>
                <UserList
                    list={pageItems}
                    userModal={userModal}
                    activeMenu={activeMenu}
                    selectedIds={selectedIds}
                    toggleSelected={toggleSelected}
                    isLoading={loading}
                    isError={!!error}
                    filtered={!!search.trim()}
                    isEmpty={empty || !filteredList.length}
                />

                <CommonPagination {...paginationProps} />
            </>
        </CommonWrapper>
    );
}
