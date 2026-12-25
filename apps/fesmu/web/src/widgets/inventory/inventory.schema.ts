import { z } from "zod";

export const inventorySchema = z.object({
    title: z.string().regex(/\S/, "Название обязательно для заполнения").max(255),
    description: z.string().max(1024).optional(),

    inventoryNumber: z.string().regex(/\S/, "Инвентарный номер обязателен для заполнения").max(64),
    serialNumber: z.string().max(64).optional(),

    purchasePrice: z.union([
        z.number(),
        z.string().trim().regex(/^(?:\d+(?:[.,]\d*)?|[.,]\d+)?$/, "Укажите цену числом")
            .transform(value => value ? Number(value.replace(",", ".")) : undefined),
    ]).optional().pipe(z.number().nonnegative("Цена не может быть отрицательной").optional()),
    purchaseDate: z.union([z.iso.date(), z.literal("")]).optional(),

    roomId: z.string().min(1, "Выберите помещение").optional(),
    responsibleUserId: z.string().refine(value => !value || /^\d+$/.test(value) && BigInt(value) <= 9223372036854775807n,
        "Некорректный ID пользователя").optional(),

    status: z.coerce.number({ error: "Выберите статус" }),
    type: z.coerce.number({ error: "Выберите тип" }),
});

export const inventoryCreateSchema = inventorySchema.required({ roomId: true });

export function inventoryEditSchema(responsibleUserId: bigint) {
    if (responsibleUserId >= 0n) return inventorySchema;
    return inventorySchema.extend({
        responsibleUserId: inventorySchema.shape.responsibleUserId.or(z.literal(String(responsibleUserId))),
    });
}

export type InventorySchema = z.infer<typeof inventorySchema>;
