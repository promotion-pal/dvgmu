import { z } from "zod";
import { actionPath } from "../notifications.utils";

export const statusLabels: Record<string, string> = {
  draft: "Черновик",
  scheduled: "Запланирована",
  sending: "Отправляется",
  sent: "Отправлена",
  cancelled: "Отменена",
  failed: "Ошибка отправки",
};

export function localMinute(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const time = z.string().refine(
  (value) => !value || (Number.isFinite(Date.parse(value)) && localMinute(new Date(value)) === value),
  "Укажите дату и время.",
);

export const announcementSchema = z.object({
  title: z.string().trim().min(1, "Укажите заголовок.").max(160, "Не больше 160 символов."),
  body: z.string().trim().max(8000, "Не больше 8 000 символов."),
  important: z.boolean(),
  requireAck: z.boolean(),
  actionUrl: z.string().trim().max(1024, "Не больше 1 024 символов.").refine((path) => !path || !!actionPath(path), "Укажите путь внутри портала, например /lk/my/certificate."),
  actionLabel: z.string().trim().max(64, "Не больше 64 символов."),
  scheduled: time,
  due: time,
  expires: time,
}).superRefine((values, ctx) => {
  if (values.actionUrl && !values.actionLabel) {
    ctx.addIssue({ code: "custom", path: ["actionLabel"], message: "Подпишите кнопку перехода." });
  }
  if (values.actionLabel && !values.actionUrl) {
    ctx.addIssue({ code: "custom", path: ["actionUrl"], message: "Укажите путь для кнопки." });
  }
  if (values.scheduled && Date.parse(values.scheduled) <= Date.now()) {
    ctx.addIssue({ code: "custom", path: ["scheduled"], message: "Выберите время в будущем." });
  }
  if (values.due && Date.parse(values.due) <= (values.scheduled ? Date.parse(values.scheduled) : Date.now())) {
    ctx.addIssue({ code: "custom", path: ["due"], message: "Укажите срок позже отправки." });
  }
  if (values.due && values.expires && Date.parse(values.due) > Date.parse(values.expires)) {
    ctx.addIssue({ code: "custom", path: ["due"], message: "Срок ответа не должен выходить за срок действия." });
  }
  if (values.expires && Date.parse(values.expires) <= (values.scheduled ? Date.parse(values.scheduled) : Date.now())) {
    ctx.addIssue({ code: "custom", path: ["expires"], message: "Срок действия должен заканчиваться после отправки." });
  }
});

export type Announcement = z.infer<typeof announcementSchema>;
