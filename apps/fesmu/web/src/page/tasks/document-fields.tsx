import { create } from "@bufbuild/protobuf";
import type { Service } from "@fesmu/contract/tasks/entity/service_pb";
import { DocumentFieldSchema, type DocumentDraft, type DocumentMdmSource } from "@fesmu/contract/tasks/service/document_template_service_pb";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/shared/ui/accordion";
import { Button } from "@/shared/ui/button";
import { dictionaryCard } from "./dictionary-shared";
import { DocumentFieldEditor } from "./document-field-editor";
import { sourceGroups } from "./document-field-values";
import { documentNames, renameDocumentName, renameOptionCode } from "./document-markup";
import { documentServiceName } from "./document-task-values";

export function DocumentFields({ draft, edit, readOnly, sources, services, serviceIds }: {
  services: Service[];
  serviceIds?: bigint[];
  sources: DocumentMdmSource[];
  draft: DocumentDraft;
  edit: (change: (draft: DocumentDraft) => void) => void;
  readOnly: boolean;
}) {
  const [expanded, setExpanded] = useState<string[]>([]);
  const [openMenu, setOpenMenu] = useState<string>();
  const catalog = sourceGroups(sources);
  const serviceNames = new Map(services.map(item => [String(item.id), documentServiceName(item)]));
  const selectedServices = serviceIds?.map(String);
  const names = draft.fields.map(f => f.name);
  const markers = documentNames(draft.html);
  const missing = markers.filter(name => !names.includes(name));
  const unused = names.filter(name => !markers.includes(name));
  function add(newNames: string[]) {
    edit(d => {
      for (const name of newNames) d.fields.push(create(DocumentFieldSchema, { name, label: name, type: "text" }));
    });
  }
  return <section className={dictionaryCard + " grid gap-3"}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Поля шаблона · {names.length}</h3>
      {!readOnly && <Button type="button" variant="outline" disabled={names.length >= 100} onClick={() => {
        let n = names.length + 1;
        while (names.includes("field" + n)) n++;
        const name = "field" + n;
        add([name]);
        setExpanded(current => [...current.filter(value => names.includes(value)), name]);
      }}><PlusIcon />Добавить поле</Button>}
    </div>
    {!!missing.length && !readOnly && <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted p-3 text-sm">
      <p className="min-w-0 flex-1 wrap-anywhere">Найдены переменные · {missing.join(", ")}</p>
      <Button type="button" size="sm" disabled={names.length + missing.length > 100} onClick={() => add(missing)}>Настроить поля</Button>
    </div>}
    {!!unused.length && <p className="text-sm wrap-anywhere text-muted-foreground">Добавьте в HTML или удалите поля · {unused.join(", ")}</p>}
    {!!names.length && <Accordion type="multiple" value={expanded} className="min-w-0 rounded-lg border"
      onValueChange={next => { setExpanded(next); setOpenMenu(undefined); }}>
      {draft.fields.map((field, i) => (
        <AccordionItem key={field.name} value={field.name} className="min-w-0">
          <AccordionTrigger className="min-w-0 items-center gap-3 px-3 py-2.5 hover:bg-muted/50 hover:no-underline aria-expanded:bg-muted">
            <span className="min-w-0 wrap-anywhere">{field.label.trim() || field.name}</span>
          </AccordionTrigger>
          <AccordionContent className="px-3 pt-3">
            <DocumentFieldEditor catalog={catalog} field={field} names={names} readOnly={readOnly}
              serviceNames={serviceNames} serviceIds={selectedServices}
              openMenu={openMenu} onMenuChange={(menu, open) => setOpenMenu(current => open ? menu : current === menu ? undefined : current)}
              change={(patch, code) => {
                const renamed = patch?.name;
                if (renamed) setExpanded(current => current.map(name => name === field.name ? renamed : name));
                if (!patch) setExpanded(current => current.filter(name => name !== field.name));
                edit(d => {
                  if (patch?.name) d.html = renameDocumentName(d.html, field.name, patch.name);
                  if (code) d.html = renameOptionCode(d.html, field.name, ...code);
                  if (patch) Object.assign(d.fields[i], patch);
                  else d.fields.splice(i, 1);
                });
              }} />
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>}
  </section>;
}
