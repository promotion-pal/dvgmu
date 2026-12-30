import { FormFieldType as Type, type FormField } from "@fesmu/contract/tasks/entity/service_form_pb";
import type { WorkflowStage } from "@fesmu/contract/tasks/service/service_routes_service_pb";

export function bookingFields(fields: FormField[]) {
  const room = fields.find(f => f.type === Type.ROOM);
  const dates = fields.filter(f => f.type === Type.DATE);
  const times = fields.filter(f => f.type === Type.TIME);
  if (!room || dates.length !== 1 || times.length !== 2) return;
  if (times[0].afterTimeField === times[1].code) times.reverse();
  const equipment = fields.find(f => f.type === Type.MULTIPLE_CHOICE && f.name.trim().toLowerCase() === "оборудование");
  return { room: room.code, date: dates[0].code, start: times[0].code, end: times[1].code, equipment: equipment?.code ?? "" };
}

export function usesBooking(stages: WorkflowStage[]) {
  return stages.some(s => s.actions.some(a => a.confirmBooking !== undefined));
}

export const bookingHint = "Для брони добавьте в форму одно помещение, одну дату и два поля времени — начало и окончание.";

export function bookingProblem(fields: FormField[], stages: WorkflowStage[]) {
  if (!usesBooking(stages)) return;
  if (!bookingFields(fields)) return bookingHint;
  const actions = stages.flatMap(s => s.actions);
  if (!actions.some(a => a.confirmBooking)) return "Добавьте действие «Подтвердить бронь».";
  if (actions.some(a => a.transition.case === "closeStatusId" && a.confirmBooking === undefined))
    return "Для каждого завершения выберите «Подтвердить бронь» или «Отменить бронь».";
}
