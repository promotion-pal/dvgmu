import { FeedbackComplaintReason } from "@fesmu/contract/schedula/enum/schedule.enum_pb";

export const complaintReasons: Partial<Record<FeedbackComplaintReason, string>> = {
    [FeedbackComplaintReason.INSTRUCTOR_ABSENT]: "Преподаватель не пришёл на занятие",
    [FeedbackComplaintReason.INSTRUCTOR_LATE]: "Преподаватель опоздал",
    [FeedbackComplaintReason.HATE_OR_DISCRIMINATION]: "Разжигание ненависти или дискриминация",
    [FeedbackComplaintReason.GROUP_DISCIPLINE]: "Нарушение дисциплины в группе",
    [FeedbackComplaintReason.INAPPROPRIATE_CONDUCT]: "Оскорбительное или недопустимое поведение",
    [FeedbackComplaintReason.UNSAFE_CONDITIONS]: "Небезопасные условия занятия",
    [FeedbackComplaintReason.OTHER]: "Другая причина",
};
