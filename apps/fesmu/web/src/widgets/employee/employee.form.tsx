import { PromFieldSelect } from "@/features/lib/form";
import { UserFieldSelect } from "@/widgets/user";
import type { FC } from "react";
import { FormProvider } from "react-hook-form";
import { DEPARTMENT_OPTIONS } from "@/shared/config/departments";
import { EMPLOYEE_POSITION_LABEL, EMPLOYEE_STATUS_LABEL } from "@/shared/config/employee-directory";
import { UserEmployeePosition, UserEmployeeStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import type { useEmployeeForm } from "./employee.fn";
import type { EmployeeSchema } from "./employee.schema";

const buildEnumOptions = (labels: Record<number, string>, unspecified: number) =>
    Object.entries(labels)
        .filter(([value]) => Number(value) !== unspecified)
        .map(([value, label]) => ({ value: Number(value), label }));

const positionOptions = buildEnumOptions(EMPLOYEE_POSITION_LABEL, UserEmployeePosition.UNSPECIFIED)
    .filter(({ value }) => value !== UserEmployeePosition.DOKUMENTOVED_II_KATEGORII && value !== UserEmployeePosition.ROSTER_186);

type EmployeeFormProps = ReturnType<typeof useEmployeeForm>;
const EmployeeForm: FC<EmployeeFormProps> = ({ form, handleSubmit }) => {
    type FormData = EmployeeSchema;
    const FieldSelect = PromFieldSelect<FormData>;

    return (
        <FormProvider {...form}>
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                <UserFieldSelect name="userId" />

                <FieldSelect
                    name="department"
                    label="Отдел"
                    placeholder="Выберите отдел"
                    options={DEPARTMENT_OPTIONS}
                />

                <FieldSelect
                    name="position"
                    label="Должность"
                    placeholder="Выберите должность"
                    options={positionOptions}
                />

                <FieldSelect
                    name="status"
                    label="Статус"
                    placeholder="Выберите статус"
                    options={buildEnumOptions(EMPLOYEE_STATUS_LABEL, UserEmployeeStatus.USER_PRESENCE_STATUS_UNSPECIFIED)}
                />

                <button
                    type="submit"
                    className="ml-auto w-fit bg-primary text-primary-foreground py-2 px-6 rounded-lg hover:opacity-90 transition-opacity"
                >
                    Добавить сотрудника
                </button>
            </form>
        </FormProvider>
    );
};

export { EmployeeForm };
