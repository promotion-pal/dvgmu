import type { JsonValue } from "@bufbuild/protobuf";
import type { DocumentField, DocumentSource } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Input } from "@/shared/ui/input";
import { Switch } from "@/shared/ui/switch";
import { Textarea } from "@/shared/ui/textarea";
import { selectClass } from "./dictionary-shared";
import {
  asJson, asValue, booleanOptions, canUnderline, editOptionCode, fieldTypePatch, fieldTypes, option, sourcePatch,
} from "./scenario-field-values";

const label = "grid min-w-0 content-start gap-1.5 text-sm font-medium";

export function ValueInput({ field, value, onChange, disabled, "aria-label": title }: {
  field: Pick<DocumentField, "type" | "options" | "maxLength" | "min" | "max">;
  value: JsonValue | undefined;
  onChange: (value: JsonValue | undefined) => void;
  disabled?: boolean;
  "aria-label"?: string;
}) {
  const { type, options, maxLength, min, max } = field;
  const props = { disabled, "aria-label": title };
  if (type === "multi") {
    const selected = Array.isArray(value) ? value : [];
    return (
      <div role="group" aria-label={title} className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-2">
        {options.map(({ code, label }, i) => (
          <label key={i} className="flex min-w-0 items-center gap-2 text-sm font-normal wrap-anywhere">
            <Checkbox disabled={disabled} checked={selected.includes(code)} onCheckedChange={checked => {
              const next = checked ? [...selected, code] : selected.filter(item => item !== code);
              onChange(next.length ? next : undefined);
            }} />
            {label || code}
          </label>
        ))}
      </div>
    );
  }
  if (type === "choice" || type === "boolean") {
    const choices = type === "boolean" && !options.length ? booleanOptions : options;
    return (
      <select {...props} className={selectClass} value={String(value ?? "")} onChange={event => {
        const code = event.target.value;
        onChange(!code ? undefined : type === "boolean" ? code === "true" : code);
      }}>
        <option value="">Не выбрано</option>
        {choices.map(({ code, label }, i) => <option key={i} value={code}>{label || code}</option>)}
      </select>
    );
  }
  if (type === "number") {
    return <Input {...props} type="number" step="any" min={min} max={max} value={typeof value === "number" ? value : ""}
      onChange={e => onChange(e.target.value ? e.target.valueAsNumber : undefined)} />;
  }
  const text = {
    ...props, value: typeof value === "string" ? value : "", maxLength: maxLength || undefined,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(e.target.value || undefined),
  };
  return type === "multiline" ? <Textarea {...text} /> : <Input {...text} type={type === "date" ? "date" : "text"} />;
}

function Identifier({ value, used, rename, disabled, code }: {
  value: string;
  used: string[];
  rename: (updated: string) => void;
  disabled?: boolean;
  code?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const duplicate = draft !== value && used.includes(draft);
  const syntax = code ? /^[A-Za-z0-9_-]{1,64}$/ : /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
  const valid = syntax.test(draft) && !duplicate;
  return (
    <label className={label}>{code ? "Код" : "Переменная"}
      <Input value={draft} maxLength={64} disabled={disabled} className="font-mono" aria-invalid={!valid}
        onChange={e => setDraft(e.target.value)} onBlur={() => {
          if (!valid) setDraft(value);
          else if (draft !== value) rename(draft);
        }}
        onKeyDown={e => {
          if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
        }} />
      {!valid && <span className="text-xs text-destructive">
        {duplicate ? "Уже используется" : code ? "Латиница, цифры, дефис или подчёркивание."
          : "Начните с латинской буквы или подчёркивания. Можно добавить цифры."}
      </span>}
    </label>
  );
}

type FieldProps = {
  field: DocumentField;
  sources: DocumentSource[];
  change: (patch?: Partial<DocumentField>, renameCode?: [string, string]) => void;
  readOnly: boolean;
  names?: string[];
};

export function ScenarioField({ field, sources, change, readOnly, names = [] }: FieldProps) {
  const { name, source, type, required, options, display } = field;
  const automatic = source !== "manual" && source !== "constant";
  const selected = sources.find(item => item.key === source);
  const selectable = canUnderline(type);
  const codeEditable = !automatic && type !== "boolean";
  const constant = source === "constant";
  const system = source.startsWith("system.");

  return (
    <fieldset disabled={readOnly} className="grid min-w-0 gap-3 rounded-lg border bg-background p-3">
      <div className="flex items-start gap-3">
        <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <label className={label}>Название
            <Input maxLength={150} value={field.label} placeholder="ФИО студента" onChange={e => change({ label: e.target.value })} />
          </label>
          <Identifier key={name} value={name} used={names} rename={name => change({ name })} />
          <label className={label}>Источник
            <select className={selectClass} value={source} onChange={e => {
              const key = e.target.value;
              change(sourcePatch(field, key, sources.find(item => item.key === key)));
            }}>
              <option value="manual">Ручной ввод</option>
              <option value="constant">Постоянное значение</option>
              {automatic && !selected && <option value={source} disabled>{source ? "Недоступно · " + source : "Выберите источник"}</option>}
              {sources.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select>
          </label>
          <label className={label}>Тип данных
            <select className={selectClass} disabled={automatic} value={type} onChange={e => change(fieldTypePatch(field, e.target.value))}>
              {Object.entries(fieldTypes).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
            </select>
          </label>
        </div>
        {!readOnly && <Button className="mt-6" type="button" size="icon" variant="outline"
          aria-label={"Удалить поле " + name} onClick={() => change()}><Trash2Icon /></Button>}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm">
        <label className="flex items-center gap-2">
          <Switch checked={required} onCheckedChange={required => change({ required })} />Обязательное поле
        </label>
        {selected?.allowFallback && <label className="flex items-center gap-2">
          <Switch checked={field.fallback} onCheckedChange={fallback => change({ fallback })} />Ввести вручную, если нет данных
        </label>}
        {selectable && (
          <label className="flex min-w-0 flex-wrap items-center gap-2">Отображение
            <select className={selectClass + " sm:w-auto"} value={display || "text"} onChange={e => {
              const display = e.target.value;
              change({ display, options: type === "boolean" && display === "underline" && !options.length ? booleanOptions : options });
            }}>
              <option value="text">Подставить значение</option>
              <option value="underline">Подчеркнуть выбранное</option>
            </select>
          </label>
        )}
      </div>
      {selectable && (type !== "boolean" || options.length > 0) && (
        <div className="grid min-w-0 gap-2 rounded-md bg-muted/40 p-3">
          <p className="text-sm font-medium">{type === "multi" ? "Можно выбрать несколько вариантов" : "Можно выбрать один вариант"}</p>
          {display === "underline" && <p className="text-xs text-muted-foreground">
            Вставьте варианты в HTML или свяжите с ними фразы в тексте. На бланке останутся все фразы.
          </p>}
          {options.map(({ code, label: text }, index) => (
            <div className="grid min-w-0 items-start gap-2 sm:grid-cols-[minmax(8rem,1fr)_2fr_auto]" key={index}>
              <Identifier key={code} code value={code} disabled={!codeEditable} used={options.map(o => o.code)}
                rename={next => change(editOptionCode(field, index, next), [code, next])} />
              <label className={label}>Подпись
                <Input maxLength={150} value={text} onChange={e => change({ options: options.map((o, i) => i === index ? { ...o, label: e.target.value } : o) })} />
              </label>
              {codeEditable && !readOnly && <Button type="button" variant="outline" size="icon" className="sm:mt-6"
                aria-label={"Удалить вариант " + code} onClick={() => change(editOptionCode(field, index))}><Trash2Icon /></Button>}
            </div>
          ))}
          {!readOnly && codeEditable && options.length < 100 && <Button type="button" className="w-fit" size="sm" variant="outline" onClick={() => {
            let n = options.length + 1;
            while (options.some(o => o.code === "v" + n)) n++;
            change({ options: [...options, option("v" + n, "")] });
          }}><PlusIcon />Добавить вариант</Button>}
        </div>
      )}
      {system ? <p className="text-sm text-muted-foreground">Значение вычисляется при формировании документа.</p> :
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {!automatic && <div className={label}>
          {constant ? "Постоянное значение" : "Значение по умолчанию"}
          <ValueInput field={field} aria-label={constant ? "Постоянное значение" : "Значение по умолчанию"}
            value={asJson(field.defaultValue)} onChange={value => change({ defaultValue: asValue(value) })} />
        </div>}
        {!constant && <div className={label}>
          Пример для предпросмотра
          <ValueInput field={field} aria-label="Пример для предпросмотра" value={asJson(field.example)}
            onChange={value => change({ example: asValue(value) })} />
        </div>}
      </div>}
      {!constant && <details className="min-w-0 text-sm">
        <summary className="cursor-pointer text-muted-foreground">Подсказка и ограничения</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className={label}>Подсказка
            <Input maxLength={500} value={field.hint} onChange={e => change({ hint: e.target.value })} />
          </label>
          {(type === "text" || type === "multiline") && <label className={label}>Максимум символов
            <Input type="number" min={1} max={32768} value={field.maxLength || ""}
              onChange={e => change({ maxLength: Math.min(32768, Math.max(0, Math.trunc(Number(e.target.value)))) })} />
          </label>}
          {type === "number" && <div className="grid grid-cols-2 gap-3">
            {(["min", "max"] as const).map(key => (
              <label key={key} className={label}>{key === "min" ? "Минимум" : "Максимум"}
                <Input type="number" step="any" value={field[key] ?? ""} onChange={e => change({ [key]: e.target.value ? e.target.valueAsNumber : undefined })} />
              </label>
            ))}
          </div>}
        </div>
      </details>}
    </fieldset>
  );
}
