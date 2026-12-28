import type { JsonValue } from "@bufbuild/protobuf";
import type { DocumentField } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { Checkbox } from "@/shared/ui/checkbox";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";
import { booleanOptions } from "./document-values";

const selectClass =
  "h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 focus-visible:ring-2 focus-visible:ring-ring";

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
