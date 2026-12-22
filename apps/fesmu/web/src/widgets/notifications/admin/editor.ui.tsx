import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { create } from "@bufbuild/protobuf";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Eye, Mail, Send } from "lucide-react";
import { AudienceSchema } from "@fesmu/contract/notification/service/center.service_pb";
import type { Campaign, Preview } from "@fesmu/contract/notification/service/center.service_pb";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";
import { campaigns } from "./admin.api";
import { useAdminAction } from "./admin.fn";
import { announcementSchema, localMinute } from "./admin.schema";
import type { Announcement } from "./admin.schema";
import { dateLabel, hasAudience, personName, seconds } from "./admin.utils";
import { AudiencePicker } from "./audience.ui";
import { AudienceSummary, BackToJournal } from "./controls.ui";

const formDate = (at?: bigint) => at ? localMinute(new Date(Number(at) * 1000)) : "";

function initialValues(item?: Campaign, correction?: boolean): Announcement {
  const content = item?.content;
  return {
    title: content?.title ?? "",
    body: content?.body ?? "",
    important: content?.important ?? false,
    requireAck: content?.requireAck ?? false,
    actionUrl: content?.actionPath ?? "",
    actionLabel: content?.actionLabel ?? "",
    scheduled: correction ? "" : formDate(item?.scheduledAt),
    due: correction ? "" : formDate(content?.dueAt),
    expires: correction ? "" : formDate(content?.expiresAt),
  };
}

const times = [
  ["scheduled", "Отправить позже"],
  ["due", "Срок ответа"],
  ["expires", "Действует до"],
] as const;

export function CampaignEditor({ item, correction, global }: { item?: Campaign; correction?: boolean; global: boolean }) {
  const navigate = useNavigate();
  const [draft, setDraft] = useState(correction ? undefined : item);
  const [audience, setAudience] = useState(item?.audience ?? create(AudienceSchema));
  const [people, setPeople] = useState(item?.selectedPeople ?? []);
  const [preview, setPreview] = useState<Preview>();
  const [audienceError, setAudienceError] = useState(false);
  const [scheduledAt, setScheduledAt] = useState(0n);
  const { busy, error, run } = useAdminAction();
  const heading = useRef<HTMLHeadingElement>(null);
  const audienceHeading = useRef<HTMLDivElement>(null);
  const { register, handleSubmit, setError, formState: { errors } } = useForm<Announcement>({
    defaultValues: initialValues(item, correction), resolver: zodResolver(announcementSchema),
  });

  useEffect(() => {
    heading.current?.focus();
  }, [preview]);

  const save = (review: boolean) => handleSubmit(async (form) => {
    if (review && !form.body) {
      setError("body", { message: "Добавьте текст объявления." }, { shouldFocus: true });
      return;
    }
    if (review && !hasAudience(audience)) {
      setAudienceError(true);
      audienceHeading.current?.focus();
      return;
    }
    await run(async () => {
      const saved = await campaigns.saveDraft({
        id: draft?.id, version: draft?.version, status: draft?.status,
        correctionOf: correction ? item?.id : draft?.correctionOf,
        audience,
        content: {
          category: "announcements", title: form.title, body: form.body,
          important: form.important || form.requireAck, requireAck: form.requireAck,
          actionPath: form.actionUrl, actionLabel: form.actionLabel,
          dueAt: seconds(form.due), expiresAt: seconds(form.expires),
        },
      });
      setDraft(saved);
      if (!review) {
        navigate(`?campaign=${saved.id}`, { replace: true });
        return;
      }
      setScheduledAt(seconds(form.scheduled));
      setPreview(await campaigns.previewCampaign({ id: saved.id, version: saved.version }));
    });
  });
  const field = (name: keyof Announcement) => ({
    ...register(name),
    "aria-invalid": !!errors[name],
    "aria-describedby": errors[name] ? `announcement-${name}` : undefined,
  });
  const issue = (name: keyof Announcement) => errors[name] && (
    <span role="alert" className="text-sm text-destructive" id={`announcement-${name}`}>{errors[name]?.message}</span>
  );

  const launch = () => run(async () => {
    if (!draft || !preview) return;
    const sent = await campaigns.launchCampaign({
      id: draft.id, version: draft.version, token: preview.token, scheduledAt,
    });
    navigate(`?campaign=${sent.id}`, { replace: true });
  });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-2xl font-medium" tabIndex={-1} ref={heading}>
          {preview ? "Проверьте рассылку" : correction ? `Исправление к №${item?.id}` : draft ? `Рассылка №${draft.id}` : "Новая рассылка"}
        </h2>
        <BackToJournal />
      </div>
      {preview && draft ? (
        <div className="grid gap-4" aria-busy={busy}>
          <div className="grid gap-2 rounded-[1.25rem] bg-muted p-4">
            <h3 className="text-lg font-medium">Получатели · {preview.recipientCount}</h3>
            <p>Отправка · {scheduledAt ? dateLabel(scheduledAt) : "сразу после подтверждения"}</p>
            <AudienceSummary audience={audience} people={people} />
            <p className="text-sm text-muted-foreground">
              {preview.sample.map(personName).join(", ")}{preview.recipientCount > preview.sample.length && " и другие"}
            </p>
            <p className="text-sm">Список зафиксирован. Перед отправкой сервис исключит тех, кто выбыл из аудитории.</p>
          </div>
          <div className="grid items-start gap-4 @min-[45rem]:grid-cols-2">
            {draft.content && <AnnouncementCard item={draft} />}
            <div className="grid gap-2 rounded-[1.25rem] border p-4">
              <h3 className="flex items-center gap-2 text-lg font-medium"><Mail className="size-5 shrink-0" /> Письмо</h3>
              <p className="font-medium">{preview.emailSubject}</p>
              <p className="whitespace-pre-wrap">{preview.emailBody}</p>
              <p className="text-sm text-muted-foreground">Письмо получат только подписавшиеся на объявления.</p>
            </div>
          </div>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy || !preview.recipientCount} onClick={launch}>
              <Send /> {scheduledAt ? "Запланировать рассылку" : "Отправить сейчас"}
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setPreview(undefined)}>
              <ArrowLeft /> Изменить
            </Button>
          </div>
        </div>
      ) : (
        <form noValidate onSubmit={(event) => save(true)(event)} aria-busy={busy}>
          <fieldset disabled={busy} className="grid min-w-0 gap-4">
            {draft?.status === "scheduled" &&
              <p className="text-warning">При сохранении или предпросмотре рассылка вернётся в черновики. Подтвердите время отправки заново.</p>}
            {correction &&
              <p className="text-muted-foreground">Исправление придёт отдельным сообщением. Проверьте получателей и необходимость повторного ознакомления.</p>}
            <div className="grid items-start gap-4 @min-[45rem]:grid-cols-2">
              <div className="grid min-w-0 gap-4">
                <label className="grid gap-1">
                  Заголовок · обязательно
                  <Input {...field("title")} required maxLength={160} />
                  {issue("title")}
                </label>
                <label className="grid min-w-0 grid-cols-1 gap-1">
                  Текст · обязателен для отправки
                  <Textarea {...field("body")} maxLength={8000} className="min-h-36 min-w-0 resize-y" />
                  {issue("body")}
                </label>
                <div>
                  <label className="flex min-h-11 items-center gap-3">
                    <input type="checkbox" className="size-5 shrink-0 accent-primary" {...field("important")} />
                    Отметить как важное
                  </label>
                  <label className="flex min-h-11 items-center gap-3">
                    <input type="checkbox" className="size-5 shrink-0 accent-primary" {...field("requireAck")} />
                    Запросить обязательное ознакомление
                  </label>
                  <p className="text-sm text-muted-foreground">При запросе ознакомления объявление станет важным. Вы увидите, кто подтвердил ознакомление.</p>
                </div>
                <label className="grid gap-1">
                  Ссылка внутри портала
                  <Input {...field("actionUrl")} maxLength={1024} placeholder="/lk/my/certificate" />
                  {issue("actionUrl")}
                </label>
                <label className="grid gap-1">
                  Подпись кнопки перехода
                  <Input {...field("actionLabel")} maxLength={64} placeholder="Открыть раздел" />
                  {issue("actionLabel")}
                </label>
              </div>
              <div ref={audienceHeading} tabIndex={-1} className="min-w-0 rounded-[1.25rem] bg-muted p-4">
                {audienceError && <p role="alert" className="text-destructive">Выберите получателей.</p>}
                <AudiencePicker global={global} audience={audience} people={people} change={(next, names) => {
                  setAudience(next);
                  setPeople(names);
                  setAudienceError(false);
                }} />
              </div>
            </div>
            <div className="grid gap-1">
              <h3 className="text-lg font-medium">Сроки</h3>
              <p className="text-sm text-muted-foreground">
                Местное время устройства. Оставьте поля пустыми для отправки сразу без ограничения срока.
                Время отправки применяется при подтверждении.
              </p>
            </div>
            <div className="grid items-start gap-4 @min-[45rem]:grid-cols-2 @min-[56rem]:grid-cols-3">
              {times.map(([key, label]) => (
                <label key={key} className="grid min-w-0 grid-cols-1 gap-1">
                  {label}
                  <Input type="datetime-local" {...field(key)} />
                  {issue(key)}
                </label>
              ))}
            </div>
            {error && <p role="alert" className="text-destructive">{error}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit"><Eye /> Предпросмотр</Button>
              <Button type="button" variant="outline" onClick={(event) => save(false)(event)}>Сохранить черновик</Button>
              {busy && <span role="status">Сохраняем…</span>}
            </div>
          </fieldset>
        </form>
      )}
    </>
  );
}

export function AnnouncementCard({ item }: { item: Campaign }) {
  const { content } = item;
  if (!content) return null;
  return (
    <article className="grid min-w-0 gap-2 rounded-[1.25rem] border p-4">
      <p className="text-sm text-muted-foreground">
        Портал · Объявления
        {item.correctionOf > 0n && ` · Исправление к №${item.correctionOf}`}
        {content.important && <strong className="text-warning"> · Важное</strong>}
      </p>
      <h3 className="text-xl font-medium">{content.title}</h3>
      <p className="whitespace-pre-wrap">{content.body || "Текст пока не добавлен."}</p>
      {content.requireAck && <p className="font-medium text-brand">Требует ознакомления</p>}
      {content.dueAt > 0n && <p>Срок ответа · {dateLabel(content.dueAt)}</p>}
      {content.expiresAt > 0n && <p>Действует до {dateLabel(content.expiresAt)}</p>}
      {content.actionPath && <p className="text-sm text-brand">{content.actionLabel} → {content.actionPath}</p>}
    </article>
  );
}
