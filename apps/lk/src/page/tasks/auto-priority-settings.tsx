import { create, equals } from "@bufbuild/protobuf";
import { Code, ConnectError, type CallOptions } from "@connectrpc/connect";
import type { Priority } from "@fesmu/contract/tasks/entity/priority_pb";
import { FormFieldType, type FormField } from "@fesmu/contract/tasks/entity/service_form_pb";
import {
  AutoPriorityConditionSchema, AutoPriorityRuleSchema, AutoPriorityRulesSchema,
  type AutoPriorityCondition, type AutoPriorityRule, type AutoPriorityRules,
} from "@fesmu/contract/tasks/service/service_settings_service_pb";
import { useState } from "react";
import { toast } from "sonner";
import { taskCallOptions, taskServiceSettings } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { dictionaryCard, selectClass } from "./dictionary-shared";
import { useTaskRequest } from "./use-task-request";

const loadRules = (id: string, options: CallOptions) => taskServiceSettings.getAutoPriorityRules({ serviceId: BigInt(id) }, options);
const labels = "grid min-w-0 gap-1.5 text-sm font-medium";

type Props = { serviceId: bigint; fields: FormField[]; priorities: Priority[] };

function availableField(field: FormField) {
  return field.type === FormFieldType.BOOLEAN ||
    field.settings.case === "choice" && field.settings.value.options.length > 0;
}

function conditionFor(field?: FormField) {
  return create(AutoPriorityConditionSchema, {
    fieldCode: field?.code ?? "",
    value: field?.type === FormFieldType.BOOLEAN ? { case: "booleanValue", value: true } :
      field?.settings.case === "choice" ? { case: "optionCode", value: field.settings.value.options[0]?.code ?? "" } :
        { case: undefined },
  });
}

function validCondition(condition: AutoPriorityCondition, fields: FormField[]) {
  const field = fields.find(({ code }) => code === condition.fieldCode);
  if (!field) return false;
  const { value } = condition;
  if (value.case === "booleanValue") return field.type === FormFieldType.BOOLEAN;
  return value.case === "optionCode" && field.settings.case === "choice" &&
    field.settings.value.options.some(({ code }) => code === value.value);
}

export function AutoPrioritySettings(props: Props) {
  const { state, retry } = useTaskRequest(loadRules, String(props.serviceId));
  return (
    <section className={`${dictionaryCard} space-y-3`} aria-labelledby="auto-priority-heading">
      <h2 id="auto-priority-heading" className="text-lg font-semibold">Автоприоритет</h2>
      <p className="text-sm text-muted-foreground">
        Бэкенд проверяет правила сверху вниз. Если все условия правила совпали, применяется выбранный приоритет.
        Если совпадений нет, используется приоритет услуги по умолчанию.
      </p>
      {state.status === "loading" && <p role="status">Загружаем правила…</p>}
      {state.status === "ready" && <RulesEditor {...props} initial={state.data} />}
      {(state.status === "missing" || state.status === "error") &&
        <CommonError title="Не удалось загрузить правила автоприоритета" onRetry={retry} />}
    </section>
  );
}

function RulesEditor({ serviceId, initial, fields, priorities }: Props & { initial: AutoPriorityRules }) {
  const [saved, setSaved] = useState(initial);
  const [entries, setEntries] = useState(() => initial.rules.map((rule) => ({ id: crypto.randomUUID(), rule })));
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const eligibleFields = fields.filter(availableField);
  const activePriorities = priorities.filter(({ active }) => active);
  const rules = entries.map(({ rule }) => rule);
  const config = create(AutoPriorityRulesSchema, { rules });
  const invalid = rules.some((rule) => !activePriorities.some(({ id }) => id === rule.priorityId) ||
    !rule.conditions.length || rule.conditions.some((condition) => !validCondition(condition, eligibleFields)));

  function edit(index: number, rule: AutoPriorityRule) {
    setEntries((previous) => previous.map((entry, pos) => pos === index ? { ...entry, rule } : entry));
  }

  function move(index: number, step: number) {
    setEntries((previous) => {
      const next = [...previous];
      const target = index + step;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  async function save() {
    setPending(true);
    setError("");
    try {
      const response = await taskServiceSettings.updateAutoPriorityRules({ serviceId, config }, taskCallOptions);
      setSaved(response);
      toast.success("Правила автоприоритета сохранены.");
    } catch (cause) {
      const err = ConnectError.from(cause);
      setError(err.code === Code.InvalidArgument ? err.rawMessage : "Не удалось сохранить правила автоприоритета.");
    } finally {
      setPending(false);
    }
  }

  return (
    <fieldset disabled={pending} className="grid gap-3">
      {!eligibleFields.length && (
        <p className="text-sm text-muted-foreground">Сначала сохраните в форме поле со списком вариантов или «Да/нет».</p>
      )}
      {entries.map(({ id, rule }, index) => (
        <div key={id} role="group" aria-label={`Правило ${index + 1}`} className="grid gap-3 rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Правило {index + 1}</h3>
            <div className="flex flex-wrap gap-1">
              <Button type="button" size="sm" variant="ghost" disabled={index === 0} onClick={() => move(index, -1)}>Выше</Button>
              <Button type="button" size="sm" variant="ghost" disabled={index === entries.length - 1} onClick={() => move(index, 1)}>Ниже</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setEntries(entries.filter((entry) => entry.id !== id))}>Удалить правило</Button>
            </div>
          </div>
          <label className={labels}>
            Приоритет при совпадении
            <select className={selectClass} value={String(rule.priorityId)} onChange={(event) => edit(index, { ...rule, priorityId: BigInt(event.currentTarget.value) })}>
              {!activePriorities.some(({ id }) => id === rule.priorityId) && <option value={String(rule.priorityId)}>Выберите активный приоритет</option>}
              {activePriorities.map(({ id, name }) => <option key={String(id)} value={String(id)}>{name}</option>)}
            </select>
          </label>
          {rule.conditions.map((condition, pos) => (
            <div className="grid items-end gap-2 @min-[45rem]/page:grid-cols-[1fr_1fr_auto]" key={pos}>
              <ConditionFields condition={condition} fields={eligibleFields} onChange={(next) => edit(index, {
                ...rule, conditions: rule.conditions.map((item, i) => i === pos ? next : item),
              })} />
              <Button type="button" size="sm" variant="ghost" disabled={rule.conditions.length === 1}
                onClick={() => edit(index, { ...rule, conditions: rule.conditions.filter((_, i) => i !== pos) })}>Убрать</Button>
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" className="w-fit" disabled={!eligibleFields.length || rule.conditions.length >= 8}
            onClick={() => edit(index, { ...rule, conditions: [...rule.conditions, conditionFor(eligibleFields[0])] })}>Добавить условие «И»</Button>
        </div>
      ))}
      {invalid && <p className="text-sm text-muted-foreground">Проверьте правила: некоторые поля, варианты ответа или приоритеты больше недоступны.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={!eligibleFields.length || !activePriorities.length || entries.length >= 20}
          onClick={() => setEntries([...entries, {
            id: crypto.randomUUID(),
            rule: create(AutoPriorityRuleSchema, { priorityId: activePriorities[0]?.id, conditions: [conditionFor(eligibleFields[0])] }),
          }])}>Добавить правило</Button>
        <Button type="button" disabled={invalid || equals(AutoPriorityRulesSchema, saved, config)} onClick={() => void save()}>
          {pending ? "Сохраняем…" : "Сохранить правила"}
        </Button>
      </div>
    </fieldset>
  );
}

function ConditionFields({ condition, fields, onChange }: {
  condition: AutoPriorityCondition;
  fields: FormField[];
  onChange: (condition: AutoPriorityCondition) => void;
}) {
  const field = fields.find(({ code }) => code === condition.fieldCode);
  const value = condition.value.case === undefined ? "" : String(condition.value.value);
  const options = field?.type === FormFieldType.BOOLEAN ? [{ code: "true", name: "Да" }, { code: "false", name: "Нет" }]
    : field?.settings.case === "choice" ? field.settings.value.options : [];
  return (
    <>
      <label className={labels}>
        Поле формы
        <select className={selectClass} value={condition.fieldCode}
          onChange={(event) => onChange(conditionFor(fields.find(({ code }) => code === event.currentTarget.value)))}>
          {!field && <option value={condition.fieldCode}>Выберите поле</option>}
          {fields.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
        </select>
      </label>
      <label className={labels}>
        Значение
        <select className={selectClass} value={value} disabled={!field} onChange={(event) => {
          const selected = event.currentTarget.value;
          onChange({ ...condition, value: field?.type === FormFieldType.BOOLEAN
            ? { case: "booleanValue", value: selected === "true" } : { case: "optionCode", value: selected } });
        }}>
          {!options.some(({ code }) => code === value) && <option value={value}>Выберите значение</option>}
          {options.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
        </select>
      </label>
    </>
  );
}
