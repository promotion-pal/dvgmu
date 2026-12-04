import type { EmployeeWithUser } from "@fesmu/contract/mdm/service/user.service_pb";
import { UserEmployeeDepartment } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { exportWordTable } from "@/shared/lib/word-export";
import { DEFAULT_USER_PASSWORD, formatUserFullName } from "@/widgets/user";
import { toast } from "sonner";
import { DEPARTMENT_LABEL } from "@/shared/config/departments";

export const exportEmployeesToWord = async (list: EmployeeWithUser[]) => {
    if (list.length === 0) {
        toast.error("Нет сотрудников для экспорта");
        return;
    }

    try {
        await exportWordTable({
            title: "Сотрудники",
            fileName: "Сотрудники",
            columns: [
                { header: "ФИО", render: (row: EmployeeWithUser) => (row.user ? formatUserFullName(row.user) : "") },
                { header: "Отдел", render: (row: EmployeeWithUser) => DEPARTMENT_LABEL[row.employee?.department ?? UserEmployeeDepartment.UNSPECIFIED] },
                { header: "Логин", render: (row: EmployeeWithUser) => row.user?.email || "" },
                { header: "Пароль", render: () => DEFAULT_USER_PASSWORD },
            ],
            rows: list,
        });
        toast.success(`Экспортировано сотрудников: ${list.length}`);
    } catch (error) {
        console.error("Ошибка при экспорте сотрудников в Word:", error);
        toast.error("Не удалось сформировать документ");
    }
};
