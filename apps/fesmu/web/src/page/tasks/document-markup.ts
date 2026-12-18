const namePattern = /^[a-zA-Z_]\w{0,63}$/;
const codePattern = /^[a-zA-Z0-9_-]{1,64}$/;
export const optionTag = /<span\s+data-option\s*=\s*(["']?)([a-zA-Z_]\w{0,63}):([a-zA-Z0-9_-]{1,64})\1\s*>/gi;
const markers = new RegExp(optionTag.source + /|<[^<>]*>|\{\{\s*([a-zA-Z_]\w{0,63})\s*\}\}/.source, "gi");

export function documentNames(html: string): string[] {
  const names = new Set<string>();
  for (const [, , option, , variable] of html.matchAll(markers)) {
    if (option || variable) names.add(option || variable);
  }
  return [...names];
}

export function renameDocumentName(html: string, before: string, after: string) {
  if (!namePattern.test(after)) return html;
  return html.replace(markers, (match, _, option, code, variable) => {
    if (option === before) return match.replace(before + ":" + code, after + ":" + code);
    if (variable === before) return match.replace(before, after);
    return match;
  });
}

export function renameOptionCode(html: string, field: string, before: string, after: string) {
  if (!codePattern.test(after)) return html;
  return html.replace(optionTag, (tag, _, name, code) =>
    name === field && code === before ? tag.replace(":" + before, ":" + after) : tag);
}

function escapeText(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

type Option = { code: string; label: string };
export type MarkupAction =
  | { kind: "field" }
  | { kind: "phrase"; code: string }
  | { kind: "group"; options: Option[]; separator: string };

export function documentFragment(html: string, start: number, end: number, field: string, action: MarkupAction) {
  if (!namePattern.test(field)) return { error: "Проверьте имя переменной." };
  const selection = html.slice(start, end);
  const prefix = html.slice(0, start);
  if (prefix.lastIndexOf("<") > prefix.lastIndexOf(">") || /<span\s+data-option\s*=[^>]+>[^<]*$/i.test(prefix)
    || /\{\{[^}]*$/.test(prefix) || /[<>]/.test(selection)) {
    return { error: "Выберите место в тексте вне тегов, переменных и размеченных вариантов." };
  }
  if (action.kind === "field") return { text: "{{" + field + "}}" };
  const span = (code: string, phrase: string) => '<span data-option="' + field + ':' + code + '">' + phrase + '</span>';
  if (action.kind === "phrase") {
    if (!codePattern.test(action.code)) return { error: "Проверьте код варианта." };
    if (!selection.trim() || /[{}]/.test(selection)) return { error: "Выделите фразу в HTML без переменных." };
    return { text: span(action.code, selection) };
  }
  const { options, separator } = action;
  if (!options.length || options.some(o => !codePattern.test(o.code) || !o.label.trim() || /[{}]/.test(o.label))
    || /[{}]/.test(separator)) return { error: "Проверьте коды, подписи вариантов и разделитель." };
  return { text: options.map(o => span(o.code, escapeText(o.label))).join(escapeText(separator)) };
}
