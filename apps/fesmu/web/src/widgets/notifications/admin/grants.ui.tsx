import { useState } from "react";
import { create } from "@bufbuild/protobuf";
import { AccessSchema } from "@fesmu/contract/notification/service/center.service_pb";
import type { Access, Grant, Person } from "@fesmu/contract/notification/service/center.service_pb";
import { Button } from "@/shared/ui/button";
import { campaigns, canSend } from "./admin.api";
import { useAdminAction, useAdminQuery } from "./admin.fn";
import { departmentName, facultyName, personName, studentChoices } from "./admin.utils";
import { ChoiceList, DirectoryOptions, People, Selected } from "./audience.ui";
import { BackToJournal, ConfirmAction, QueryState } from "./controls.ui";

function toggle(ids: number[], id: number) {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

function EditGrant({ person, initial, back, saved }: {
  person: Person;
  initial?: Access;
  back: () => void;
  saved: (message: string) => void;
}) {
  const [scope, setScope] = useState(initial ?? create(AccessSchema));
  const { busy, error, run } = useAdminAction();
  const submit = (revoke: boolean) => run(async () => {
    await campaigns.setGrant({ person: { uuid: person.uuid }, access: revoke ? {} : scope.global ? { global: true } : scope });
    saved(`${person.name} · ${revoke ? "Доступ отозван" : "Права сохранены"}`);
  });
  return (
    <fieldset disabled={busy} className="grid min-w-0 gap-4 rounded-[1.25rem] border p-4" aria-busy={busy}>
      <div>
        <h3 className="text-xl font-medium">{personName(person)}</h3>
        <p className="text-sm text-muted-foreground">{person.uuid}</p>
      </div>
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={scope.global}
          onChange={(e) => setScope({ ...scope, global: e.target.checked })} />
        Разрешить рассылки по всему университету
      </label>
      {!scope.global && (
        <DirectoryOptions>
          {(dir) => {
            const faculties = studentChoices(dir.facets).filter((f) => !f.course);
            const changeFaculty = (id: number) => setScope({ ...scope, facultyCodes: toggle(scope.facultyCodes, id) });
            const changeDepartment = (id: number) => setScope({ ...scope, departmentIds: toggle(scope.departmentIds, id) });
            return (
              <>
                <div className="mb-4 flex flex-wrap gap-2" aria-live="polite">
                  {scope.facultyCodes.map((id) => (
                    <Selected key={id} label={faculties.find((f) => f.facultyCode === id)?.facultyName || `Факультет №${id}`}
                      remove={() => changeFaculty(id)} />
                  ))}
                  {scope.departmentIds.map((id) => (
                    <Selected key={`dept-${id}`} label={departmentName(id)} remove={() => changeDepartment(id)} />
                  ))}
                  {!canSend(scope) && <p className="text-muted-foreground">Выберите хотя бы одну аудиторию.</p>}
                </div>
                <div className="grid items-start gap-4 @min-[45rem]:grid-cols-2">
                  <ChoiceList label="Факультеты" options={faculties} name={facultyName} identify={(f) => f.facultyCode}
                    selected={(f) => scope.facultyCodes.includes(f.facultyCode)} toggle={(f) => changeFaculty(f.facultyCode)} />
                  <ChoiceList label="Подразделения" options={dir.departmentIds} name={departmentName} identify={(id) => id}
                    selected={(id) => scope.departmentIds.includes(id)} toggle={changeDepartment} />
                </div>
              </>
            );
          }}
        </DirectoryOptions>
      )}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => submit(false)} disabled={!canSend(scope)}>Сохранить права</Button>
        <Button variant="outline" onClick={back}>Отменить</Button>
        {initial && (
          <ConfirmAction trigger="Отозвать доступ" title="Отозвать право на рассылки?" disabled={busy}
            description={`${person.name} больше не сможет отправлять объявления. Отложенные рассылки не запустятся.`}
            onConfirm={() => submit(true)} />
        )}
      </div>
    </fieldset>
  );
}

function GrantList({ grants, reload }: { grants: Grant[]; reload: () => void }) {
  const [person, setPerson] = useState<Person>();
  const [search, setSearch] = useState(false);
  const [message, setMessage] = useState("");
  if (person) return (
    <EditGrant person={person} initial={grants.find((g) => g.person?.uuid === person.uuid)?.access}
      back={() => setPerson(undefined)} saved={(text) => {
        setMessage(text);
        setPerson(undefined);
        setSearch(false);
        reload();
      }} />
  );
  return (
    <div className="grid gap-4">
      {message && <p role="status" className="text-success">{message}</p>}
      <Button className="justify-self-start" aria-expanded={search} variant={search ? "outline" : "default"}
        onClick={() => { setMessage(""); setSearch(!search); }}>
        {search ? "Закрыть поиск" : "Выбрать сотрудника"}
      </Button>
      {search && <People grantCandidates choice={(p) => ({ selected: false, pick: () => setPerson(p) })} />}
      {!grants.length && <p className="text-muted-foreground">Сейчас рассылки доступны только администраторам.</p>}
      <ul className="divide-y">
        {grants.map(({ person, access }) => person && access && (
          <li key={person.uuid} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="min-w-0">
              <h3 className="font-medium">{personName(person)}</h3>
              <p className="text-sm text-muted-foreground">
                {access.global ? "Весь университет" : `Факультеты — ${access.facultyCodes.length} · Подразделения — ${access.departmentIds.length}`}
              </p>
            </div>
            <Button variant="outline" aria-label={`Изменить права — ${person.name}`} onClick={() => setPerson(person)}>Изменить</Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Permissions() {
  const grants = useAdminQuery("grants", (signal) => campaigns.listGrants({}, { signal }));
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-2xl font-medium">Права на рассылки</h2>
        <BackToJournal />
      </div>
      <p className="text-muted-foreground">Сотрудникам и преподавателям можно назначить аудитории. У администраторов уже есть полный доступ.</p>
      <QueryState query={grants}>
        {({ items }) => <GrantList grants={items} reload={grants.refresh} />}
      </QueryState>
    </>
  );
}
