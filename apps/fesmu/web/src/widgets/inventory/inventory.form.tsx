import { PromDateField, PromFieldInput, PromFieldSelect, PromFieldTextArea } from "@/features/lib/form";
import { SearchableFilterSelect } from "@/shared/components/filter";
import { Button } from "@/shared/ui/button";
import type { Inventory } from "@fesmu/contract/fesmu/entity/v1/inventory.entity_pb";
import { useReducer } from "react";
import { Controller, FormProvider } from "react-hook-form";
import { INVENTORY_STATUS_LABEL, INVENTORY_TYPE_LABEL, useInventoryForm } from "./Inventory.fn";
import { ResponsiblePicker } from "./responsible-picker";
import type { InventorySchema } from "./inventory.schema";
import { roomMappingIssue, type RoomOptions } from "./inventory.utils";

const selectOptions = (labels: Record<number, string>) =>
    Object.entries(labels).map(([value, label]) => ({ value: Number(value), label }));

const typeOptions = selectOptions(INVENTORY_TYPE_LABEL);
const statusOptions = selectOptions(INVENTORY_STATUS_LABEL);

interface InventoryFormProps {
    item?: Inventory;
    roomId?: string;
    options: RoomOptions;
    onSaved: () => void;
}

export function InventoryForm({ item, roomId, options, onSaved }: InventoryFormProps) {
    const { form, handleSubmit } = useInventoryForm(onSaved, item, roomId);
    const [dateVersion, resetDate] = useReducer(value => value + 1, 0);
    type FormData = InventorySchema;
    const FieldInput = PromFieldInput<FormData>;
    const FieldSelect = PromFieldSelect<FormData>;
    const FieldTextarea = PromFieldTextArea<FormData>;
    const DateField = PromDateField<FormData>;
    return (
        <FormProvider {...form}>
            <form onSubmit={handleSubmit} aria-busy={form.formState.isSubmitting} className="grid grid-cols-1 gap-4 @min-[45rem]:grid-cols-2">
                <div className="col-span-full grid gap-4">
                    <FieldInput
                        name="title"
                        label="Название"
                        required
                        placeholder="Например: Ноутбук Lenovo ThinkPad"
                    />
                    <FieldTextarea
                        name="description"
                        label="Описание"
                        placeholder="Кратко опишите объект..."
                        rows={3}
                    />
                </div>

                <FieldInput
                    name="inventoryNumber"
                    label="Инвентарный номер"
                    required
                    placeholder="INV-000123"
                />
                <FieldInput
                    name="serialNumber"
                    label="Серийный номер"
                    placeholder="SN-000123"
                />

                <FieldSelect name="type" label="Тип" options={typeOptions} />
                <FieldSelect name="status" label="Статус" options={statusOptions} />

                <Controller name="roomId" control={form.control} render={({ field, fieldState }) => (
                    <div className="flex min-w-0 flex-col gap-1">
                        <label htmlFor="roomId" className="font-medium">Помещение{!item && " *"}</label>
                        <SearchableFilterSelect
                            id="roomId"
                            label="Помещение"
                            wrap
                            values={field.value ? [field.value] : []}
                            onChange={([value]) => field.onChange(value)}
                            options={options}
                            required={!item}
                            fieldErrorId={fieldState.error ? "roomId-error" : undefined}
                            emptyLabel={item ? "Помещение не сопоставлено" : "Выберите помещение"}
                            disabled={!options.length}
                            modal
                        />
                        {item && !field.value && <span className="text-sm text-warning">{roomMappingIssue(item)}</span>}
                        {fieldState.error && <span id="roomId-error" role="alert" className="text-sm text-destructive">Выберите помещение</span>}
                        {!!field.value && !options.some(option => option.value === field.value) && (
                            <span className="text-sm text-warning">Помещение недоступно. Текущая привязка сохранится.</span>
                        )}
                    </div>
                )} />

                <Controller name="responsibleUserId" control={form.control} render={({ field, fieldState }) => (
                    <ResponsiblePicker value={field.value ?? ""} onChange={field.onChange}
                        initialName={item?.responsibleFullName} error={fieldState.error?.message} />
                )} />

                <FieldInput
                    name="purchasePrice"
                    label="Цена покупки"
                    placeholder="10000,00"
                />

                <div className="grid min-w-0 grid-cols-1 gap-1">
                    <DateField key={dateVersion} name="purchaseDate" label="Дата покупки" required={false} />
                    <Button type="button" className="justify-self-start" variant="link" onClick={() => {
                        form.setValue("purchaseDate", "", { shouldDirty: true, shouldValidate: true });
                        resetDate();
                    }}>Очистить дату покупки</Button>
                </div>

                <div className="col-span-full flex justify-end border-t border-divider pt-4">
                    <Button type="submit" className="dark:border-input" disabled={form.formState.isSubmitting}>
                        {item ? "Сохранить изменения" : "Добавить в инвентарь"}
                    </Button>
                </div>
            </form>
        </FormProvider>
    );
}
