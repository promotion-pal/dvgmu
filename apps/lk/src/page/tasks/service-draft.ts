import { maxTaskAttachmentBytes } from "@/features/tasks/task-attachments";
import { fromJson, toJson } from "@bufbuild/protobuf";
import { FormFieldSchema, TaskBasicFieldsSchema } from "@fesmu/contract/tasks/entity/service_form_pb";
import { WorkflowStageSchema } from "@fesmu/contract/tasks/service/service_routes_service_pb";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { z } from "zod";

export const steps = [
  ["info", "Название услуги и доступ"],
  ["form", "Что нужно заполнить заявителю?"],
  ["process", "Как обрабатывать заявки?"],
  ["routes", "Куда направлять заявки?"],
  ["result", "Сроки и результат"],
  ["check", "Всё готово к запуску?"],
] as const;
const id = z.string().regex(/^\d+$/).transform(BigInt);
const transition = z.object({ fromStatusId: id.optional(), toStatusId: id }).optional();
const draftSchema = z.object({
  updated: z.number().optional(),
  step: z.int().nonnegative(),
  returned: z.boolean(),
  info: z.object({
    name: z.string(), description: z.string(), directionId: id, code: z.string(),
    sortOrder: z.string(), applicantRole: z.string(), active: z.boolean(),
  }),
  confidential: z.boolean(),
  descriptionRequired: z.boolean(),
  basic: z.json().transform(value => fromJson(TaskBasicFieldsSchema, value)),
  fields: z.array(z.json().transform(value => fromJson(FormFieldSchema, value))),
  stages: z.boolean(),
  workflow: z.array(z.json().transform(value => fromJson(WorkflowStageSchema, value))),
  routes: z.array(z.object({
    key: z.string(), applicantDepartmentId: z.string(), queueId: z.string(), active: z.boolean(),
  })),
  priority: id,
  selectedInitialStatusId: id,
  transitionDrafts: z.object({ start: transition, complete: transition }),
  deadline: z.object({
    amount: z.string(), unit: z.number(), inherit: z.boolean(), warning: z.string(), overdue: z.boolean(),
  }),
  pdfTemplate: z.object({ id, revision: id, title: z.string(), publishedVersionId: id.optional() }).optional(),
  delivery: z.object({ paper: z.boolean(), electronic: z.boolean() }).optional(),
  next: z.enum(["card", "pdf"]),
  activationChoice: z.boolean().optional(),
});

type Draft = z.output<typeof draftSchema>;

function prefix(user: string) {
  return `tasks.service.v1:${user}:`;
}

export function serviceDraftKey(user: string, source: string | null, draftId: string) {
  // Before multiple drafts, each source had one entry without an ID.
  return prefix(user) + (source ?? "new") + (draftId === "legacy" ? "" : ":" + draftId);
}

export function listServiceDrafts(user: string) {
  try {
    const base = prefix(user);
    return Object.keys(sessionStorage).flatMap(key => {
      if (!key.startsWith(base)) return [];
      const match = /^(new|[1-9]\d{0,18})(?::(draft-[a-f0-9]{24}))?$/.exec(key.slice(base.length));
      if (!match) return [];
      const draft = readServiceDraft(key, steps.length);
      if (!draft) return [];
      const params = new URLSearchParams({ draft: match[2] ?? "legacy" });
      if (match[1] !== "new") params.set("copy", match[1]);
      const queues = draft.stages
        ? draft.workflow.map(stage => stage.queueCode)
        : draft.routes.filter(route => route.active).map(route => route.queueId);
      return [{
        key, query: params.toString(), step: draft.step, updated: draft.updated ?? 0,
        name: draft.info.name.trim() || "Без названия", directionId: draft.info.directionId,
        queues, stages: draft.stages, byDepartment: draft.stages && draft.workflow[0]?.routeByDepartment,
      }];
    }).sort((a, b) => b.updated - a.updated);
  } catch {
    return [];
  }
}

export function readServiceDraft(key: string | undefined, steps: number) {
  if (!key) return;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    const draft = draftSchema.parse(JSON.parse(raw));
    for (const { settings } of draft.fields) {
      if (settings.case === "attachment") settings.value.maxFileSizeBytes = BigInt(maxTaskAttachmentBytes);
    }
    if (draft.step < steps) return draft;
  } catch {
    // A blocked store or an outdated draft must not prevent creating a service.
  }
}

export function useSaveServiceDraft(key: string | undefined, draft: Draft) {
  const stopped = useRef(false);
  const initial = useRef(draft);
  useEffect(() => {
    if (!key || stopped.current || initial.current === draft) return;
    try {
      const value = {
        ...draft,
        updated: Date.now(),
        basic: toJson(TaskBasicFieldsSchema, draft.basic),
        fields: draft.fields.map(field => toJson(FormFieldSchema, field)),
        workflow: draft.workflow.map(stage => toJson(WorkflowStageSchema, stage)),
      };
      sessionStorage.setItem(key, JSON.stringify(value, (_, v) => typeof v === "bigint" ? String(v) : v));
    } catch {
      toast.error("Не удалось сохранить черновик. Не обновляйте страницу до создания услуги.", { id: key });
    }
  }, [key, draft]);

  return () => {
    stopped.current = true;
    if (!key) return;
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Storage can be disabled by the browser.
    }
  };
}
