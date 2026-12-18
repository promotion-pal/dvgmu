import type { DocumentDraft, DocumentField } from "@fesmu/contract/tasks/service/document_template_service_pb";

export function editDocumentField(draft: DocumentDraft, index: number, patch?: Partial<DocumentField>) {
  const before = draft.fields[index];
  const after = patch && { ...before, ...patch };
  if (after) {
    draft.fields[index] = after;
  } else {
    draft.fields.splice(index, 1);
  }
  if (after?.name === before.name && after.type === before.type) return;
  if (draft.fields.some(f => f !== after && f.name === before.name)) return;
  for (const binding of draft.scenarios) {
    const { sources } = binding;
    if (!Object.hasOwn(sources, before.name)) continue;
    if (after && after.type === before.type && !Object.hasOwn(sources, after.name)) {
      binding.sources = { ...sources, [after.name]: sources[before.name] };
    }
    delete binding.sources[before.name];
  }
}

export function showSourceOverrides(draft: DocumentDraft, index: number) {
  const scenario = draft.scenarios[index];
  return !!scenario && (index > 0 || Object.keys(scenario.sources).length > 0);
}
