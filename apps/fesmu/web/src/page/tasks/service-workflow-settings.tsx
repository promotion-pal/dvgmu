import { Code, ConnectError } from "@connectrpc/connect";
import { UserStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import type { Status } from "@fesmu/contract/tasks/entity/status_pb";
import { useCallback, useId, useState, type ReactNode } from "react";
import { taskCallOptions, taskServiceSettings } from "@/features/tasks/api";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { DictionaryData, dictionaryCard, selectClass } from "./dictionary-shared";
import { availableStatuses } from "./service-transition-settings";
import { StatusSelect } from "./service-transitions";
import { useAccessDirectory } from "./use-access-directory";

const labelClass = "grid min-w-0 gap-1.5 text-sm font-medium";
const units = [
  { value: 1, label: "Минуты" },
  { value: 60, label: "Часы" },
  { value: 1440, label: "Дни" },
];
const maxMinutes = 2147483647;
const api = taskServiceSettings;

export function ServiceWorkflowSettings({ serviceId, statuses }: { serviceId: bigint; statuses: Status[] }) {
  const load = useCallback(async (signal: AbortSignal) => {
    const options = { ...taskCallOptions, signal };
    const request = { serviceId };
    const [clarification, review, dispute, sla] = await Promise.all([
      api.getClarificationTransition(request, options),
      api.getResultReviewSettings(request, options),
      api.getResultDisputeSettings(request, options),
      api.getServiceSla(request, options),
    ]);
    return { clarification: clarification.transition, review: review.settings, dispute: dispute.settings, sla };
  }, [serviceId]);

  return (
    <DictionaryData load={load}>
      {(data) => <WorkflowForms data={data} serviceId={serviceId} statuses={availableStatuses(statuses, false)} />}
    </DictionaryData>
  );
}

type WorkflowSettings = {
  clarification?: { fromStatusId: bigint; waitingStatusId: bigint };
  review?: { waitingStatusId: bigint; reviewTimeoutMinutes: number; reviewerUuid: string };
  dispute?: { returnStatusId: bigint; disputeTimeoutMinutes: number };
  sla: { completionMinutes: number; warningHours?: number; notifyOverdue: boolean };
};

function WorkflowForms({ data, serviceId, statuses }: { data: WorkflowSettings; serviceId: bigint; statuses: Status[] }) {
  const [clarification, setClarification] = useState(data.clarification);
  const [review, setReview] = useState(data.review);
  const [dispute, setDispute] = useState(data.dispute);
  const [sla, setSla] = useState(data.sla);
  const request = { serviceId };
  const [inherit,setInherit] = useState((sla.warningHours ?? -1)<0);

  return (
    <>
      <SettingsForm
        title="Уточнение заявки"
        canDisable={Boolean(clarification)}
        disabledLabel="Отключить уточнение"
        onDisable={async () => {
          await api.updateClarificationTransition(request, taskCallOptions);
          setClarification(undefined);
        }}
        onSave={async (form) => {
          const fromStatusId = readStatus(form, "fromStatusId", statuses);
          const waitingStatusId = readStatus(form, "waitingStatusId", statuses);
          if (fromStatusId === waitingStatusId) throw new Error("Выберите два разных статуса.");
          const { transition } = await api.updateClarificationTransition(
            { ...request, transition: { fromStatusId, waitingStatusId } }, taskCallOptions,
          );
          setClarification(transition);
        }}
      >
        <WorkflowStatus label="Исходный статус" name="fromStatusId" value={clarification?.fromStatusId} statuses={statuses} />
        <WorkflowStatus label="Статус ожидания ответа" name="waitingStatusId" value={clarification?.waitingStatusId} statuses={statuses} />
      </SettingsForm>
      <SettingsForm
        title="Ручная проверка результата"
        canDisable={Boolean(review)}
        disabledLabel="Отключить проверку"
        onDisable={async () => {
          await api.updateResultReviewSettings(request, taskCallOptions);
          setReview(undefined);
        }}
        onSave={async (form) => {
          const waitingStatusId = readStatus(form, "waitingStatusId", statuses);
          const reviewTimeoutMinutes = readMinutes(form);
          const reviewerUuid = String(form.get("reviewerUuid") ?? "");
          const { settings } = await api.updateResultReviewSettings(
            { ...request, settings: { waitingStatusId, reviewTimeoutMinutes, reviewerUuid } }, taskCallOptions,
          );
          setReview(settings);
        }}
      >
        <WorkflowStatus label="Статус ожидания проверки" name="waitingStatusId" value={review?.waitingStatusId} statuses={statuses} />
        <DurationFields label="Срок проверки" minutes={review?.reviewTimeoutMinutes} />
        <ReviewerSelect initialUuid={review?.reviewerUuid ?? ""} />
      </SettingsForm>
      {(!review || dispute) && (
        <SettingsForm
          title="Оспаривание после прямого завершения"
          canDisable={Boolean(dispute)}
          disabledLabel="Отключить оспаривание"
          onDisable={async () => {
            await api.updateResultDisputeSettings(request, taskCallOptions);
            setDispute(undefined);
          }}
          onSave={async (form) => {
            const returnStatusId = readStatus(form, "returnStatusId", statuses);
            const disputeTimeoutMinutes = readMinutes(form);
            const { settings } = await api.updateResultDisputeSettings(
              { ...request, settings: { returnStatusId, disputeTimeoutMinutes } }, taskCallOptions,
            );
            setDispute(settings);
          }}
        >
          <WorkflowStatus label="Статус после оспаривания" name="returnStatusId" value={dispute?.returnStatusId} statuses={statuses} />
          <DurationFields label="Срок оспаривания" minutes={dispute?.disputeTimeoutMinutes} />
        </SettingsForm>
      )}
      <div id="task-service-deadline">
      <SettingsForm
        title="Срок выполнения заявки (SLA)"
        onSave={async (form) => {
          const completionMinutes = readMinutes(form, 0);
          const warningHours = inherit ? -1 : Number(form.get("hours"));
          setSla(await api.updateServiceSla({ ...request, completionMinutes,warningHours,notifyOverdue:form.has("overdue") }, taskCallOptions));
        }}
      >
        <DurationFields label="Срок выполнения" minutes={sla.completionMinutes} min={0} />
        <p className="text-sm text-muted-foreground">0 отключает срок для новых заявок.</p>
        <section id="task-service-alerts" className="grid gap-3 border-t pt-3">
          <h3 className="font-semibold">Уведомления исполнителю</h3>
          <label className="flex items-center gap-2"><input type="checkbox" checked={inherit} onChange={e=>setInherit(e.target.checked)} />Использовать общие настройки портала</label>
          {!inherit && <>
            <label className={labelClass}>Предупредить за сколько часов до срока (0 — отключить)
              <Input type="number" min={0} max={8760} required name="hours" defaultValue={Math.max(0,sla.warningHours ?? 0)} />
            </label>
            <label className="flex items-center gap-2"><input type="checkbox" name="overdue" defaultChecked={sla.notifyOverdue} />Уведомить о просрочке</label>
          </>}
          <p className="text-sm text-muted-foreground">Применяется при новых событиях для назначенных заявок со сроком, кроме конфиденциальных обращений и справок с отдельным порядком выдачи. Обязательные уведомления не меняются.</p>
        </section>
      </SettingsForm>
      </div>
    </>
  );
}

function SettingsForm({ title, children, canDisable, disabledLabel, onDisable, onSave }: {
  title: string;
  children: ReactNode;
  canDisable?: boolean;
  disabledLabel?: string;
  onDisable?: () => Promise<void>;
  onSave: (form: FormData) => Promise<void>;
}) {
  const heading = useId();
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>();
  const [revision, setRevision] = useState(0);

  async function save(change: () => Promise<void>, message: string) {
    if (pending) return;
    setPending(true);
    setFeedback(undefined);
    try {
      await change();
      setRevision((value) => value + 1);
      setFeedback({ error: false, message });
    } catch (cause) {
      const rpc = ConnectError.from(cause);
      const detail = cause instanceof ConnectError
        ? rpc.code === Code.InvalidArgument || rpc.code === Code.FailedPrecondition ? rpc.rawMessage : ""
        : cause instanceof Error ? cause.message : "";
      setFeedback({ error: true, message: detail || "Не удалось сохранить настройки." });
    } finally {
      setPending(false);
    }
  }

  return (
    <section className={`${dictionaryCard} space-y-3`} aria-labelledby={heading}>
      <h2 className="text-lg font-semibold" id={heading}>{title}</h2>
      <form aria-labelledby={heading} onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void save(() => onSave(form), "Настройки сохранены.");
      }}>
        <fieldset key={revision} disabled={pending} className="grid gap-3">
          {children}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm">Сохранить настройки</Button>
            {canDisable && onDisable && (
              <Button type="button" size="sm" variant="outline" onClick={() => void save(onDisable, "Настройка отключена.")}>
                {disabledLabel}
              </Button>
            )}
          </div>
        </fieldset>
      </form>
      {feedback && (
        <p role={feedback.error ? "alert" : "status"} className={`text-sm ${feedback.error ? "text-destructive" : "text-muted-foreground"}`}>
          {feedback.message}
        </p>
      )}
    </section>
  );
}

function WorkflowStatus({ name, label, value, statuses }: {
  name: string;
  label: string;
  value?: bigint;
  statuses: Status[];
}) {
  const [selected, setSelected] = useState(value ?? 0n);
  return (
    <>
      <StatusSelect label={label} statuses={statuses} value={selected} onChange={setSelected} />
      <input type="hidden" name={name} value={String(selected)} />
    </>
  );
}

function readStatus(form: FormData, name: string, statuses: Status[]) {
  const id = BigInt(String(form.get(name)));
  if (!statuses.some((status) => status.id === id)) throw new Error("Выберите активный статус.");
  return id;
}

function DurationFields({ label, minutes, min = 1 }: { label: string; minutes?: number; min?: number }) {
  const defaultUnit = [...units].reverse().find(({ value }) => minutes && minutes % value === 0)?.value ?? 1;
  const [unit, setUnit] = useState(defaultUnit);
  return (
    <div className="grid gap-3 @min-[45rem]/page:grid-cols-2">
      <label className={labelClass}>
        {label}
        <Input name="duration" type="number" defaultValue={minutes === undefined ? "" : minutes / defaultUnit} min={min} max={Math.floor(maxMinutes / unit)} step={1} required />
      </label>
      <label className={labelClass}>
        Единица срока
        <select name="unit" className={selectClass} value={unit} onChange={({ target }) => setUnit(Number(target.value))}>
          {units.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
    </div>
  );
}

function readMinutes(form: FormData, min = 1) {
  const minutes = Number(form.get("duration")) * Number(form.get("unit"));
  if (!Number.isInteger(minutes) || minutes < min || minutes > maxMinutes) throw new Error("Укажите допустимый срок.");
  return minutes;
}

function ReviewerSelect({ initialUuid }: { initialUuid: string }) {
  const { directory, directoryError, retryDirectory } = useAccessDirectory();
  const [selected, setSelected] = useState(initialUuid);
  const [query, setQuery] = useState("");
  const term = query.trim().toLocaleLowerCase("ru");
  const users = (directory ?? [])
    .filter(({ uuid, status }) => uuid && status === UserStatus.ACTIVE)
    .map((user) => ({ uuid: user.uuid, name: [user.lastName, user.firstName, user.patronymic].filter(Boolean).join(" ") || user.uuid }))
    .filter(({ uuid, name }) => uuid === selected || `${name} ${uuid}`.toLocaleLowerCase("ru").includes(term))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  return (
    <>
      <label className={labelClass}>
        Поиск проверяющего
        <Input type="search" value={query} onChange={({ target }) => setQuery(target.value)} placeholder="ФИО или UUID" disabled={!directory} />
      </label>
      <label className={labelClass}>
        Проверяющий
        <select name="reviewerUuid" className={selectClass} value={selected} onChange={({ target }) => setSelected(target.value)}>
          <option value="">Автор заявки</option>
          {selected && !users.some(({ uuid }) => uuid === selected) && <option value={selected}>{selected}</option>}
          {users.map(({ uuid, name }) => <option key={uuid} value={uuid}>{name} · {uuid}</option>)}
        </select>
      </label>
      {!directory && !directoryError && <p role="status" className="text-sm text-muted-foreground">Загружаем пользователей…</p>}
      {directoryError && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">Не удалось загрузить пользователей.</p>
          <Button type="button" size="sm" variant="outline" onClick={retryDirectory}>Повторить</Button>
        </div>
      )}
    </>
  );
}
