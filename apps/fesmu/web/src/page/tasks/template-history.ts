import type { DocumentDraft, DocumentTemplate } from "@fesmu/contract/tasks/service/document_template_service_pb";

type Snapshot = { draft: DocumentDraft; serviceIds: bigint[] };
export type CodeSelection = [start: number, end: number, direction: "forward" | "backward" | "none"];
export type CodeEdit = {
  language: "html" | "css";
  before: CodeSelection;
  after: CodeSelection;
  inputType?: string;
  time: number;
};
type Step = { before: Snapshot; after: Snapshot; code?: CodeEdit };
type History = {
  current: Snapshot;
  undo: Step[];
  redo: Step[];
  restored?: { language: CodeEdit["language"]; selection: CodeSelection };
};

export function templateHistory(template: DocumentTemplate): History {
  return { current: { draft: template.draft!, serviceIds: template.services?.serviceIds ?? [] }, undo: [], redo: [] };
}

export function recordEdit(history: History, after: Snapshot, code?: CodeEdit): History {
  const last = history.undo.at(-1);
  const previous = last?.code;
  if (last && previous && code?.inputType && !history.restored && !history.redo.length &&
    ["insertText", "deleteContentBackward", "deleteContentForward"].includes(code.inputType) &&
    code.language === previous.language && code.inputType === previous.inputType &&
    code.time - previous.time < 750 && code.before[0] === code.before[1] && code.before[0] === previous.after[0]) {
    const merged = { before: last.before, after, code: { ...code, before: previous.before } };
    return { current: after, undo: [...history.undo.slice(0, -1), merged], redo: [] };
  }
  return { current: after, undo: [...history.undo.slice(-49), { before: history.current, after, code }], redo: [] };
}

export function moveHistory(history: History, direction: "undo" | "redo"): History {
  const step = history[direction].at(-1);
  if (!step) return history;
  const undoing = direction === "undo";
  const side = undoing ? "before" : "after";
  return {
    current: step[side],
    undo: undoing ? history.undo.slice(0, -1) : [...history.undo, step],
    redo: undoing ? [...history.redo, step] : history.redo.slice(0, -1),
    restored: step.code && { language: step.code.language, selection: step.code[side] },
  };
}

export function historyShortcut(e: Pick<KeyboardEvent, "code" | "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "isComposing">) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing) return;
  if (e.code === "KeyZ" || e.key.toLowerCase() === "z") return e.shiftKey ? "redo" : "undo";
  if (e.ctrlKey && !e.shiftKey && (e.code === "KeyY" || e.key.toLowerCase() === "y")) return "redo";
}
