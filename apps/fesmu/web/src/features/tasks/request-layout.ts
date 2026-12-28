import { FormFieldType as Type, FormFieldWidth as Width, type FormField } from "@fesmu/contract/tasks/entity/service_form_pb";

export const requestDialog = "flex flex-col gap-0 overflow-hidden p-0 sm:p-0 sm:max-w-[720px] sm:max-h-[90dvh] max-sm:h-dvh max-sm:max-h-dvh max-sm:[max-block-size:100dvh]! max-sm:w-full max-sm:max-w-full max-sm:rounded-none max-sm:border-0";
export const requestHeader = "shrink-0 gap-1 border-b px-5 py-5 sm:px-7 pe-14 sm:pe-14";
export const requestBody = "min-h-0 flex-auto overflow-y-auto overscroll-contain px-5 py-5 sm:px-7 sm:py-6";
export const requestFooter = "shrink-0 flex-row items-center justify-end border-t px-5 py-4 sm:px-7 pb-[max(1rem,env(safe-area-inset-bottom))]";

export function fieldWidths(fields: FormField[]) {
  const compact = (field: FormField) => field.width === Width.HALF ||
    (field.width === Width.AUTO && [Type.SHORT_TEXT, Type.NUMBER, Type.DATE, Type.TIME, Type.SINGLE_CHOICE].includes(field.type));
  const result = fields.map(field => field.width === Width.HALF);
  for (let i = 0; i + 1 < fields.length; i++) {
    const a = fields[i], b = fields[i + 1];
    if (!compact(a) || !compact(b)) continue;
    const dateOrTime = [Type.DATE, Type.TIME];
    if (a.width === Width.AUTO && b.width === Width.AUTO && a.type !== b.type &&
        (dateOrTime.includes(a.type) || dateOrTime.includes(b.type))) continue;
    result[i] = result[i + 1] = true;
    i++;
  }
  return result;
}
