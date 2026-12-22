import { useState } from "react";
import { Check, Plus, X } from "lucide-react";
import { create } from "@bufbuild/protobuf";
import { AudienceSchema } from "@fesmu/contract/notification/service/center.service_pb";
import type { Audience, Directory, Person } from "@fesmu/contract/notification/service/center.service_pb";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { campaigns } from "./admin.api";
import { useAdminQuery } from "./admin.fn";
import { departmentName, facetKey, facetName, hasAudience, personName, studentChoices } from "./admin.utils";
import { Pages, QueryState } from "./controls.ui";

const pageSize = 10;

export function People({ choice, grantCandidates = false }: { grantCandidates?: boolean; choice: (person: Person) => { selected: boolean; pick: () => void } }) {
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const search = useAdminQuery(`${offset}:${query}`, (signal) =>
    campaigns.searchDirectory({ query, offset, limit: pageSize, grantCandidates }, { signal }), 300);
  return (
    <div className="grid gap-2">
      <label className="grid gap-1">
        Поиск по ФИО
        <Input maxLength={100} type="search" className="rounded-full" onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }} value={query} onChange={(e) => {
          setQuery(e.target.value);
          setOffset(0);
        }} />
      </label>
      <QueryState query={search}>
        {({ people, nextOffset }) => (
          <>
            {!people.length && <p className="text-muted-foreground">Пользователи не найдены.</p>}
            {people.map((person) => {
              const { selected, pick } = choice(person);
              return <Option key={person.uuid} selected={selected} pick={pick} label={personName(person)} />;
            })}
            <Pages offset={offset} next={nextOffset} size={pageSize} change={setOffset} />
          </>
        )}
      </QueryState>
    </div>
  );
}

function Option({ label, selected, pick }: { label: string; selected: boolean; pick: () => void }) {
  return (
    <Button type="button" className="w-full justify-start rounded-lg py-2 text-left font-normal"
      variant="ghost" aria-pressed={selected} onClick={pick}>
      {selected ? <Check className="text-brand" /> : <Plus />}
      <span className="min-w-0">{label}</span>
    </Button>
  );
}

export function ChoiceList<T>({ label, options, identify, name, selected, toggle }: {
  label: string;
  options: T[];
  identify: (item: T) => string | number;
  name: (item: T) => string;
  selected: (item: T) => boolean;
  toggle: (item: T) => void;
}) {
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const matches = options.filter((item) => name(item).toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="grid gap-2">
      <label className="grid gap-1">{label}
        <Input type="search" className="rounded-full" onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }} value={query} onChange={(e) => {
          setQuery(e.target.value);
          setOffset(0);
        }} />
      </label>
      {!matches.length && <p className="text-muted-foreground">По вашему запросу ничего не найдено.</p>}
      <div>
        {matches.slice(offset, offset + pageSize).map((item) => (
          <Option key={identify(item)} selected={selected(item)} pick={() => toggle(item)} label={name(item)} />
        ))}
      </div>
      <Pages offset={offset} next={offset + pageSize < matches.length ? offset + pageSize : 0} size={pageSize} change={setOffset} />
    </div>
  );
}

export function Selected({ label, remove }: { label: string; remove: () => void }) {
  return (
    <Button type="button" variant="outline" aria-label={`Убрать «${label}»`} onClick={remove}>
      <span className="min-w-0">{label}</span><X />
    </Button>
  );
}

export function DirectoryOptions({ children }: { children: (data: Directory) => React.ReactNode }) {
  const directory = useAdminQuery("facets", (signal) =>
    campaigns.searchDirectory({ includeFacets: true, limit: 1 }, { signal }));
  return <QueryState query={directory}>{children}</QueryState>;
}

export function AudiencePicker({ global, audience, people, change }: {
  global: boolean;
  audience: Audience;
  people: Person[];
  change: (audience: Audience, people: Person[]) => void;
}) {
  const [mode, setMode] = useState("Люди");
  const { userUuids, students, departmentIds, everyone } = audience;
  const togglePerson = (id: string, person?: Person) => {
    const remove = userUuids.includes(id);
    change({ ...audience, userUuids: remove ? userUuids.filter((uuid) => uuid !== id) : [...userUuids, id] },
      !remove && person ? [...people, person] : people.filter((p) => p.uuid !== id));
  };
  const toggleDepartment = (id: number) => change({
    ...audience, departmentIds: departmentIds.includes(id) ? departmentIds.filter((x) => x !== id) : [...departmentIds, id],
  }, people);
  const hasFacet = (f: typeof students[number]) => students.some((item) => facetKey(item) === facetKey(f));
  const toggleFacet = (f: typeof students[number]) => change({
    ...audience, students: hasFacet(f) ? students.filter((item) => facetKey(item) !== facetKey(f)) : [...students, f],
  }, people);
  return (
    <div className="grid min-w-0 gap-4">
      <div>
        <h3 className="text-lg font-medium">Получатели</h3>
        <p className="text-sm text-muted-foreground">При пересечении списков каждый получит одно сообщение.</p>
      </div>
      <div aria-live="polite" className="flex flex-wrap gap-2">
        {everyone && <Selected label="Весь университет" remove={() => change(create(AudienceSchema), [])} />}
        {userUuids.map((id) => {
          const person = people.find((item) => item.uuid === id);
          return <Selected key={id} label={person ? personName(person) : id} remove={() => togglePerson(id)} />;
        })}
        {students.map((f) => <Selected key={facetKey(f)} label={facetName(f)} remove={() => toggleFacet(f)} />)}
        {departmentIds.map((id) => <Selected key={id} label={departmentName(id)} remove={() => toggleDepartment(id)} />)}
        {!hasAudience(audience) && <p className="text-muted-foreground">Пока никто не выбран.</p>}
      </div>
      {!everyone && (
        <>
          <div className="flex flex-wrap gap-2">
            {["Люди", "Студенты", "Подразделения"].map((item) => (
              <Button key={item} type="button" variant={mode === item ? "default" : "outline"}
                aria-pressed={mode === item} onClick={() => setMode(item)}>{item}</Button>
            ))}
            {global && !hasAudience(audience) && (
              <Button type="button" variant="outline" onClick={() => change(create(AudienceSchema, { everyone: true }), [])}>
                Весь университет
              </Button>
            )}
          </div>
          {mode === "Люди" ? (
            <People choice={(p) => ({ selected: userUuids.includes(p.uuid), pick: () => togglePerson(p.uuid, p) })} />
          ) : (
            <DirectoryOptions>
              {(dir) => mode === "Студенты" ? (
                <ChoiceList key="students" label="Факультет, курс или группа" options={studentChoices(dir.facets)}
                  identify={facetKey} name={facetName} selected={hasFacet} toggle={toggleFacet} />
              ) : (
                <ChoiceList key="departments" label="Подразделение" options={dir.departmentIds}
                  identify={(id) => id} name={departmentName} selected={(id) => departmentIds.includes(id)} toggle={toggleDepartment} />
              )}
            </DirectoryOptions>
          )}
        </>
      )}
    </div>
  );
}
