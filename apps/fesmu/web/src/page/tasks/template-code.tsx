import type { DocumentField } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";
import { selectClass } from "./dictionary-shared";
import { documentFragment, type MarkupAction } from "./document-markup";
import type { CodeEdit, CodeSelection } from "./template-history";
import { indentTemplate } from "./template-indent";

function selection(input: HTMLTextAreaElement): CodeSelection {
  return [input.selectionStart, input.selectionEnd, input.selectionDirection];
}

const tokens = {
  html: /(<\/?[a-zA-Z][^<>]*>|\{\{\s*\w+\s*\}\}|&\w+;)/g,
  css: /([@.#]?[\w-]{1,64}(?=\s*[{:,])|#[\da-fA-F]+|\b\d+(?:\.\d+)?(?:mm|cm|px|pt|em|%)?|"[^"\n]*"|'[^'\n]*')/g,
};

function highlight(language: CodeEdit["language"], value: string) {
  return value.split(tokens[language]).map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith("{{")) return <span key={i} className="rounded-sm bg-violet-200 text-violet-950 dark:bg-violet-800 dark:text-violet-50">{part}</span>;
    if (part.includes("data-option=")) return <span key={i} className="rounded-sm bg-teal-200 text-teal-950 dark:bg-teal-800 dark:text-teal-50">{part}</span>;
    const color = /^[&"'0-9#]/.test(part) ? "text-emerald-700 dark:text-emerald-300"
      : "text-blue-700 dark:text-blue-300";
    return <span key={i} className={color}>{part}</span>;
  });
}

const code = "block w-full border px-3 py-2 font-mono text-sm leading-6 font-normal whitespace-pre-wrap wrap-break-word [scrollbar-gutter:stable]";

export function TemplateCode({ language, value, onChange, fields, restore }: {
  fields?: DocumentField[];
  language: CodeEdit["language"];
  restore?: CodeSelection;
  value: string;
  onChange: (value: string, edit: CodeEdit) => void;
}) {
  const id = useId();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const preview = useRef<HTMLSpanElement>(null);
  const escape = useRef(false);
  const caret = useRef<CodeSelection>([0, 0, "none"]);
  useLayoutEffect(() => {
    if (restore) {
      textarea.current?.setSelectionRange(...restore);
      caret.current = restore;
    }
  }, [restore]);

  function changed(input: HTMLTextAreaElement, before: CodeSelection, inputType?: string) {
    caret.current = selection(input);
    onChange(input.value, { language, before, after: caret.current, inputType, time: performance.now() });
  }

  return (
    <div className="grid min-w-0 self-start gap-1.5 text-sm">
      <label htmlFor={id} className="font-medium">{language.toUpperCase()}</label>
      <span className="relative min-w-0 rounded-md bg-muted/30">
        <span ref={preview} aria-hidden="true"
          className={code + " pointer-events-none absolute inset-0 overflow-hidden border-transparent select-none forced-colors:hidden"}>
          {highlight(language, value)}{"\u200b"}
        </span>
        <Textarea id={id} ref={textarea} data-template-code className={code + " relative h-[clamp(20rem,48vh,36rem)] resize-y field-sizing-fixed text-transparent caret-foreground selection:bg-primary/20 dark:bg-transparent forced-colors:text-foreground"}
          value={value} required={language === "html"} spellCheck={false} autoCapitalize="off" autoCorrect="off"
          aria-description="Tab добавляет отступ, Shift+Tab убирает. Для выхода нажмите Escape, затем Tab."
          onSelect={e => { caret.current = selection(e.currentTarget); }}
          onBlur={() => { escape.current = false; }}
          onKeyDown={e => {
            if (e.key === "Shift") return;
            const leave = escape.current;
            escape.current = e.key === "Escape";
            if (e.key !== "Tab" || leave || e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            const input = e.currentTarget;
            const { selectionStart, selectionEnd, selectionDirection } = input;
            const next = indentTemplate(input.value, selectionStart, selectionEnd, e.shiftKey);
            if (next.value === input.value) return;
            input.setRangeText(next.value, 0, input.value.length);
            input.setSelectionRange(next.start, next.end, selectionDirection);
            changed(input, [selectionStart, selectionEnd, selectionDirection]);
          }}
          onScroll={e => { if (preview.current) preview.current.scrollTop = e.currentTarget.scrollTop; }}
          onChange={e => changed(e.currentTarget, caret.current, (e.nativeEvent as InputEvent).inputType)} />
      </span>
      {language === "html" && !!fields?.length && (
        <MarkupTools fields={fields} insert={(field, action) => {
          const input = textarea.current!;
          const result = documentFragment(input.value, input.selectionStart, input.selectionEnd, field, action);
          if ("error" in result) return result.error;
          const before = selection(input);
          input.setRangeText(result.text, input.selectionStart, input.selectionEnd, "end");
          input.focus();
          changed(input, before);
        }} />
      )}
    </div>
  );
}

const booleanOptions = [{ code: "true", label: "Да" }, { code: "false", label: "Нет" }];

function MarkupTools({ fields, insert }: {
  fields: DocumentField[];
  insert: (field: string, action: MarkupAction) => string | undefined;
}) {
  const [name, setName] = useState("");
  const [choice, setChoice] = useState("");
  const [separator, setSeparator] = useState(" / ");
  const [error, setError] = useState<string>();
  const named = fields.filter(f => f.name);
  const field = named.find(f => f.name === name) ?? named[0];
  if (!field) return null;
  const options = field.type === "boolean" && !field.options.length ? booleanOptions : field.options;
  const code = options.find(o => o.code === choice)?.code ?? options[0]?.code;
  const apply = (action: MarkupAction) => setError(insert(field.name, action));

  return (
    <div className="grid min-w-0 gap-2 rounded-md border p-2">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Поле для вставки" className={selectClass + " flex-1 basis-44"} value={field.name}
          onChange={e => { setName(e.target.value); setChoice(""); setError(undefined); }}>
          {named.map((f, i) => <option key={i} value={f.name}>
            {f.label && f.label !== f.name ? f.label + " · " + f.name : f.name}
          </option>)}
        </select>
        <Button type="button" variant="outline" onClick={() => apply({ kind: "field" })}>Вставить поле</Button>
      </div>
      {field.display === "underline" && (options.length ? <>
        <p className="text-muted-foreground">Выделите фразу в HTML и свяжите её с вариантом или вставьте все варианты в позицию курсора.</p>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Вариант для подчёркивания" className={selectClass + " flex-1 basis-44"} value={code}
            onChange={e => { setChoice(e.target.value); setError(undefined); }}>
            {options.map((o, i) => <option key={i} value={o.code}>{o.label} · {o.code}</option>)}
          </select>
          <Button type="button" variant="outline" onClick={() => apply({ kind: "phrase", code })}>Связать фразу</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2">Разделитель
            <Input className="w-20" maxLength={32} value={separator} onChange={e => setSeparator(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} />
          </label>
          <Button type="button" variant="outline" onClick={() => apply({ kind: "group", options, separator })}>
            Вставить все варианты
          </Button>
        </div>
      </> : <p className="text-muted-foreground">Добавьте варианты в настройках поля для подчёркивания.</p>)}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </div>
  );
}
