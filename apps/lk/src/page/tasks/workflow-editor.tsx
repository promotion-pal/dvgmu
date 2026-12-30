import { bookingFields, bookingProblem, usesBooking } from "./booking-mapping";
import { Link } from "react-router";
import { StageExecutors } from "./stage-executors";
import { newCode } from "./service-code";
import { TaskToggleRow } from "@/features/tasks/task-toggle-row";
import { clone, create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import type { Queue } from "@fesmu/contract/tasks/entity/queue_pb";
import type { Status } from "@fesmu/contract/tasks/entity/status_pb";
import { FormFieldType, type FormField } from "@fesmu/contract/tasks/entity/service_form_pb";
import {
  WorkflowStageSchema, WorkflowActionSchema, WorkflowFieldTransitionSchema,
  type WorkflowStage, type WorkflowAction,
} from "@fesmu/contract/tasks/service/service_routes_service_pb";
import { useCallback, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { taskCallOptions, taskServiceRoutes } from "@/features/tasks/api";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { DictionaryData, dictionaryCard, selectClass } from "./dictionary-shared";
import { availableStatuses } from "./service-transition-settings";

import { useGroupDirectory } from "./use-group-directory";
import { executorName, useAccessDirectory } from "./use-access-directory";

type Props = { defaultQueue?: string; directions: {id: bigint; name:string; active?:boolean}[]; directionId: bigint; serviceId: bigint; queues: Queue[]; statuses: Status[]; fields: FormField[] };
type Config = { version: bigint; stages: WorkflowStage[] };
type Transition = WorkflowAction["transition"];
function StageQueue({ directions, queues, directionId, stage, change }: Pick<Props, "directions" | "queues" | "directionId"> & {
  stage: WorkflowStage;
  change: (code: string) => void;
}) {
  const [pending, setPending] = useState<bigint>();
  const current = queues.find(q => q.code === stage.queueCode);
  const owner = current?.directionId || pending || directionId;
  const enabled = directions.some(d => d.active && d.id === owner);
  const available = queues.filter(q => enabled && q.active && q.directionId === owner);
  const restricted = !!(stage.executorUuids.length || stage.executorGroupIds.length);
  return <>
    <label>Направление этапа
      <select className={selectClass} required value={String(owner)} disabled={restricted && enabled && !!current?.directionId}
        onChange={e => { setPending(BigInt(e.target.value)); change(""); }}>
        <option value="">Выберите направление</option>
        {!enabled && <option disabled value={String(owner)}>Направление недоступно</option>}
        {directions.filter(d => d.active).map(d => <option key={String(d.id)} value={String(d.id)}>{d.name}</option>)}
      </select>
      {restricted && enabled && !!current?.directionId && <span className="block text-sm text-muted-foreground">
        Чтобы сменить направление, в разделе «Исполнители этапа» разрешите назначать всех исполнителей направления.
      </span>}
    </label>
    <label>Очередь
      <select required className={selectClass} value={available.some(q => q.code === stage.queueCode) ? stage.queueCode : ""}
        onChange={e => change(e.target.value)}>
        <option value="">{available.length ? "Выберите очередь" : "Нет активных очередей"}</option>
        {available.map(q => <option key={q.code} value={q.code}>{q.name}</option>)}
      </select>
    </label>
  </>;
}

const grid = "grid min-w-0 gap-3 @min-[45rem]/page:grid-cols-2";
const codePattern = "[a-z0-9][a-z0-9_\\-]{0,63}";

export function WorkflowEditor(props: Props) {
  const [revision, reset] = useState(0);
  const { serviceId } = props;
  const load = useCallback((signal: AbortSignal) =>
    taskServiceRoutes.getServiceWorkflow({ serviceId }, { ...taskCallOptions, signal }), [serviceId]);
  return <section className={dictionaryCard + " space-y-3"}>
    <h2 className="text-xl font-semibold">Этапы и действия</h2>
    <p className="text-sm text-muted-foreground">По умолчанию заявка поступает на первый этап. Изменения действуют только для новых заявок. Сначала сохраните поля формы в настройках услуги.</p>
    <DictionaryData key={revision} load={load}>
      {data => <Editor {...props} initial={data} reload={() => reset(revision + 1)} />}
    </DictionaryData>
  </section>;
}

type DraftProps = Omit<Props, "serviceId"> & { stages: WorkflowStage[]; onChange: (stages: WorkflowStage[]) => void };

export function WorkflowDraft({stages,onChange,...props}:DraftProps){
  return <Editor {...props} serviceId={0n} initial={{version:0n,stages}} onDraft={onChange}/>;
}

function Editor({ defaultQueue, directions, directionId, serviceId, queues, statuses, fields, initial, reload, onDraft }: Props & { initial: Config; reload?: () => void; onDraft?: DraftProps["onChange"] }) {
  const [stored, setConfig] = useState<Config>(initial);
  const config = onDraft ? initial : stored;
  const { stages, version } = config;
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const choices = fields.filter(f => f.type === FormFieldType.SINGLE_CHOICE && f.settings.case === "choice");
  const entry = stages[0]?.entryByField;
  const booking = bookingFields(fields);
  const previousQueue = useRef<string>("");
  const entryField = choices.find(f => f.required && f.code === entry?.fieldCode);
  const options = entryField?.settings.case === "choice" ? entryField.settings.value.options : [];
  const access = useGroupDirectory();
  const directory = useAccessDirectory();
  function edit(change: (draft: WorkflowStage[]) => void) {
    const draft = stages.map(stage => clone(WorkflowStageSchema, stage));
    const first = draft[0];
    change(draft);
    if (first?.entryByField && draft.length && draft[0] !== first) {
      draft[0].entryByField = first.entryByField;
      first.entryByField = undefined;
    }
    if (onDraft) onDraft(draft);
    else setConfig({ version, stages: draft });
    if (!conflict) setError("");
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || conflict) return;
    const problem = bookingProblem(fields, stages);
    if (problem) return setError(problem);
    if (new Set(stages.map(s => s.code)).size !== stages.length) return setError("Коды этапов должны быть уникальными.");
    if (entry && (!options.length || Object.keys(entry.nextStageByValue).length !== options.length ||
      options.some(o => !stages.some(s => s.code && s.code === entry.nextStageByValue[o.code])))) {
      return setError("Проверьте поле и укажите начальный этап для каждого варианта.");
    }
    for (const stage of stages) {
      if (!stage.actions.length) return setError("Добавьте действие для этапа «" + stage.name + "».");
      if (new Set(stage.actions.map(a => a.code)).size !== stage.actions.length) return setError("На одном этапе коды действий должны различаться.");
      for (const { transition: t } of stage.actions) {
        if (t.case === "fieldTransition") {
          const field = choices.find(f => f.code === t.value.fieldCode);
          const options = field?.settings.case === "choice" ? field.settings.value.options : [];
          const keys = Object.keys(t.value.nextStageByValue);
          if (!keys.length || keys.some(k => !options.some(o => o.code === k) || !stages.some(s => s.code === t.value.nextStageByValue[k]))) return setError("Проверьте варианты поля и задайте хотя бы один переход.");
        }
      }
    }
    if (!stages.length && !window.confirm("Отключить этапы для новых заявок?")) return;
    setBusy(true);
    setError("");
    try {
      const updated = await taskServiceRoutes.updateServiceWorkflow({ serviceId, expectedVersion: version, stages }, taskCallOptions);
      setConfig(updated);
      setSaved(updated);
      toast.success("Маршрут сохранён");
    } catch (cause) {
      const rpc = ConnectError.from(cause);
      const stale = rpc.code === Code.Aborted;
      setConflict(stale);
      setError(stale ? "Маршрут уже изменён. Загрузите свежую версию и повторите правки." : rpc.rawMessage || "Не удалось сохранить маршрут.");
    } finally { setBusy(false); }
  }
  function statusOptions(terminal: boolean, except?: bigint) {
    return availableStatuses(statuses, terminal).filter(s => s.id !== except).map(s =>
      <option key={String(s.id)} value={String(s.id)}>{s.name}</option>);
  }
  function destination(label: string, value: string, change: (code: string) => void, optional = false) {
    return <label key={label}>{label}
      <select className={selectClass} required={!optional} value={value} onChange={e => change(e.target.value)}>
        <option value="">{optional ? "Без перехода" : "Выберите этап"}</option>
        {stages.map((s, i) => s.code && <option key={i} value={s.code}>{onDraft ? s.name || "Этап " + (i + 1) : s.name + " (" + s.code + ")"}</option>)}
      </select>
    </label>;
  }
  const stageList = useRef<HTMLFieldSetElement>(null);
  useLayoutEffect(() => {
    const header = document.querySelector<HTMLElement>(".portal-header");
    const list = stageList.current;
    if (!header || !list) return;
    const measure = () => {
      const offset = getComputedStyle(header).position === "sticky" ? header.offsetHeight : 0;
      list.style.setProperty("--stage-top", offset + "px");
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  function toggleAll(open: boolean) {
    stageList.current?.querySelectorAll<HTMLDetailsElement>("details[data-stage]").forEach(panel => {
      panel.open = open;
    });
  }
  function showMissingActions() {
    stageList.current?.querySelectorAll<HTMLDetailsElement>("details[data-missing-action]").forEach(panel => {
      panel.open = true;
    });
  }
  const content = <>
    <fieldset ref={stageList} disabled={busy || conflict} className="grid min-w-0 gap-3">
      {!stages.length && <p>{onDraft ? "Добавьте этапы, выберите очередь для каждого и укажите, что происходит после каждого действия." : "Без этапов используются обычные правила услуги."}</p>}
      {stages.length > 0 && !stages[0].routeByDepartment && (entry || choices.some(f => f.required)) && <div className={grid}>
        <label>Начальный этап при подаче
          <select className={selectClass} value={entry?.fieldCode ?? ""} onChange={e => edit(d => {
            d[0].entryByField = e.target.value ? create(WorkflowFieldTransitionSchema, { fieldCode: e.target.value }) : undefined;
          })}>
            <option value="">Первый этап списка</option>
            {choices.filter(f => f.required).map(f => <option key={f.code} value={f.code}>По полю «{f.name}»</option>)}
          </select>
        </label>
        {entry && options.map(o => destination(o.name, entry.nextStageByValue[o.code] ?? "",
          code => edit(d => d[0].entryByField!.nextStageByValue[o.code] = code)))}
      </div>}
      {stages.length > 1 && (
        <div className="flex flex-wrap justify-end gap-1">
          <Button type="button" size="sm" variant="ghost" onClick={() => toggleAll(false)}>Свернуть все</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => toggleAll(true)}>Развернуть все</Button>
        </div>
      )}
      {stages.map((stage, i) => {
        const owner = stage.routeByDepartment ? directionId : queues.find(q => q.code === stage.queueCode)?.directionId;
        const update = (fn: (s: WorkflowStage) => void) => edit(d => fn(d[i]));
        const assigned = [...stage.executorUuids, ...stage.executorGroupIds.map(id => "group:" + id)];
        const summary = assigned.length
          ? assigned.map(key => executorName(key, directory.users, access.groups)).join(", ")
          : owner ? "Все исполнители направления" : "Очередь не выбрана";
        return <section key={onDraft ? stage.code : i} className="min-w-0">
          <details data-stage="" data-missing-action={!stage.actions.length || undefined} open className="group/stage min-w-0 rounded-2xl border bg-muted/30"
            onInvalidCapture={event => { event.currentTarget.open = true; }}>
            <summary
              className="portal-action-row cursor-pointer rounded-2xl py-3 ps-4 group-open/stage:sticky! group-open/stage:top-[var(--stage-top,0px)] group-open/stage:z-[5] group-open/stage:rounded-b-none group-open/stage:bg-background group-open/stage:shadow-sm"
              onClick={event => {
                const summary = event.currentTarget;
                const panel = summary.closest("details");
                if (!panel?.open || panel.getBoundingClientRect().top >= summary.getBoundingClientRect().top - 1) return;
                // Keep the collapsed stage in view when its long body disappears.
                requestAnimationFrame(() => {
                  if (panel.isConnected && !panel.open) panel.scrollIntoView({ block: "start", behavior: "instant" });
                });
              }}
            >
              <h3 className="min-w-0 wrap-anywhere">
                <span className="block text-sm font-medium text-muted-foreground">Этап {i + 1}{!i && !entry && " · Начальный"}</span>
                <span className="block text-base font-semibold group-open/stage:line-clamp-2">{stage.name.trim() || "Новый этап"}</span>
                <span className="block text-sm font-normal text-muted-foreground group-open/stage:hidden">{summary}</span>
              </h3>
            </summary>
            <div className="grid min-w-0 gap-3 border-t p-3">
          <div className={grid}>
            <label className={onDraft ? "@min-[45rem]/page:col-span-2" : undefined}>Название этапа<Input required pattern=".*\S.*" value={stage.name} onChange={e => update(s => s.name = e.target.value)} /></label>
            {!onDraft && <label>Код этапа<Input required pattern={codePattern} placeholder="dean_review" value={stage.code} onChange={e => update(s => s.code = e.target.value)} /></label>}
            {i === 0 && !entry && (
              <div className="col-span-full grid gap-1">
                <TaskToggleRow>
                  <input type="checkbox" checked={stage.routeByDepartment}
                    disabled={!!assigned.length && owner !== directionId}
                    onChange={e => update(s => {
                      if (e.target.checked) previousQueue.current = s.queueCode;
                      s.routeByDepartment = e.target.checked;
                      s.queueCode = e.target.checked ? "" : previousQueue.current;
                    })} />
                  Определять очередь по подразделению заявителя
                </TaskToggleRow>
                {!!assigned.length && owner !== directionId && <p className="text-sm text-muted-foreground">
                  Чтобы включить выбор по подразделению, сначала снимите ограничения исполнителей другого направления.
                </p>}
                {stage.routeByDepartment && <p className="text-sm text-muted-foreground">
                  Подразделение берём из MDM. Если оно не определено или нет правила, заявка попадёт в общую очередь.
                  {onDraft ? " Настройте правила под списком этапов." : <>
                    {" "}{defaultQueue ? "Общая очередь — «" + defaultQueue + "». " : "Общая очередь не выбрана. "}
                    <Link className="text-primary underline" to="?edit=routes" target="_blank" rel="noopener">Настроить очереди в новой вкладке</Link>
                  </>}
                </p>}
              </div>
            )}
            {!stage.routeByDepartment && <StageQueue directions={directions} queues={queues} directionId={directionId} stage={stage}
              change={code => update(s => s.queueCode = code)} />}
            <label>Статус этапа<select required className={selectClass} value={String(stage.statusId)} onChange={e => update(s => s.statusId = BigInt(e.target.value))}>
              <option value="">Выберите статус</option>{statusOptions(false)}
            </select></label>
          </div>
          <TaskToggleRow>
            <input type="checkbox" checked={stage.reportRequired} onChange={e => update(s => s.reportRequired = e.target.checked)} />
            {" "}Ждать обязательный отчёт от автора
          </TaskToggleRow>
          <StageExecutors stage={stage} owner={owner} access={access} directory={directory}
            onChange={(users, groups) => update(s => {
              s.executorUuids = users;
              s.executorGroupIds = groups;
            })} />
          {stage.actions.map((action, j) => {
            const change = (fn: (a: WorkflowAction) => void) => update(s => fn(s.actions[j]));
            const t = action.transition;
            const question = t.case === "clarificationStatusId" || t.case === "requestClarification";
            const returnReport = t.case === "returnReport";
            const field = t.case === "fieldTransition" ? choices.find(f => f.code === t.value.fieldCode) : undefined;
            function transition(value: Transition, decision = action.confirmBooking) {
              change(a => {
                a.transition = value;
                a.confirmBooking = decision;
                if (value.case !== "closeStatusId") {
                  a.resultText = "";
                  a.issueResultPdf = undefined;
                  a.confirmBooking = undefined;
                }
                if (value.case === "clarificationStatusId" || value.case === "requestClarification" || value.case === "returnReport") a.requiresComment = true;
              });
            }
            return <div key={j} className="grid min-w-0 gap-3 rounded-lg border bg-background p-3">
              <div className={grid}>
                <label>Название действия<Input required pattern=".*\S.*" value={action.name} onChange={e => change(a => a.name = e.target.value)} /></label>
                {!onDraft && <label>Код действия<Input required pattern={codePattern} placeholder="approve" value={action.code} onChange={e => change(a => a.code = e.target.value)} /></label>}
                <label>Результат действия<select className={selectClass} required value={action.confirmBooking === undefined ? t.case ?? "" : action.confirmBooking ? "confirmBooking" : "cancelBooking"} onChange={e => {
                  switch (e.target.value) {
                    case "nextStageCode": return transition({ case: "nextStageCode", value: "" });
                    case "closeStatusId": return change(a => {
                      a.confirmBooking = undefined;
                      a.transition = { case: "closeStatusId", value: t.case === "closeStatusId" ? t.value : 0n };
                    });
                    case "confirmBooking":
                    case "cancelBooking":
                      return transition({ case: "closeStatusId", value: t.case === "closeStatusId" ? t.value : 0n }, e.target.value === "confirmBooking");
                    case "returnReport": return transition({ case: "returnReport", value: true });
                    case "clarificationStatusId": return transition({ case: "clarificationStatusId", value: 0n });
                    case "requestClarification": return transition({ case: "requestClarification", value: true });
                    case "fieldTransition": return transition({ case: "fieldTransition", value: create(WorkflowFieldTransitionSchema) });
                  }
                }}>
                  <option value="" disabled>Выберите результат</option>
                  <option value="nextStageCode" disabled={stage.reportRequired}>Передать на этап</option>
                  <option value="closeStatusId">{stage.reportRequired ? "Принять отчёт и закрыть заявку" : "Закрыть заявку"}</option>
                  {(booking || usesBooking(stages)) && <>
                    <option value="confirmBooking">Подтвердить бронь</option>
                    <option value="cancelBooking">Отменить бронь</option>
                  </>}
                  {stage.reportRequired && <option value="returnReport">Вернуть отчёт на доработку</option>}
                  <option value="clarificationStatusId" disabled={stage.reportRequired}>Запросить уточнение</option>
                  <option value="requestClarification" disabled={stage.reportRequired}>Уточнение по правилу услуги</option>
                  <option value="fieldTransition" disabled={stage.reportRequired}>Переход по полю формы</option>
                </select></label>
                {t.case === "nextStageCode" && destination("Следующий этап", t.value, value => transition({ case: "nextStageCode", value }))}
                {t.case === "closeStatusId" && (
                  <label>Результат для заявителя
                    <Input value={action.resultText} maxLength={150} placeholder="Пропуск согласован"
                      onChange={e => change(a => a.resultText = e.target.value)} />
                    <span className="text-muted-foreground">Если сотрудник оставит комментарий, заявитель увидит его. Без комментария и текста результата отобразится название действия.</span>
                  </label>
                )}
                {(t.case === "closeStatusId" || t.case === "clarificationStatusId") &&
                  <label>{question ? "Статус ожидания" : "Итоговый статус"}
                    <select className={selectClass} required value={String(t.value)} onChange={e => transition({ ...t, value: BigInt(e.target.value) })}>
                      <option value="">Выберите статус</option>{statusOptions(!question, question ? stage.statusId : undefined)}
                    </select>
                  </label>}
                {t.case === "fieldTransition" && <>
                  <label>Поле с одиночным выбором<select className={selectClass} required value={t.value.fieldCode}
                    onChange={e => transition({ case: "fieldTransition", value: create(WorkflowFieldTransitionSchema, { fieldCode: e.target.value }) })}>
                    <option value="">{choices.length ? "Выберите поле" : "Добавьте поле «Список значений»"}</option>
                    {choices.map(f => <option key={f.code} value={f.code}>{f.name}</option>)}
                  </select></label>
                  {field?.settings.case === "choice" && field.settings.value.options.map(o =>
                    destination(o.name, t.value.nextStageByValue[o.code] ?? "", value => {
                      const map = { ...t.value.nextStageByValue };
                      if (value) map[o.code] = value;
                      else delete map[o.code];
                      transition({ case: "fieldTransition", value: { ...t.value, nextStageByValue: map } });
                    }, true))}
                  <p className="text-muted-foreground @min-[45rem]/page:col-span-2">Если поле пустое или для ответа нет перехода, действие не выполнится.</p>
                </>}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <TaskToggleRow><input type="checkbox" disabled={question || returnReport} checked={action.requiresComment} onChange={e => change(a => a.requiresComment = e.target.checked)} /> Обязательный комментарий</TaskToggleRow>
                {t.case === "closeStatusId" && (
                  <TaskToggleRow><input type="checkbox" checked={action.issueResultPdf ?? false}
                    onChange={e => change(a => a.issueResultPdf = e.target.checked)} /> Выдать PDF при этом действии</TaskToggleRow>
                )}
                <Button type="button" size="sm" variant="ghost" onClick={() => update(s => s.actions.splice(j, 1))}>Удалить действие</Button>
              </div>
            </div>;
          })}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="button" variant="outline" className="w-fit" onClick={() => update(s => s.actions.push(create(WorkflowActionSchema, {code:onDraft ? newCode("action-") : ""})))}>Добавить действие</Button>
            <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => edit(d => d.splice(i, 1))}>Удалить этап</Button>
          </div>
            </div>
          </details>
        </section>;
      })}
      {!onDraft && <p className="text-muted-foreground">Коды — до 64 символов, строчные латинские буквы и цифры, после первого символа допустимы «-» и «_».</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" onClick={() => edit(d => d.push(create(WorkflowStageSchema, {code:onDraft ? newCode("stage-") : ""})))}>Добавить этап</Button>
        {!onDraft && <Button type="submit" disabled={config === saved}>{busy ? "Сохраняем…" : "Сохранить маршрут"}</Button>}
        {!onDraft && <span>Версия {String(version)}</span>}
      </div>
    </fieldset>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {conflict && <Button type="button" onClick={reload}>Сбросить правки и загрузить свежую версию</Button>}
  </>;
  return onDraft ? <div className="min-w-0 text-sm">{content}</div> : <form onSubmitCapture={showMissingActions} onSubmit={save} className="space-y-3 text-sm">{content}</form>;
}
