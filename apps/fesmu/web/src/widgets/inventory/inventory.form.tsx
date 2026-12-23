import { PromDateField, PromFieldInput, PromFieldSelect, PromFieldTextArea } from "@/features/lib/form";
import { SearchableFilterSelect } from "@/shared/components/filter";
import { Button } from "@/shared/ui/button";
import type { Inventory } from "@fesmu/contract/fesmu/entity/v1/inventory.entity_pb";
import { useReducer } from "react";
import { Controller, FormProvider } from "react-hook-form";
import { INVENTORY_STATUS_LABEL, INVENTORY_TYPE_LABEL, useInventoryForm } from "./Inventory.fn";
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
            <form onSubmit={handleSubmit} className="@container flex flex-col gap-4">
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

                <div className="grid grid-cols-1 gap-4 @min-[28rem]:grid-cols-2">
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
                </div>

                <div className="grid grid-cols-1 gap-4 @min-[28rem]:grid-cols-2">
                    <FieldSelect name="type" label="Тип" options={typeOptions} />
                    <FieldSelect name="status" label="Статус" options={statusOptions} />
                </div>

                <Controller name="roomId" control={form.control} render={({ field, fieldState }) => (
                    <div className="flex min-w-0 flex-col gap-1">
                        <label htmlFor="roomId" className="font-medium">Помещение{!item && " *"}</label>
                        <SearchableFilterSelect
                            id="roomId"
                            label="Помещение"
                            triggerClassName="w-full max-w-none"
                            values={field.value ? [field.value] : []}
                            onChange={([value]) => field.onChange(value)}
                            options={options}
                            required={!item}
                            emptyLabel={item ? "Помещение не сопоставлено" : "Выберите помещение"}
                            disabled={!options.length}
                            modal
                        />
                        {item && !field.value && <span className="text-sm text-muted-foreground">{roomMappingIssue(item)}</span>}
                        {fieldState.error && <span role="alert" className="text-sm text-destructive">Выберите помещение</span>}
                        {!!field.value && !options.some(option => option.value === field.value) && (
                            <span className="text-sm text-muted-foreground">Помещение недоступно. Текущая привязка сохранится.</span>
                        )}
                    </div>
                )} />

                <FieldInput
                    name="responsibleUserId"
                    label="Ответственный (ID пользователя)"
                    placeholder="Необязательно"
                />

                <FieldInput
                    name="purchasePrice"
                    label="Цена покупки"
                    placeholder="10000,00"
                />

                <div className="grid min-w-0 gap-1">
                    <DateField key={dateVersion} name="purchaseDate" label="Дата покупки" required={false} />
                    <Button type="button" className="justify-self-start" variant="link" size="sm" onClick={() => {
                        form.setValue("purchaseDate", "", { shouldDirty: true, shouldValidate: true });
                        resetDate();
                    }}>Очистить дату покупки</Button>
                </div>

                <Button type="submit" className="self-end" disabled={form.formState.isSubmitting}>
                    {item ? "Сохранить изменения" : "Добавить в инвентарь"}
                </Button>
            </form>
        </FormProvider>
    );
}
