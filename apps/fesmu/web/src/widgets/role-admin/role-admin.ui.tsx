import { useState } from "react";
import type { ComponentProps, FC } from "react";
import { ChevronDownIcon, CopyIcon, KeyRoundIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import type { UserPermissionGroup, User } from "@fesmu/contract/mdm/entity/user.entity_pb";
import type { UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { CommonControlState } from "@/shared/components/state/control-state";
import { ENV } from "@/shared/config/env";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/table";
import "./role-admin.css";
import { ROLES, ROLE_LABEL, formatUserFullName } from "./role-admin.fn";
import type { BulkAction } from "./role-admin.fn";

/** Выпадашка с отметками: роли или права одного пользователя. */
interface PickerProps<T extends string | number> {
    options: readonly { value: T; label: string; hint?: string }[];
    value: T[];
    disabled: boolean;
    empty: string;
    title: string;
    onToggle: (value: T, on: boolean) => void;
}
const Picker = <T extends string | number>({ options, value, disabled, empty, title, onToggle }: PickerProps<T>) => (
    <DropdownMenu>
        <DropdownMenuTrigger
            disabled={disabled}
            className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-2 py-2 text-left wrap-anywhere enabled:hover:bg-action-hover disabled:opacity-50"
        >
            <span className="sr-only">{title}</span>
            <span className="flex min-w-0 flex-col gap-1">
                {value.length === 0 && <span className="text-muted-foreground">{empty}</span>}
                {options.filter((o) => value.includes(o.value)).map((o) => (
                    <span key={o.value}>{o.label}</span>
                ))}
            </span>
            <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width) min-w-0">
            <DropdownMenuLabel>{title}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {options.map((o) => (
                <DropdownMenuCheckboxItem
                    key={o.value}
                    checked={value.includes(o.value)}
                    // Меню не закрывается: можно отметить несколько подряд.
                    onSelect={(event) => event.preventDefault()}
                    onCheckedChange={(checked) => onToggle(o.value, checked === true)}
                >
                    <span className="flex flex-col">
                        <span>{o.label}</span>
                        {o.hint && <span className="text-sm text-muted-foreground">{o.hint}</span>}
                    </span>
                </DropdownMenuCheckboxItem>
            ))}
        </DropdownMenuContent>
    </DropdownMenu>
);

const ROLE_OPTIONS = ROLES.map((role) => ({ value: role, label: ROLE_LABEL[role] }));

interface RoleUserTableProps extends ComponentProps<typeof CommonControlState> {
    list: User[];
    groups: UserPermissionGroup[];
    groupIdsForUser: (userID: bigint) => bigint[];
    saving: Set<bigint>;
    locked: boolean;
    selected: Set<bigint>;
    onCheck: (ids: bigint[], on: boolean) => void;
    onToggleRole: (user: User, role: UserRole, on: boolean) => void;
    onToggleGroup: (user: User, id: bigint, on: boolean) => void;
    onIssueCode: (user: User) => void;
    onAccess: (user: User) => void;
    exceptionCount: (id: bigint) => number;
}
const RoleUserTable: FC<RoleUserTableProps> = ({
    list,
    groups,
    groupIdsForUser,
    saving,
    locked,
    selected,
    onCheck,
    onToggleRole,
    onToggleGroup,
    onIssueCode,
    onAccess,
    exceptionCount,
    ...state
}) => {
    // id набора строкой: Picker работает со строками/числами.
    const groupOptions = groups.map((g) => ({ value: g.id.toString(), label: g.name, hint: g.description || undefined }));

    const pageIds = list.map((user) => user.id);
    const checkedOnPage = pageIds.filter((id) => selected.has(id)).length;
    const pageState = checkedOnPage === 0 ? false : checkedOnPage === pageIds.length ? true : "indeterminate";

    return (
        <CommonControlState {...state}>
            <Table className="role-directory" aria-label="Роли и группы прав пользователей">
                <TableHeader>
                    <TableRow>
                        <TableHead className="w-12">
                            <label className="flex min-h-11 cursor-pointer items-center gap-2">
                                <Checkbox
                                    className="size-6"
                                    aria-label="Отметить всех на странице"
                                    checked={pageState}
                                    disabled={locked}
                                    onCheckedChange={(checked) => onCheck(pageIds, checked === true)}
                                />
                                <span className="role-selection" aria-hidden="true">Отметить всех на странице</span>
                            </label>
                        </TableHead>
                        <TableHead>ФИО</TableHead>
                        <TableHead>Логин</TableHead>
                        <TableHead>Email</TableHead>
                        <TableHead>Роли</TableHead>
                        <TableHead>Группы прав</TableHead>
                        <TableHead>Доступ портала</TableHead>
                        <TableHead className="text-center">Активация</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {list.map((user) => {
                        const busy = locked || saving.has(user.id);
                        const name = formatUserFullName(user) || user.email || String(user.id);
                        const count = exceptionCount(user.id);
                        return (
                            <TableRow aria-busy={busy} key={user.id.toString()} data-state={selected.has(user.id) ? "selected" : undefined}>
                                <TableCell>
                                    <Checkbox
                                        className="size-6"
                                        aria-label={`Отметить: ${name}`}
                                        checked={selected.has(user.id)}
                                        disabled={locked}
                                        onCheckedChange={(checked) => onCheck([user.id], checked === true)}
                                    />
                                </TableCell>
                                <TableCell data-label="ФИО" className="font-medium">{name}</TableCell>
                                <TableCell data-label="Логин" className="font-mono">{user.email.split("@")[0] || "—"}</TableCell>
                                <TableCell data-label="Email">{user.email || "—"}</TableCell>
                                <TableCell data-label="Роли">
                                    <Picker
                                        title="Роли — открывают разделы"
                                        empty="Без роли"
                                        options={ROLE_OPTIONS}
                                        value={user.roles}
                                        disabled={busy}
                                        onToggle={(role, on) => onToggleRole(user, role, on)}
                                    />
                                </TableCell>
                                <TableCell data-label="Группы прав">
                                    <Picker
                                        title={groups.length > 0 ? "Группы прав" : "Групп прав пока нет"}
                                        empty="Без групп прав"
                                        options={groupOptions}
                                        value={groupIdsForUser(user.id).map(String)}
                                        disabled={busy}
                                        onToggle={(id, on) => onToggleGroup(user, BigInt(id), on)}
                                    />
                                </TableCell>
                                <TableCell data-label="Доступ портала">
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        disabled={busy}
                                        aria-label={`Основания доступа портала · ${name}. Исключения (${count})`}
                                        onClick={() => onAccess(user)}
                                    >
                                        Основания
                                    </Button>
                                    {count > 0 && <p className="mt-1 text-muted-foreground">Исключения ({count})</p>}
                                </TableCell>
                                <TableCell data-label="Активация" className="text-center">
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        title="Выдать код активации"
                                        aria-label={`Выдать код активации · ${name}`}
                                        onClick={() => onIssueCode(user)}
                                    >
                                        <KeyRoundIcon className="size-4" />
                                        Код
                                    </Button>
                                </TableCell>
                            </TableRow>
                        );
                    })}
                </TableBody>
            </Table>
        </CommonControlState>
    );
};

const ADD = "add";
const REMOVE = "remove";

interface BulkBarProps {
    groups: UserPermissionGroup[];
    selectedCount: number;
    hiddenCount: number;
    foundCount: number;
    allFoundSelected: boolean;
    progress: { done: number; total: number } | null;
    onSelectFound: () => void;
    onClear: () => void;
    onApply: (action: BulkAction) => Promise<void>;
}
/** Панель массовых действий над отмеченными: что сделать × какую роль/право. */
const BulkBar: FC<BulkBarProps> = ({ groups, selectedCount, hiddenCount, foundCount, allFoundSelected, progress, onSelectFound, onClear, onApply }) => {
    const [mode, setMode] = useState<string>(ADD);
    // "role:4" или "perm:certificate.view"
    const [target, setTarget] = useState<string>("");
    const [confirming, setConfirming] = useState(false);

    const action: BulkAction | null = target.startsWith("role:")
        ? { kind: "role", on: mode === ADD, role: Number(target.slice(5)) as UserRole }
        : target.startsWith("group:")
          ? { kind: "group", on: mode === ADD, id: BigInt(target.slice(6)) }
          : null;
    const targetLabel = target.startsWith("role:")
        ? `роль «${ROLE_LABEL[Number(target.slice(5)) as (typeof ROLES)[number]]}»`
        : `группу прав «${groups.find((g) => `group:${g.id}` === target)?.name ?? ""}»`;

    if (selectedCount === 0) return null;

    return (
        <div aria-busy={!!progress} className="portal-filters flex flex-wrap items-center gap-3 rounded-2xl bg-muted p-4">
            <span role="status" className="text-sm font-medium">
                Отмечено {selectedCount}
                {hiddenCount > 0 && <span className="block text-warning">Скрыто фильтром {hiddenCount}</span>}
            </span>
            {foundCount > 0 && !allFoundSelected && (
                <Button variant="link" className="px-1" disabled={progress !== null} onClick={onSelectFound}>
                    Отметить всех найденных ({foundCount})
                </Button>
            )}
            <Select value={mode} onValueChange={setMode} disabled={progress !== null}>
                <SelectTrigger aria-label="Действие" className="min-w-0 max-w-full bg-background">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value={ADD}>Добавить</SelectItem>
                    <SelectItem value={REMOVE}>Убрать</SelectItem>
                </SelectContent>
            </Select>
            <Select value={target} onValueChange={setTarget} disabled={progress !== null}>
                <SelectTrigger aria-label="Роль или группа прав" className="min-w-0 max-w-full flex-[1_1_14rem] bg-background text-left">
                    <SelectValue placeholder="Роль или группа прав…" />
                </SelectTrigger>
                <SelectContent>
                    <SelectGroup>
                        <SelectLabel>Роли</SelectLabel>
                        {ROLES.map((role) => (
                            <SelectItem key={role} value={`role:${role}`}>{ROLE_LABEL[role]}</SelectItem>
                        ))}
                    </SelectGroup>
                    {groups.length > 0 && (
                        <SelectGroup>
                            <SelectLabel>Доступы</SelectLabel>
                            {groups.map((g) => (
                                <SelectItem key={g.id.toString()} value={`group:${g.id}`}>{g.name}</SelectItem>
                            ))}
                        </SelectGroup>
                    )}
                </SelectContent>
            </Select>
            <Button disabled={!action || progress !== null} onClick={() => setConfirming(true)}>
                {progress ? `Сохранение ${progress.done}/${progress.total}…` : "Применить"}
            </Button>
            <Button variant="ghost" disabled={progress !== null} onClick={onClear}>
                <XIcon className="size-4" />
                Снять отметки
            </Button>

            <Dialog open={confirming} onOpenChange={setConfirming}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle className="wrap-anywhere">{mode === ADD ? "Добавить" : "Убрать"} {targetLabel}?</DialogTitle>
                        <DialogDescription>
                            Выбрано пользователей — {selectedCount}.
                            {hiddenCount > 0 && ` Действие коснётся и тех, кого скрыл фильтр (${hiddenCount}).`}
                            {" "}У кого уже так — не изменится.
                            {mode === REMOVE && " Права из других источников сохранятся."}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setConfirming(false)}>Отмена</Button>
                        <Button
                            variant={mode === ADD ? "default" : "destructive"}
                            onClick={async () => {
                                setConfirming(false);
                                if (action) await onApply(action);
                            }}
                        >
                            {mode === ADD ? "Добавить" : "Убрать"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
};

interface IssuedCodeDialogProps {
    issued: { user: User; code: string; expiresAt: Date } | null;
    onClose: () => void;
}
const IssuedCodeDialog: FC<IssuedCodeDialogProps> = ({ issued, onClose }) => {
    const copy = async () => {
        if (!issued) return;
        try {
            await navigator.clipboard.writeText(issued.code);
            toast.success("Код скопирован");
        } catch {
            toast.error("Не удалось скопировать — перепишите код вручную");
        }
    };

    return (
        <Dialog open={issued !== null} onOpenChange={(open) => !open && onClose()}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Код активации</DialogTitle>
                    <DialogDescription>
                        {issued && `${formatUserFullName(issued.user)}, логин ${issued.user.email.split("@")[0]}`}
                    </DialogDescription>
                </DialogHeader>
                {issued && (
                    <div className="flex flex-col items-center gap-3 py-2">
                        <span className="font-mono text-3xl tracking-widest">{issued.code}</span>
                        <p className="text-center text-sm text-muted-foreground">
                            Действует до {issued.expiresAt.toLocaleDateString("ru-RU")}. Показывается один раз — прежний код
                            больше не работает. Вход: {ENV.AUTH.replace(/^https?:\/\//, "")} → «Первый вход по коду активации».
                        </p>
                    </div>
                )}
                <DialogFooter>
                    <Button variant="outline" onClick={copy}>
                        <CopyIcon className="size-4" />
                        Скопировать
                    </Button>
                    <Button onClick={onClose}>Готово</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

export { BulkBar, IssuedCodeDialog, RoleUserTable };
