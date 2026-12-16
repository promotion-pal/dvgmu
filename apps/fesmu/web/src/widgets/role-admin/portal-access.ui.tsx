import { useState } from "react";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { User, UserPermissionGroup } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { Textarea } from "@/shared/ui/textarea";
import { formatUserFullName, type useRoleAdmin } from "./role-admin.fn";
import { exceptionActive, permissionSources, portalPermissions } from "./role-admin.utils";

type AccessProps = {
    user: User;
    groups: UserPermissionGroup[];
    users: User[];
    exceptions: ReturnType<typeof useRoleAdmin>["exceptions"];
    onClose: () => void;
};

export function PortalAccessDialog({ user, groups, users, exceptions, onClose }: AccessProps) {
    const [permission, setPermission] = useState("");
    const [reason, setReason] = useState("");
    const [expiry, setExpiry] = useState("");
    const [confirm, setConfirm] = useState<bigint>();
    const items = exceptions.byUser.get(user.id) ?? [];
    const admin = user.roles.includes(UserRole.ADMIN);
    const effective = permissionSources(groups, items, admin, exceptions.now);
    const existing = items.find((item) => item.permission === permission);
    const granted = effective.find((entry) => entry.code === permission);
    const selectPermission = (code: string) => {
        const previous = items.find((item) => item.permission === code);
        setPermission(code);
        setReason(previous?.reason ?? "");
        if (previous?.expiresAt) {
            const date = timestampDate(previous.expiresAt);
            setExpiry(new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19));
        } else {
            setExpiry("");
        }
    };

    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="gap-4 [overflow-wrap:anywhere] sm:max-w-2xl">
                <DialogHeader>
                    <DialogTitle>Доступ портала · {formatUserFullName(user)}</DialogTitle>
                    <DialogDescription>
                        Права MDM по группам, роли администратора и личным исключениям. Снятие одного назначения сохраняет права из других источников.
                    </DialogDescription>
                </DialogHeader>
                {exceptions.error && <CommonServiceError service="MDM" onRetry={exceptions.fetch} />}
                {exceptions.busy && <p role="status">Обновляем исключения…</p>}
                {!exceptions.error && !exceptions.busy && (
                    <>
                        <details open={!admin} className="rounded-lg border p-3">
                            <summary className="cursor-pointer font-medium">Итоговые права MDM ({effective.length})</summary>
                            <ul className="mt-2 max-h-60 divide-y overflow-y-auto">
                                {effective.map(({ code, label, sources }) => (
                                    <li key={code} className="space-y-1 py-2">
                                        <p>{label} <code className="text-xs text-muted-foreground">{code}</code></p>
                                        <p className="text-xs text-muted-foreground">{sources.join(" · ")}</p>
                                    </li>
                                ))}
                            </ul>
                        </details>
                        <section className="grid gap-2">
                            <h3 className="font-medium">Индивидуальные исключения</h3>
                            {items.length === 0 && <p className="text-muted-foreground">Исключений нет</p>}
                            {items.map((item) => {
                                const author = users.find((person) => person.uuid === item.grantedBy);
                                return (
                                    <article key={String(item.id)} className="space-y-1 rounded-lg border p-3 [overflow-wrap:anywhere]">
                                        <p>{portalPermissions.find((p) => p.code === item.permission)?.label ?? item.permission}</p>
                                        <p className="text-xs text-muted-foreground">
                                            {author ? formatUserFullName(author) : item.grantedBy || "Автор неизвестен"}
                                            {item.createdAt && ` · ${timestampDate(item.createdAt).toLocaleString("ru-RU")}`}
                                            {item.expiresAt ? ` · до ${timestampDate(item.expiresAt).toLocaleString("ru-RU")}` : " · бессрочно"}
                                            {!exceptionActive(item, exceptions.now) && " · срок истёк"}
                                        </p>
                                        <p>{item.reason || "Ранее выдано без основания"}</p>
                                        {confirm === item.id ? (
                                            <div className="flex flex-wrap gap-2">
                                                <Button size="sm" variant="destructive" onClick={() => exceptions.revoke(item.id)}>Подтвердить отзыв</Button>
                                                <Button size="sm" variant="outline" onClick={() => setConfirm(undefined)}>Отмена</Button>
                                            </div>
                                        ) : (
                                            <Button size="sm" variant="outline" onClick={() => setConfirm(item.id)}>Отозвать</Button>
                                        )}
                                    </article>
                                );
                            })}
                        </section>
                    </>
                )}
                {!exceptions.error && (
                    <form className="grid min-w-0 gap-2" onSubmit={async (event) => {
                        event.preventDefault();
                        if (!permission || !reason.trim() || exceptions.busy) return;
                        if (await exceptions.save(user.id, permission, reason, expiry)) {
                            setPermission("");
                            setReason("");
                            setExpiry("");
                        }
                    }}>
                        <Label htmlFor="exception-permission">Право</Label>
                        <Select value={permission} onValueChange={selectPermission} disabled={exceptions.busy}>
                            <SelectTrigger id="exception-permission" className="w-full min-w-0">
                                <SelectValue placeholder="Выберите действие" />
                            </SelectTrigger>
                            <SelectContent position="popper" className="max-w-(--radix-select-trigger-width)">
                                {portalPermissions.map(({ code, label }) => (
                                    <SelectItem key={code} value={code}>{label}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        {granted && <p className="text-xs text-muted-foreground">Уже предоставлено · {granted.sources.join(" · ")}</p>}
                        {existing && <p className="text-xs">Сохранение заменит основание и срок текущего исключения.</p>}
                        <Label htmlFor="exception-reason">Основание</Label>
                        <Textarea id="exception-reason" required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
                        <Label htmlFor="exception-expiry">Действует до (необязательно, местное время)</Label>
                        <Input id="exception-expiry" type="datetime-local" step="1" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
                        <Button disabled={exceptions.busy || !permission || !reason.trim()} type="submit">
                            {existing ? "Обновить исключение" : "Выдать исключение"}
                        </Button>
                    </form>
                )}
            </DialogContent>
        </Dialog>
    );
}
