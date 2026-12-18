import { optionTag } from "./document-markup.ts";

const allowedTag = /<\/?(?:p|span|div|h[1-6]|br|hr|table|tr|th|td|thead|tbody|tfoot|b|i|u|strong|em|ul|ol|li|small|sup|sub|section|article|header|footer|main)(?:\s+class\s*=\s*(?:"[\w -]+"|'[\w -]+'|[\w-]+))?\s*\/?>|</gi;

export function documentPreview(html: string, css: string) {
  const body = html
    .replace(optionTag, "<span>")
    .replace(allowedTag, tag => tag === "<" ? "&lt;" : tag)
    .replace(/\{\{\s*([a-zA-Z_]\w{0,63})\s*\}\}/g, "$1");
  const styles = css.replaceAll("<", "\\3c ").replace(/@page\s*\{([^{}]*)\}/gi, (_, rules: string) => {
    const padding = rules.split(";").filter(rule => /^\s*margin(?:-(top|right|bottom|left))?\s*:/i.test(rule))
      .map(rule => rule.replace(/margin/i, "padding")).join(";");
    return `html { ${padding} }`;
  });
  return `<!doctype html><html lang="ru"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>html { box-sizing: border-box; width: 210mm; min-height: 297mm; background: white; color: black; } body { margin: 0; } ${styles}</style>
</head><body>${body}</body></html>`;
}
