import { Button } from "@/shared/ui/button";
import { CommonWrapper } from "@/shared/components/wrapper";
import { CommonPagination, CommonSearchInput, usePagination } from "@/shared/components/filter";
import { StudentList, exportStudentsToWord, useStudent } from "@/widgets/student";
import { FileDownIcon, PlusIcon } from "lucide-react";
import { UserImportButton } from "@/widgets/user-import";
import { useEffect, useMemo, useState } from "react";

export default function StudentPage() {
    const { fetch, list, loading, error, empty, studentModal, activeMenu } = useStudent();
    const [search, setSearch] = useState("");

    useEffect(() => {
        fetch();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const filteredList = useMemo(() => {
        const query = search.trim().toLowerCase();
        if (!query) return list;

        return list.filter((row) => {
            const user = row.user;
            const fullName = `${user?.lastName ?? ""} ${user?.firstName ?? ""} ${user?.patronymic ?? ""}`.toLowerCase();
            return (
                fullName.includes(query) ||
                user?.email?.toLowerCase().includes(query) ||
                row.student?.group.toLowerCase().includes(query)
            );
        });
    }, [list, search]);

    const { pageItems, paginationProps } = usePagination(filteredList, { resetKey: search });

    return (
        <CommonWrapper
            title="Студенты"
            description="Список студентов (MDM)"
            action={
                <div className="flex max-w-full flex-wrap items-center gap-2">
                    <UserImportButton kind="student" />
                    <Button variant="outline"
                        size="icon"
                        onClick={() => exportStudentsToWord(filteredList)}
                        aria-label="Экспорт в Word"
                    >
                        <FileDownIcon className="size-4" />
                    </Button>
                    <Button onClick={() => studentModal.openModal("create")}>
                        <PlusIcon />Добавить студента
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
                            placeholder="Поиск по ФИО, email или группе"
                        />
                    ),
                },
            }}
        >
            <>
                <StudentList
                    list={pageItems}
                    studentModal={studentModal}
                    activeMenu={activeMenu}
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
