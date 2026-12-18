import { dictionaryCard, selectClass } from "./dictionary-shared";
import {
  bindingChoices, bindingErrors, bindingKey, compatibleField, type BindingContext, type ServiceTemplateBinding,
} from "./service-template-binding";

const label = "grid min-w-0 gap-1.5 text-sm font-medium";

export function ServiceTemplateFields({ value, onChange, ...context }: BindingContext & {
  value?: ServiceTemplateBinding;
  onChange: (value?: ServiceTemplateBinding) => void;
}) {
  const choices = bindingChoices(context.versions);
  const selected = value && choices.find(choice => bindingKey(choice) === bindingKey(value));
  const errors = bindingErrors(context, value);
  const missingStage = value?.stageCode && !context.stages.some(s => s.code === value.stageCode);

  return (
    <section className={dictionaryCard + " grid gap-3"}>
      <h2 className="text-lg font-semibold">Шаблон документа</h2>
      <label className={label}>Опубликованная версия
        <select className={selectClass} value={value ? bindingKey(value) : ""} onChange={event => {
          const choice = choices.find(item => bindingKey(item) === event.target.value);
          onChange(choice && { versionId: choice.versionId, target: choice.target, stageCode: "", fields: {} });
        }}>
          <option value="">Без шаблона</option>
          {value && !selected && <option disabled value={bindingKey(value)}>Версия недоступна</option>}
          {choices.map(choice => <option key={bindingKey(choice)} value={bindingKey(choice)}>{choice.title}</option>)}
        </select>
      </label>
      {value && selected && <>
        {(context.stages.length > 0 || missingStage) && <label className={label}>Этап
          <select className={selectClass} value={value.stageCode} onChange={event => onChange({ ...value, stageCode: event.target.value })}>
            <option value="">Любой этап</option>
            {missingStage && <option disabled value={value.stageCode}>Этап недоступен</option>}
            {context.stages.map(stage => <option key={stage.code} value={stage.code}>{stage.name}</option>)}
          </select>
        </label>}
        {[...selected.groups].map(([key, group]) => {
          const mapping = value.fields[key];
          const fields = context.fields.filter(field => compatibleField(field, group));
          const form = fields.find(f => f.code === mapping?.code);
          const title = group.map(f => f.label).join(", ");
          return <div key={key} className="grid gap-2">
            <label className={label}>{title}
              <select className={selectClass} value={mapping?.code ?? ""} onChange={event => {
                const code = event.target.value;
                const next = { ...value.fields };
                if (code) next[key] = { code, options: {} };
                else delete next[key];
                onChange({ ...value, fields: next });
              }}>
                <option value="">{key.startsWith("manual.") ? "Ввести вручную" : "Выберите поле формы"}</option>
                {mapping && !form && <option disabled value={mapping.code}>Поле недоступно</option>}
                {fields.map(f => <option key={f.code} value={f.code}>{f.name}</option>)}
              </select>
            </label>
            {form?.settings.case === "choice" && form.settings.value.options.map(option => (
              <label key={option.code} className={label + " pl-4"}>{option.name}
                <select className={selectClass} value={mapping.options[option.code] ?? ""} onChange={event => {
                  const options = { ...mapping.options, [option.code]: event.target.value };
                  onChange({ ...value, fields: { ...value.fields, [key]: { ...mapping, options } } });
                }}>
                  <option value="">Выберите вариант шаблона</option>
                  {group[0].options.map(o => <option key={o.code} value={o.code}>{o.label}</option>)}
                </select>
              </label>
            ))}
          </div>;
        })}
      </>}
      {errors.length > 0 && <ul role="alert" className="grid gap-1 text-sm text-destructive">
        {errors.map((error, index) => <li key={index}>{error}</li>)}
      </ul>}
    </section>
  );
}
