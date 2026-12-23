import { clone } from "@bufbuild/protobuf";
import { ConnectError, createClient } from "@connectrpc/connect";
import { UserService } from "@fesmu/contract/mdm/service/user.service_pb";
import { HallRulesSchema, HallService, HallSettingsSchema, type HallSettings, type HallRules } from "@fesmu/contract/fesmu/service/v1/hall.service_pb";
import { useEffect, useState } from "react";
import { useAccessDirectory } from "@/page/tasks/use-access-directory";
import { connectTransport } from "@/shared/config/api";
import { CommonFilterSelect } from "@/shared/components/filter";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { buildHallOptions } from "./schedule_hall.utils";
import type { Hall } from "./schedule_hall.schema";

const client = createClient(HallService, connectTransport);
const mdm = createClient(UserService, connectTransport);
const select = "mt-1 block min-h-11 w-full min-w-0 rounded-md border border-input bg-background p-2 text-base aria-invalid:border-destructive dark:bg-muted";
const roles = new Map([["STUDENT", "Студенты"], ["STAFF", "Сотрудники"], ["TEACHER", "Преподаватели"], ["ADMIN", "Администраторы"]]);

const ruleLabel = "flex min-h-11 items-center gap-2 rounded-xl px-2 py-1 has-[:enabled]:cursor-pointer has-[:enabled]:hover:bg-action-hover has-[:focus-visible]:bg-action-hover";

function List({ title, options, values, update }: {
    title: string; options: Map<string, string>; values: string[]; update: (ids: string[]) => void;
}) {
    return <div className="space-y-1">
        <label>{title}<select className={select} value="" onChange={e => update([...values, e.target.value])}>
            <option value="" disabled>Добавить</option>
            {[...options].filter(([key]) => !values.includes(key)).map(([key, name]) =>
                <option key={key} value={key}>{name}</option>)}
        </select></label>
        {values.map(id => <div key={id} className="portal-action-row flex items-center justify-between gap-2 rounded-xl ps-2">
            {options.get(id) || id}
            <Button type="button" size="sm" variant="ghost" className="hover:text-destructive" onClick={() => update(values.filter(v => v !== id))}>Убрать</Button>
        </div>)}
    </div>;
}

export function HallSettingsPanel({ halls, reload }: { halls: Hall[]; reload: () => Promise<void> }) {
    const [open, toggle] = useState(false);
    return <details className="mb-4 rounded-2xl border border-divider px-4 text-sm wrap-anywhere open:pb-4" onToggle={e => { if (e.currentTarget.open) toggle(true); }}>
        <summary className="portal-action-row -mx-4 cursor-pointer rounded-xl px-4 py-3 text-base font-semibold text-brand">Правила бронирования</summary>
        {open && <Editor halls={halls} reload={reload} />}
    </details>;
}

function Editor({ halls, reload }: { halls: Hall[]; reload: () => Promise<void> }) {
    const [config, setConfig] = useState<HallSettings>();
    const [scope, setScope] = useState("");
    const [groups, setGroups] = useState(new Map<string,string>());
    const [error, fail] = useState("");
    const [message, show] = useState("");
    const [busy, saving] = useState(false);
    const [dirty, change] = useState(false);
    const [revision, refresh] = useState(0);
    const { users, directoryError } = useAccessDirectory();
    useEffect(() => {
        const c = new AbortController();
        const signal = c.signal;
        client.hallSettingsFetch({}, { signal }).then(data => {
            if (!signal.aborted) { setConfig(data); change(false); show(""); }
        }, () => { if (!signal.aborted) show("Не удалось загрузить правила."); });
        mdm.userPermissionGroupFetch({}, { signal }).then(data => {
            if (!signal.aborted) { setGroups(new Map(data.groups.map(g => [String(g.id), g.name]))); fail(""); }
        }, () => { if (!signal.aborted) fail("Справочник групп недоступен."); });
        return () => c.abort();
    }, [revision]);
    const people = new Map([...users].map(([id,u]) => [id, [u.lastName,u.firstName,u.patronymic].filter(Boolean).join(" ")]));
    const inherited = !!scope && !config?.overrides[scope];
    const rules = config?.overrides[scope] ?? config?.defaults;
    function edit(fn: (data: HallSettings) => void) {
        if (!config) return;
        const next = clone(HallSettingsSchema, config);
        fn(next);
        setConfig(next);
        change(true);
        show("");
    }
    function patch(data: Partial<HallRules>) {
        edit(next => Object.assign(scope ? next.overrides[scope] : next.defaults!, data));
    }
    async function save() {
        if (!config || busy) return;
        saving(true);
        try {
            const updated = await client.hallSettingsSave(config);
            setConfig(updated);
            change(false);
            show("Правила сохранены.");
            await reload();
        } catch (e) { show(ConnectError.from(e).rawMessage); }
        finally { saving(false); }
    }
    const limited = !!rules && (rules.applicantRoles.length + rules.applicantGroups.length > 0);
    return <div className="mt-4 space-y-3">
        <fieldset className="grid min-w-0 grid-cols-1 gap-3" disabled={busy}>
            <CommonFilterSelect searchable wrap label="Область действия" allLabel="Общие правила" disabled={busy}
                value={scope || undefined} onChange={next => setScope(next ?? "")}
                options={buildHallOptions(halls).map(({ value, title }) => ({
                    value, label: config?.overrides[value] ? title + " · свои правила" : title,
                }))} />
            {!!scope && rules && (inherited
                ? <Button type="button" variant="outline" onClick={() => edit(n => n.overrides[scope] = clone(HallRulesSchema, rules))}>Создать отдельные правила на основе общих</Button>
                : <Button type="button" variant="outline" onClick={() => edit(n => { delete n.overrides[scope]; })}>Вернуть общие правила</Button>)}
            <p>{!scope ? "Изменения затронут помещения без отдельных правил." : inherited ? "Действуют общие правила." : "Общие изменения не затронут это помещение."}</p>
            {(error || directoryError) && <p role="alert" className="text-destructive">{error} {directoryError && "Не удалось получить сотрудников."} Сохранённые ограничения остаются в силе.</p>}
            {rules && <fieldset disabled={inherited} className="portal-pair min-w-0 disabled:opacity-80">
                <section className="grid grid-cols-1 content-start gap-3 rounded-lg border p-3">
                    <h3 className="font-semibold">Кто может подать</h3>
                    <p>Подходит любая выбранная роль или группа. Пустые списки разрешают подачу всем вошедшим.</p>
                    <List title="Роли" options={roles} values={rules.applicantRoles} update={applicantRoles => patch({ applicantRoles })} />
                    <List title="Группы МДМ" options={groups} values={rules.applicantGroups.map(String)} update={ids => patch({ applicantGroups: ids.map(BigInt) })} />
                    <label className={ruleLabel}><input type="checkbox" disabled={limited} checked={!limited && !rules.loginRequired} onChange={e => patch({ loginRequired: !e.target.checked })} /> Разрешить подачу без входа</label>
                    {limited && <p>Для проверки роли или группы нужен вход.</p>}
                </section>
                <section className="grid grid-cols-1 content-start gap-3 rounded-lg border p-3">
                    <h3 className="font-semibold">Согласование</h3>
                    <p>Требуется право управления залами. Пустые списки допускают всех с этим правом.</p>
                    <List title="Согласующие" options={people} values={rules.reviewers} update={reviewers => patch({ reviewers })} />
                    <List title="Группы согласующих" options={groups} values={rules.reviewerGroups.map(String)} update={ids => patch({ reviewerGroups: ids.map(BigInt) })} />
                    <label>Срок рассмотрения новых заявок в часах, 0 — без срока<Input type="number" min={0} max={87600} value={rules.reviewHours} onChange={e => patch({ reviewHours: Number(e.target.value) })} /></label>
                    <label className={ruleLabel}><input type="checkbox" checked={!rules.allowCompeting} onChange={e => patch({ allowCompeting: !e.target.checked })} /> Резервировать время до решения</label>
                    {!rules.allowCompeting && <label className={ruleLabel}><input type="checkbox" checked={rules.classPriority} onChange={e => patch({ classPriority: e.target.checked })} /> Разрешить занятия и тестирования поверх заявок на рассмотрении</label>}
                    <p className="text-sm text-muted-foreground">Подтверждённая бронь сохраняется до решения ответственного. Автоматической отмены при публикации занятий нет. Заявку на рассмотрении можно одобрить только после устранения пересечения.</p>
                    <p>Срок не закрывает заявку автоматически. Без резерва возможны несколько заявок, одобрить можно одну.</p>
                </section>
                <section className="grid grid-cols-1 content-start gap-3 rounded-lg border p-3">
                    <h3 className="font-semibold">Отмена</h3>
                    <label className={ruleLabel}><input type="checkbox" checked={rules.ownerCancel} onChange={e => patch({ ownerCancel: e.target.checked })} /> Разрешить автору в личном кабинете</label>
                    <label className={ruleLabel}><input type="checkbox" checked={!rules.disableStaffCancel} onChange={e => patch({ disableStaffCancel: !e.target.checked })} /> Разрешить согласующим</label>
                    <label className={ruleLabel}><input type="checkbox" checked={rules.reasonRequired} onChange={e => patch({ reasonRequired: e.target.checked })} /> Требовать причину</label>
                    <label>Минимум часов до начала, 0 — без запаса времени<Input type="number" min={0} max={87600} value={rules.cancelHours} onChange={e => patch({ cancelHours: Number(e.target.value) })} /></label>
                    <p>Время Владивостока. Автор может отменить только до начала. При нуле для согласующего нет ограничения по времени.</p>
                </section>
                <section className="grid grid-cols-1 content-start gap-3 rounded-lg border p-3">
                    <h3 className="font-semibold">Календарь занятости</h3>
                    <label className={ruleLabel}><input type="checkbox" checked={!rules.privateCalendar} onChange={e => patch({ privateCalendar: !e.target.checked })} /> Показывать занятость без входа</label>
                    <label className={ruleLabel}><input type="checkbox" checked={!rules.hideTitle} onChange={e => patch({ hideTitle: !e.target.checked })} /> Показывать название мероприятия</label>
                    <label className={ruleLabel}><input type="checkbox" checked={!rules.hideReview} onChange={e => patch({ hideReview: !e.target.checked })} /> Передавать роль заявителя, комментарий, имя и дату решения</label>
                    <p>Контакты и имя организатора всегда скрыты в календаре занятости.</p>
                </section>
            </fieldset>}
        </fieldset>
        <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={!dirty || busy} onClick={save}>Сохранить все изменения</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => {
                if (!dirty || window.confirm("Сбросить несохранённые изменения?")) { setConfig(undefined);refresh(n => n+1); }
            }}>Загрузить заново</Button>
        </div>
        <p role="status">{message || (dirty ? "Есть несохранённые изменения." : "")}</p>
    </div>;
}
