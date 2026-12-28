const indent = "  ";

export function indentTemplate(value: string, start: number, end: number, outdent: boolean) {
  if (start === end && !outdent) {
    const caret = start + indent.length;
    return { value: value.slice(0, start) + indent + value.slice(end), start: caret, end: caret };
  }

  const first = value.slice(0, start).lastIndexOf("\n") + 1;
  const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const newline = value.indexOf("\n", last);
  const limit = newline === -1 ? value.length : newline;
  let nextStart = start;
  let nextEnd = end;
  const block = value.slice(first, limit).replace(/^(?: {1,2}|\t)?/gm, (prefix, offset) => {
    const position = first + offset;
    const shift = (point: number) => outdent ? -Math.min(prefix.length, point - position) : indent.length;
    if (offset === 0) nextStart += shift(start);
    nextEnd += shift(end);
    return outdent ? "" : indent + prefix;
  });
  return { value: value.slice(0, first) + block + value.slice(limit), start: nextStart, end: nextEnd };
}
