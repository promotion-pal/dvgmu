import { TaskToggleRow } from "@/features/tasks/task-toggle-row";
import type { DocumentField } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { ChevronsUpDownIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { Switch } from "@/shared/ui/switch";
import { ValueInput } from "@/shared/components/document/value-input";
import { selectClass } from "./dictionary-shared";
import {
  acceptsSource, asJson, asValue, booleanOptions, canUnderline, editOptionCode, fieldForInput, fieldTypePatch, fieldTypes, option,
  setServiceValue, sourceCategory, type sourceGroups, sourcePatch,
} from "./document-field-values";

const label = "grid min-w-0 content-start gap-1.5 text-sm font-medium";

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
  catalog: ReturnType<typeof sourceGroups>;
  serviceNames: Map<string, string>;
  serviceIds?: string[];
  field: DocumentField;
  change: (patch?: Partial<DocumentField>, renameCode?: [string, string]) => void;
  readOnly: boolean;
  names?: string[];
  openMenu?: string;
  onMenuChange: (menu: string, open: boolean) => void;
};

export function DocumentFieldEditor({
  field, catalog, serviceNames, serviceIds, change, readOnly, names = [], openMenu, onMenuChange,
}: FieldProps) {
  const { name, type, required, options, display } = field;
  const sourceKey = field.sourceKey || field.mdmKey;
  const registryNumber = field.sourceKey === "registry.number";
  const source = catalog.byKey.get(sourceKey);
  const services = serviceIds ?? Object.keys(field.serviceValues);
  const selectable = canUnderline(type);
  const codeEditable = type !== "boolean";
  const valuesMenu = name + ":values";
  const rulesMenu = name + ":rules";
  return (
    <div className="grid min-w-0 gap-2">
      <fieldset disabled={readOnly} className="grid min-w-0 gap-2">
        <div className="flex items-start gap-3">
          <div className="grid min-w-0 flex-1 gap-3 @min-[45rem]/page:grid-cols-2 @min-[68rem]/page:grid-cols-[1fr_1fr_1.6fr_1fr]">
            <label className={label}>Название
              <Input maxLength={150} value={field.label} placeholder="Название поля" onChange={e => change({ label: e.target.value })} />
            </label>
            <Identifier key={name} value={name} used={names} rename={name => change({ name })} />
            <label className={label}>Источник данных
              <select className={selectClass} value={field.executorInput ? "executor" : sourceKey} aria-description={source?.hint}
                onChange={e => change({ ...sourcePatch(field, catalog.byKey.get(e.target.value)), executorInput: e.target.value === "executor" })}>
                <option value="executor">Заполняет исполнитель</option>
                <option value="">Ручной ввод при печати</option>
                {sourceKey && !source && <option disabled value={sourceKey}>Недоступно · {sourceKey}</option>}
                {catalog.groups.map(([category, items]) => (
                  <optgroup key={category} label={category}>
                    {items.map(item => <option key={item.key} value={item.key}>{category} · {item.label}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
            <label className={label}>Тип данных
              <select className={selectClass} value={type} onChange={e => change(fieldTypePatch(field, e.target.value))}>
                {Object.entries(fieldTypes).map(([key, title]) => <option key={key} value={key} disabled={source && !acceptsSource(key, source)}>{title}</option>)}
              </select>
            </label>
          </div>
          {!readOnly && <Button className="mt-6" type="button" size="icon" variant="outline"
            aria-label={"Удалить поле " + name} onClick={() => change()}><Trash2Icon /></Button>}
        </div>
        {source && <p className="text-xs wrap-anywhere text-muted-foreground">
          <span className="font-medium text-foreground">{sourceCategory(source)} · {source.label}</span>
          {sourceKey === "task.field" ? " — выберите вопрос или реквизит заявки в разделе «Услуги» ниже." : source.hint && " — " + source.hint}
        </p>}
        {registryNumber && <p className="text-xs text-muted-foreground">Системный номер справки выводится полностью.</p>}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 text-sm">
          <TaskToggleRow>
            <Switch checked={required} onCheckedChange={required => change({ required })} />Обязательное поле
          </TaskToggleRow>
          {selectable && (
            <label className="flex min-w-0 flex-wrap items-center gap-2">Отображение
              <select className={selectClass + " @min-[45rem]/page:w-auto"} value={display || "text"} onChange={e => {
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
              <div className="grid min-w-0 items-start gap-2 @min-[45rem]/page:grid-cols-[minmax(8rem,1fr)_2fr_auto]" key={index}>
                <Identifier key={code} code value={code} disabled={!codeEditable} used={options.map(o => o.code)}
                  rename={next => change(editOptionCode(field, index, next), [code, next])} />
                <label className={label}>Подпись
                  <Input maxLength={150} value={text} onChange={e => change({ options: options.map((o, i) => i === index ? { ...o, label: e.target.value } : o) })} />
                </label>
                {codeEditable && !readOnly && <Button type="button" variant="outline" size="icon" className="@min-[45rem]/page:mt-6"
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
        {sourceKey === "service.value" && (
          <div className="grid min-w-0 gap-3 rounded-md bg-muted/40 p-3">
            <p className="text-sm font-medium">Значения по услугам</p>
            {!services.length && <p className="text-sm text-muted-foreground">
              {serviceIds ? "Выберите услуги ниже, чтобы задать значение для каждой." : "В этой версии значения для услуг не заданы."}
            </p>}
            {!!services.length && <div className="grid min-w-0 gap-3 @min-[45rem]/page:grid-cols-2">
              {services.map(id => {
                const title = serviceNames.get(id) || "Услуга № " + id;
                return <div className={label} key={id}>
                  <span className="wrap-anywhere">{title}</span>
                  <ValueInput field={field} aria-label={title} value={asJson(field.serviceValues[id])} disabled={readOnly}
                    onChange={value => change(setServiceValue(field, id, value))} />
                </div>;
              })}
            </div>}
          </div>
        )}
      </fieldset>
      <div className="flex flex-wrap items-center gap-1">
        <Popover open={openMenu === valuesMenu} onOpenChange={open => onMenuChange(valuesMenu, open)}>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" className="text-muted-foreground">Значения <ChevronsUpDownIcon /></Button>
          </PopoverTrigger>
          <PopoverContent align="start" aria-label={"Значения поля " + name} className="max-h-(--radix-popover-content-available-height) max-w-[calc(100vw-2rem)] overflow-y-auto">
            <fieldset disabled={readOnly} className="grid min-w-0 gap-3">
              <div className={label}>
                Значение по умолчанию
                <ValueInput field={fieldForInput(field)} aria-label="Значение по умолчанию"
                  value={asJson(field.defaultValue)} onChange={value => change({ defaultValue: asValue(value) })} />
              </div>
              <div className={label}>
                Пример для предпросмотра
                <ValueInput field={fieldForInput(field)} aria-label="Пример для предпросмотра" value={asJson(field.example)}
                  onChange={value => change({ example: asValue(value) })} />
              </div>
            </fieldset>
          </PopoverContent>
        </Popover>
        <Popover open={openMenu === rulesMenu} onOpenChange={open => onMenuChange(rulesMenu, open)}>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" className="text-muted-foreground">Подсказка и ограничения <ChevronsUpDownIcon /></Button>
          </PopoverTrigger>
          <PopoverContent align="start" aria-label={"Подсказка и ограничения поля " + name} className="max-h-(--radix-popover-content-available-height) max-w-[calc(100vw-2rem)] overflow-y-auto">
            <fieldset disabled={readOnly} className="grid min-w-0 gap-3">
              <label className={label}>Подсказка
                <Input maxLength={500} value={field.hint} onChange={e => change({ hint: e.target.value })} />
              </label>
              {!registryNumber && (type === "text" || type === "multiline") && <label className={label}>Максимум символов
                <Input type="number" min={1} max={32768} value={field.maxLength || ""}
                  onChange={e => change({ maxLength: Math.min(32768, Math.max(0, Math.trunc(Number(e.target.value)))) })} />
              </label>}
              {type === "number" && <div className="grid min-w-0 gap-3">
                {(["min", "max"] as const).map(key => (
                  <label key={key} className={label}>{key === "min" ? "Минимум" : "Максимум"}
                    <Input type="number" step="any" value={field[key] ?? ""} onChange={e => change({ [key]: e.target.value ? e.target.valueAsNumber : undefined })} />
                  </label>
                ))}
              </div>}
            </fieldset>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
