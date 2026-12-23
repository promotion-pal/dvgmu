import { Button } from "@/shared/ui/button";
import { CommonWrapper } from "@/shared/components/wrapper";
import { CommonPagination, CommonSearchInput, usePagination } from "@/shared/components/filter";
import { EmployeeList, exportEmployeesToWord, useEmployee } from "@/widgets/employee";
import { FileDownIcon, PlusIcon } from "lucide-react";
import { UserImportButton } from "@/widgets/user-import";
import { useEffect, useMemo, useState } from "react";
import { departmentOptionLabel } from "@/shared/config/departments";
import { DepartmentFilter, matchesDepartment } from "@/shared/components/department";
import type { DepartmentFilterValue } from "@/shared/components/department";

export default function EmployeePage() {
    const { fetch, list, loading, error, empty, employeeModal, activeMenu } = useEmployee();
    const [search, setSearch] = useState("");
    const [departmentFilter, setDepartmentFilter] = useState<DepartmentFilterValue>("all");

    useEffect(() => {
        fetch();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const filteredList = useMemo(() => {
        const query = search.trim().toLowerCase();

        return list.filter((row) => {
            // Строка — одна запись сотрудника (одно подразделение); у сотрудника только по роли записи нет.
            const department = row.employee?.department;
            if (!matchesDepartment(department ? [department] : [], departmentFilter)) return false;
            if (!query) return true;
            const user = row.user;
            const fullName = `${user?.lastName ?? ""} ${user?.firstName ?? ""} ${user?.patronymic ?? ""}`.toLowerCase();
            return fullName.includes(query) || user?.email?.toLowerCase().includes(query);
        });
    }, [list, search, departmentFilter]);

    const filtered = !!search.trim() || departmentFilter !== "all";
    const { pageItems, paginationProps } = usePagination(filteredList, { resetKey: `${search}|${departmentFilter}` });

    return (
        <CommonWrapper
            title="Сотрудники"
            description="Список сотрудников (MDM)"
            action={
                <div className="flex max-w-full flex-wrap items-center gap-2">
                    <UserImportButton />
                    <Button variant="outline"
                        size="icon"
                        onClick={() => exportEmployeesToWord(filteredList)}
                        aria-label="Экспорт в Word"
                    >
                        <FileDownIcon className="size-4" />
                    </Button>
                    <Button onClick={() => employeeModal.openModal("create")}>
                        <PlusIcon />Добавить сотрудника
                    </Button>
                </div>
            }
            filter={{
                render: {
                    count: loading || error ? undefined : filteredList.length,
                    search: (
                        <CommonSearchInput
                            value={search}
                            onChange={setSearch}
                            placeholder="Поиск по ФИО или email"
                        />
                    ),
                    children: (
                        <div className="flex min-w-0 flex-col gap-1">
                            <label htmlFor="employee-department" className="text-xs font-medium text-muted-foreground">Подразделение</label>
                            <DepartmentFilter id="employee-department" className="w-72 max-w-full" value={departmentFilter} onChange={setDepartmentFilter} />
                        </div>
                    ),
                    collapsedSummary: departmentFilter === "all" ? undefined
                        : departmentFilter === "none" ? "Без подразделения" : departmentOptionLabel(departmentFilter),
                    onReset: search !== "" || departmentFilter !== "all" ? () => {
                        setSearch("");
                        setDepartmentFilter("all");
                    } : undefined,
                },
            }}
        >
            <>
                <EmployeeList
                    list={pageItems}
                    employeeModal={employeeModal}
                    activeMenu={activeMenu}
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
