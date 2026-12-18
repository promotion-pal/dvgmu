import { create } from "@bufbuild/protobuf";
import {
  DocumentFieldSchema, ScenarioBindingSchema,
  type DocumentDraft, type DocumentField, type DocumentScenario, type DocumentSource, type DocumentTarget,
} from "@fesmu/contract/tasks/service/document_template_service_pb";
import { PlusIcon, XIcon } from "lucide-react";
import { useCallback, useState } from "react";
import { documentTemplates as api, taskCallOptions } from "@/features/tasks/api";
import { Button } from "@/shared/ui/button";
import { DictionaryData, dictionaryCard, selectClass } from "./dictionary-shared";
import { editDocumentField, showSourceOverrides } from "./document-fields";
import { documentNames, renameDocumentName, renameOptionCode } from "./document-markup";
import { ScenarioField } from "./scenario-fields";
import { ScenarioPreview } from "./scenario-preview";

const targetKey = (t?: DocumentTarget) => t ? [t.module, t.scenario, t.purpose].join("/") : "";
const card = dictionaryCard + " grid gap-3";
const label = "grid min-w-0 content-start gap-1.5 text-sm font-medium";
const load = (signal: AbortSignal) => api.listDocumentScenarios({}, { ...taskCallOptions, signal });
type Edit = (change: (draft: DocumentDraft) => void) => void;
type Props = { draft: DocumentDraft; edit: Edit; readOnly: boolean };

export function DocumentScenarios(props: Props) {
  return <DictionaryData load={load}>{({ scenarios }) =>
    <ScenarioEditor {...props} catalog={scenarios} />
  }</DictionaryData>;
}

function ScenarioEditor({ draft, edit, readOnly, catalog }: Props & { catalog: DocumentScenario[] }) {
  const [selected, select] = useState("");
  const [module, setModule] = useState("");
  const [scenario, setScenario] = useState("");
  const bound = draft.scenarios.map(b => targetKey(b.target));
  const current = bound.includes(selected) ? selected : bound[0];
  const choices = catalog.filter(c => !bound.includes(targetKey(c.target)));
  const modules = new Map(choices.map(c => [c.target!.module, c.moduleLabel]));
  const byModule = choices.filter(c => c.target!.module === module);
  const scenarios = new Map(byModule.map(c => [c.target!.scenario, c.scenarioLabel]));
  const active = catalog.find(c => targetKey(c.target) === current);
  const first = catalog.find(c => targetKey(c.target) === bound[0]);
  const firstSnapshot = draft.scenarios[0]?.snapshot;
  const binding = draft.scenarios[bound.indexOf(current)];
  const loadSources = useCallback(async (signal: AbortSignal) => {
    const get = async (item?: DocumentScenario) =>
      (await api.getDocumentSources(item?.target ?? {}, { ...taskCallOptions, signal })).sources;
    const primary = await get(first);
    const sources = active === first ? primary : await get(active);
    return { primary, sources };
  }, [active, first]);
  return <>
    <section className={card}>
      <h3 className="font-semibold">Наборы примеров</h3>
      {!readOnly && <p className="text-sm text-muted-foreground">Можно работать без набора или добавить вымышленные данные для пробного заполнения. Первый набор определяет основные источники полей.</p>}
      <div className="flex flex-wrap gap-2">
        {bound.map((key, index) => {
          const info = catalog.find(c => targetKey(c.target) === key);
          const title = info ? [info.moduleLabel, info.scenarioLabel, info.purposeLabel].join(" · ") : "Недоступно · " + key;
          return <div key={key} className={"flex min-w-0 items-center rounded-md border text-sm " + (key === current ? "border-primary bg-muted" : "")}>
            <button type="button" className="min-w-0 px-3 py-2 text-left wrap-anywhere" aria-pressed={key === current}
              onClick={() => select(key)}>{title}</button>
            {!readOnly && <Button type="button" size="icon" variant="ghost" aria-label={"Убрать набор " + title}
              onClick={() => edit(d => { d.scenarios.splice(index, 1); })}><XIcon /></Button>}
          </div>;
        })}
      </div>
      {!readOnly && choices.length > 0 && <div className="grid min-w-0 gap-3 md:grid-cols-[1fr_2fr_1.5fr]">
        <label className={label}>Раздел
          <select className={selectClass} value={module} onChange={e => { setModule(e.target.value); setScenario(""); }}>
            <option value="">Выберите раздел</option>
            {[...modules].map(([key, title]) => <option key={key} value={key}>{title}</option>)}
          </select>
        </label>
        <label className={label}>Сценарий
          <select className={selectClass} value={scenario} disabled={!module} onChange={e => setScenario(e.target.value)}>
            <option value="">Выберите сценарий</option>
            {[...scenarios].map(([key, title]) => <option key={key} value={key}>{title}</option>)}
          </select>
        </label>
        <label className={label}>Добавить набор
          <select className={selectClass} value="" disabled={!scenario} onChange={e => {
            const key = e.target.value;
            const target = choices.find(c => targetKey(c.target) === key)!.target;
            edit(d => { d.scenarios.push(create(ScenarioBindingSchema, { target })); });
            select(key); setModule(""); setScenario("");
          }}>
            <option value="" disabled>Выберите пример</option>
            {byModule.filter(c => c.target!.scenario === scenario).map(c =>
              <option key={targetKey(c.target)} value={targetKey(c.target)}>{c.purposeLabel}</option>)}
          </select>
        </label>
      </div>}
    </section>
    {readOnly && bound.length > 0 ? <ScenarioFields draft={draft} edit={edit} readOnly primary={firstSnapshot ?? []} sources={binding?.snapshot ?? []} index={bound.indexOf(current)} /> :
      <DictionaryData key={JSON.stringify([bound[0], current])} load={loadSources}>
        {({ primary, sources }) => <>
          <ScenarioFields draft={draft} edit={edit} readOnly={readOnly} primary={primary} sources={sources} index={bound.indexOf(current)} />
          {!readOnly && (!bound.length || active) && <div><ScenarioPreview draft={draft} scenario={active} sources={sources} /></div>}
        </>}
      </DictionaryData>}
  </>;
}

function compatible(f: DocumentField, s: DocumentSource) {
  return f.type === s.type && (!f.fallback || s.allowFallback) && (!["choice", "multi"].includes(f.type) ||
    (s.options.length === f.options.length && f.options.every(o => s.options.some(item => item.code === o.code))));
}

function ScenarioFields({ draft, edit, readOnly, primary, sources, index }: Props & {
  primary: DocumentSource[]; sources: DocumentSource[]; index: number;
}) {
  const overridesVisible = showSourceOverrides(draft, index);
  const names = draft.fields.map(f => f.name);
  const markers = documentNames(draft.html);
  const missing = markers.filter(name => !names.includes(name));
  const unused = names.filter(name => !markers.includes(name));
  function add(newNames: string[]) {
    edit(d => {
      for (const name of newNames) d.fields.push(create(DocumentFieldSchema, { name, label: name, source: "manual", type: "text" }));
    });
  }
  return <section className={card}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Поля шаблона · {names.length}</h3>
      {!readOnly && <Button type="button" variant="outline" disabled={names.length >= 100} onClick={() => {
        let n = names.length + 1;
        while (names.includes("field" + n)) n++;
        add(["field" + n]);
      }}><PlusIcon />Добавить поле</Button>}
    </div>
    {!!missing.length && !readOnly && <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted p-3 text-sm">
      <p className="min-w-0 flex-1 wrap-anywhere">Найдены переменные · {missing.join(", ")}</p>
      <Button type="button" size="sm" disabled={names.length + missing.length > 100} onClick={() => add(missing)}>Настроить поля</Button>
    </div>}
    {!!unused.length && <p className="text-sm wrap-anywhere text-muted-foreground">Добавьте в HTML или удалите поля · {unused.join(", ")}</p>}
    {overridesVisible && <div className="grid gap-3 rounded-lg bg-muted/40 p-3 sm:grid-cols-2">
      <p className="text-sm font-medium sm:col-span-2">Источники для выбранного набора</p>
      {draft.fields.map(f => {
        const overrides = draft.scenarios[index].sources;
        const key = Object.hasOwn(overrides, f.name) ? overrides[f.name] : "";
        const choices = sources.filter(s => compatible(f, s));
        const inherited = f.source === "manual" ? "Ручной ввод" : f.source === "constant" ? "Постоянное значение"
          : choices.find(s => s.key === f.source)?.label;
        return <label key={f.name} className={label}>{f.label || f.name}
          <select className={selectClass} value={key} disabled={readOnly} aria-invalid={!key && !inherited} onChange={e => edit(d => {
            const b = d.scenarios[index];
            if (e.target.value) b.sources = { ...b.sources, [f.name]: e.target.value };
            else delete b.sources[f.name];
          })}>
            <option value="">{inherited ? "Основной · " + inherited : "Выберите источник"}</option>
            {key && key !== "manual" && !choices.some(s => s.key === key) && <option value={key}>Недоступно · {key}</option>}
            <option value="manual">Ручной ввод</option>
            {choices.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>;
      })}
    </div>}
    {overridesVisible && <p className="text-sm font-medium">Общие настройки полей и основные источники</p>}
    {draft.fields.map((field, i) => <ScenarioField key={field.name} field={field} names={names} sources={primary} readOnly={readOnly}
      change={(patch, code) => edit(d => {
        if (patch?.name) d.html = renameDocumentName(d.html, field.name, patch.name);
        if (code) d.html = renameOptionCode(d.html, field.name, ...code);
        editDocumentField(d, i, patch);
      })} />)}
  </section>;
}
