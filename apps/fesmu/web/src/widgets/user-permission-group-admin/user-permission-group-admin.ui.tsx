import { Link } from "react-router-dom";
import { useState } from "react";
import type { ComponentProps, FC } from "react";
import { CheckIcon, PencilIcon, Trash2Icon, UsersIcon } from "lucide-react";
import type { UserPermissionGroup } from "@fesmu/contract/mdm/entity/user.entity_pb";
import {
    ACTION_LABEL,
    LK_ACTIONS,
    PURCHASE_PERMISSIONS,
    PURCHASE_PERMISSION_GROUPS,
    PermissionAction,
    SECTIONS,
    SECTION_GROUPS,
    hasSingleSectionAction,
    perm,
    purchasePerm,
    sectionToggleAction,
} from "@/shared/config/permissions";
import { CommonControlState } from "@/shared/components/state/control-state";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Switch } from "@/shared/ui/switch";
import { Textarea } from "@/shared/ui/textarea";
import { groupLabels, sectionIsOpen, toggleSectionAction, toggleSections } from "./user-permission-group-admin.fn";
import type { UserPermissionGroupDraft } from "./user-permission-group-admin.fn";

interface UserPermissionGroupListProps extends ComponentProps<typeof CommonControlState> {
    list: UserPermissionGroup[];
    counts: Map<bigint, number>;
    onEdit: (group: UserPermissionGroup) => void;
    onDelete: (group: UserPermissionGroup) => void;
}
const UserPermissionGroupList: FC<UserPermissionGroupListProps> = ({ list, counts, onEdit, onDelete, ...state }) => (
    <CommonControlState {...state}>
        <section className="portal-pair" aria-label="Группы прав">
            {list.map((group) => {
                const labels = groupLabels(group.permissions);
                const count = counts.get(group.id) ?? 0;
                return (
                    <article key={group.id.toString()} className="portal-action-card flex flex-col gap-4 rounded-2xl border bg-card p-4 wrap-anywhere">
                        <header className="space-y-1">
                            <h2 className="h4">{group.name}</h2>
                            {group.description && <p className="text-sm text-muted-foreground">{group.description}</p>}
                        </header>
                        {labels.length ? (
                            <ul aria-label="Разрешения" className="space-y-2">
                                {labels.map((label) => (
                                    <li key={label} className="flex items-start gap-2">
                                        <CheckIcon aria-hidden="true" className="mt-1 size-4 shrink-0 text-brand" />
                                        <span>{label}</span>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className="text-sm text-muted-foreground">Нет прав разделов портала</p>
                        )}
                        <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                            <Button asChild size="sm" variant="secondary">
                                <Link to={`?tab=roles&group=${group.id}`} aria-label={`Участники (${count}) группы «${group.name}»`}>
                                    <UsersIcon aria-hidden="true" />
                                    Участники ({count})
                                </Link>
                            </Button>
                            <div className="flex flex-wrap gap-1">
                                <Button variant="ghost" size="icon" aria-label={`Изменить «${group.name}»`} onClick={() => onEdit(group)}>
                                    <PencilIcon aria-hidden="true" />
                                </Button>
                                <Button variant="ghost" size="icon" className="text-destructive hover:text-destructive" aria-label={`Удалить «${group.name}»`} onClick={() => onDelete(group)}>
                                    <Trash2Icon aria-hidden="true" />
                                </Button>
                            </div>
                        </footer>
                    </article>
                );
            })}
        </section>
    </CommonControlState>
);

type PermissionToggleProps = ComponentProps<typeof Switch> & {
    title: string;
    description?: string;
    code: string;
};

function PermissionToggle({ title, description, code, ...props }: PermissionToggleProps) {
    return (
        <label className="portal-action-row flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 wrap-anywhere">
            <span className="flex min-w-0 flex-[1_1_12rem] flex-col gap-1">
                <span className={props.checked ? "font-medium" : undefined}>{title}</span>
                {description && <span className="text-sm text-muted-foreground">{description}</span>}
                <code className="text-sm text-muted-foreground">{code}</code>
            </span>
            <Switch {...props} />
        </label>
    );
}

/** Разделы по группам: переключатель открывает раздел (просмотр), у
 *  открытого — второй переключатель «Изменение». У группы — «всё сразу». */
const SectionsPicker: FC<{ value: string[]; onChange: (codes: string[]) => void }> = ({ value, onChange }) => (
    <div className="flex flex-col gap-3">
        {SECTION_GROUPS.map((group) => {
            const sections = SECTIONS.filter((s) => s.group === group);
            const opened = sections.filter((s) => sectionIsOpen(value, s.key)).length;
            return (
                <section key={group} className="rounded-xl border">
                    <label className="portal-action-row flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-2 rounded-t-xl bg-brand/5 px-3 py-2">
                        <span className="text-sm font-medium">
                            {group}
                            <span className="ml-2 text-sm font-normal text-muted-foreground">
                                {opened} из {sections.length}
                            </span>
                        </span>
                        <Switch
                            aria-label={`${group}: все разделы`}
                            checked={opened === sections.length}
                            onCheckedChange={(on) => onChange(toggleSections(value, sections.map((s) => s.key), on))}
                        />
                    </label>
                    <ul className="divide-y">
                        {sections.map((section) => {
                            const canFetch = sectionIsOpen(value, section.key);
                            const canPost = value.includes(perm(section.key, PermissionAction.POST));
                            const title = section.short ?? section.label;
                            const single = hasSingleSectionAction(section.key);
                            const action = sectionToggleAction(section.key);
                            const editTitle = section.postLabel ?? ACTION_LABEL[PermissionAction.POST];
                            return (
                                <li key={section.key}>
                                    <PermissionToggle
                                        title={title}
                                        description={section.description}
                                        code={perm(section.key, action)}
                                        aria-label={single ? section.label : `${section.label}: открыть раздел`}
                                        checked={canFetch}
                                        onCheckedChange={(on) => onChange(toggleSectionAction(value, section.key, action, on))}
                                    />
                                    {!single && canFetch && (
                                        <div className="ml-6 border-l-2 border-brand">
                                            <PermissionToggle
                                                title={editTitle}
                                                code={perm(section.key, PermissionAction.POST)}
                                                aria-label={`${section.label}: ${editTitle}`}
                                                checked={canPost}
                                                onCheckedChange={(on) => onChange(toggleSectionAction(value, section.key, PermissionAction.POST, on))}
                                            />
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                </section>
            );
        })}
        <section className="rounded-xl border">
            <h4 className="rounded-t-xl bg-muted px-3 py-2 font-medium">Дежурства, тестирование и клиника</h4>
            {Object.entries(LK_ACTIONS).map(([code, label]) => (
                <label key={code} className="portal-action-row flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2">
                    {label}
                    <Switch checked={value.includes(code)} onCheckedChange={(on) =>
                        onChange(on ? [...value, code].sort() : value.filter(v => v !== code))} />
                </label>
            ))}
        </section>
        <p className="text-sm text-muted-foreground">
            Включённый раздел виден в меню; «Изменение» — добавлять, править и удалять в нём.
        </p>
    </div>
);

/** Закупки v3: переключатель на каждое действие процесса. Чей отдел или
 *  направление — по профилю и справочнику проректоров, не здесь. */
const PurchasePermissionsPicker: FC<{ value: string[]; onChange: (codes: string[]) => void }> = ({ value, onChange }) => {
    const toggle = (codes: string[], on: boolean) => {
        const next = new Set(value);
        for (const code of codes) {
            if (on) next.add(code);
            else next.delete(code);
        }
        onChange([...next].sort());
    };
    return (
        <div className="flex flex-col gap-3">
            {PURCHASE_PERMISSION_GROUPS.map((group) => {
                const items = PURCHASE_PERMISSIONS.filter((p) => p.group === group);
                const codes = items.map((p) => purchasePerm(p.key));
                const granted = codes.filter((code) => value.includes(code)).length;
                return (
                    <section key={group} className="rounded-xl border">
                        <label className="portal-action-row flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-2 rounded-t-xl bg-brand/5 px-3 py-2">
                            <span className="text-sm font-medium">
                                {group}
                                <span className="ml-2 text-sm font-normal text-muted-foreground">
                                    {granted} из {items.length}
                                </span>
                            </span>
                            <Switch
                                aria-label={`${group}: все действия`}
                                checked={granted === items.length}
                                onCheckedChange={(on) => toggle(codes, on)}
                            />
                        </label>
                        <ul className="divide-y">
                            {items.map((item) => {
                                const code = purchasePerm(item.key);
                                const on = value.includes(code);
                                return (
                                    <li key={item.key}>
                                        <PermissionToggle
                                            title={item.label}
                                            description={item.description}
                                            code={code}
                                            aria-label={item.label}
                                            checked={on}
                                            onCheckedChange={(next) => toggle([code], next)}
                                        />
                                    </li>
                                );
                            })}
                        </ul>
                    </section>
                );
            })}
            <p className="text-sm text-muted-foreground">
                Право даёт действие; отдел берётся из профиля сотрудника, направление проректора — из справочника закупок.
            </p>
        </div>
    );
};

interface UserPermissionGroupDialogProps {
    draft: UserPermissionGroupDraft | null;
    onClose: () => void;
    onSave: (draft: UserPermissionGroupDraft) => Promise<boolean>;
}
const UserPermissionGroupDialog: FC<UserPermissionGroupDialogProps> = ({ draft, onClose, onSave }) => (
    <Dialog open={draft !== null} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="sm:max-w-2xl">
            {/* key: свежая форма на каждый набор */}
            {draft && <UserPermissionGroupForm key={draft.id.toString()} initial={draft} onClose={onClose} onSave={onSave} />}
        </DialogContent>
    </Dialog>
);

const UserPermissionGroupForm: FC<{ initial: UserPermissionGroupDraft; onClose: () => void; onSave: UserPermissionGroupDialogProps["onSave"] }> = ({
    initial,
    onClose,
    onSave,
}) => {
    const [draft, setDraft] = useState(initial);
    const [saving, setSaving] = useState(false);

    return (
        <form
            className="flex flex-col gap-4 text-base"
            aria-busy={saving}
            onSubmit={async (event) => {
                event.preventDefault();
                if (draft === initial && draft.id !== 0n) {
                    onClose();
                    return;
                }
                setSaving(true);
                if (await onSave(draft)) onClose();
                setSaving(false);
            }}
        >
            <DialogHeader className="pr-10">
                <DialogTitle>{initial.id === 0n ? "Новый доступ" : "Доступ"}</DialogTitle>
                <DialogDescription>
                    Отметьте разделы и действия. Изменения действуют у всех, кому доступ выдан (в течение 15 минут).
                </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-2">
                <Label htmlFor="access-group-name">Название (обязательно)</Label>
                <Input
                    id="access-group-name"
                    required
                    maxLength={100}
                    placeholder="Например: Деканат"
                    value={draft.name}
                    onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                />
            </div>
            <div className="flex flex-col gap-2">
                <Label htmlFor="access-group-description">Описание</Label>
                <Textarea
                    id="access-group-description"
                    rows={2}
                    placeholder="Кому выдавать"
                    value={draft.description}
                    onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                />
            </div>
            <div className="flex flex-col gap-3">
                <h3 className="h4">Разделы</h3>
                <SectionsPicker
                    value={draft.permissions}
                    onChange={(permissions) => setDraft((d) => ({ ...d, permissions }))}
                />
            </div>
            <div className="flex flex-col gap-3">
                <h3 className="h4">Закупки — действия</h3>
                <PurchasePermissionsPicker
                    value={draft.permissions}
                    onChange={(permissions) => setDraft((d) => ({ ...d, permissions }))}
                />
            </div>
            <DialogFooter>
                <Button type="button" variant="outline" onClick={onClose}>Отмена</Button>
                <Button type="submit" disabled={saving || draft.name.trim() === ""}>Сохранить</Button>
            </DialogFooter>
        </form>
    );
};

interface DeleteUserPermissionGroupDialogProps {
    group: UserPermissionGroup | null;
    onClose: () => void;
    onConfirm: (group: UserPermissionGroup) => Promise<void>;
}
const DeleteUserPermissionGroupDialog: FC<DeleteUserPermissionGroupDialogProps> = ({ group, onClose, onConfirm }) => (
    <Dialog open={group !== null} onOpenChange={(open) => !open && onClose()}>
        <DialogContent>
            <DialogHeader>
                <DialogTitle>Удалить группу прав «{group?.name}»?</DialogTitle>
                <DialogDescription>
                    Группа будет снята со всех пользователей, которым она назначена.
                </DialogDescription>
            </DialogHeader>
            <DialogFooter>
                <Button variant="outline" onClick={onClose}>Отмена</Button>
                <Button
                    variant="destructive"
                    onClick={async () => {
                        if (group) await onConfirm(group);
                        onClose();
                    }}
                >
                    Удалить
                </Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>
);

export { UserPermissionGroupDialog, UserPermissionGroupList, DeleteUserPermissionGroupDialog };
