import { useEffect, useState } from "react";
import { ConnectError } from "@connectrpc/connect";
import { RoomOwnership, RoomPurpose, type RoomRecord } from "@fesmu/contract/facilities/service/room.service_pb";
import { useCan } from "@/features/access";
import { PermissionSection } from "@/shared/config/permissions";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { roomClient } from "./facilities.api";
import { RoomForm } from "./room-form.ui";
import { Field, selectClass } from "./fields.ui";

export function RoomDirectory() {
    const [purpose, setPurpose] = useState(RoomPurpose.UNSPECIFIED);
    const [ownership, setOwnership] = useState(RoomOwnership.UNSPECIFIED);
    const [archived, setArchived] = useState(false);
    const [rows, setRows] = useState<RoomRecord[]>();
    const [error, setError] = useState("");
    const [actionError, setActionError] = useState("");
    const [version, setVersion] = useState(0);
    const [editing, setEditing] = useState<RoomRecord | "new">();
    const [busy, setBusy] = useState(false);
    const infra = useCan(PermissionSection.INFRASTRUCTURE);
    const catalog = useCan(PermissionSection.SCHEDULE_CATALOG);
    useEffect(() => {
        const controller = new AbortController();
        const load = async () => {
            setError("");
            setRows(undefined);
            const result: RoomRecord[] = [];
            let afterId = "";
            do {
                const page = await roomClient.roomFetch({ purpose, ownership, archived, afterId, limit: 500 }, { signal: controller.signal });
                result.push(...page.rooms);
                afterId = page.nextAfterId;
            } while (afterId && !controller.signal.aborted);
            if (!controller.signal.aborted) setRows(result.sort((a,b) => (a.room?.name ?? "").localeCompare(b.room?.name ?? "", "ru", { numeric: true })));
        };
        load().catch(e => { if (!controller.signal.aborted) setError(ConnectError.from(e).rawMessage); });
        return () => controller.abort();
    }, [purpose, ownership, archived, version]);
    const refresh = () => setVersion(v => v + 1);
    async function archive(record: RoomRecord) {
        setActionError("");
        setBusy(true);
        try {
            await roomClient.roomArchive({ id: record.room!.id, expectedRevision: record.revision, archived: !record.archived });
            refresh();
        } catch (cause) {
            setActionError(ConnectError.from(cause).rawMessage);
            refresh();
        } finally {
            setBusy(false);
        }
    }
    const known = rows?.filter(r => r.room?.capacity !== undefined) ?? [];
    return <main className="mx-auto grid w-full max-w-5xl gap-5 p-4 sm:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-semibold">Аудиторный фонд</h1>
            {(infra || catalog) && <Button onClick={() => setEditing("new")}>Добавить помещение</Button>}
        </header>
        <div className="flex flex-wrap gap-3">
            <Field title="Назначение"><select className={selectClass} value={purpose} onChange={e => setPurpose(Number(e.target.value))}>
                <option value={0}>Все помещения</option><option value={RoomPurpose.TEACHING}>Учебные</option><option value={RoomPurpose.NON_TEACHING}>Неучебные</option>
            </select></Field>
            <Field title="Принадлежность"><select className={selectClass} value={ownership} onChange={e => setOwnership(Number(e.target.value))}>
                <option value={0}>Все площадки</option><option value={RoomOwnership.UNIVERSITY}>ДВГМУ</option><option value={RoomOwnership.EXTERNAL}>Внешние</option>
            </select></Field>
            <Field title="Состояние"><select className={selectClass} value={archived ? "archive" : "active"} onChange={e => setArchived(e.target.value === "archive")}>
                <option value="active">Действующие</option><option value="archive">Архив</option>
            </select></Field>
        </div>
        {rows && <p className="text-sm text-muted-foreground">Помещений {rows.length} · Известных мест {known.reduce((n,r) => n + r.room!.capacity!, 0)}
            {known.length < rows.length && ` · Вместимость не указана у ${rows.length - known.length}`}</p>}
        {actionError && <p role="alert" className="text-destructive">{actionError}</p>}
        <CommonControlState isLoading={!rows} isError={!!error} isEmpty={rows?.length === 0}
            error={<CommonServiceError hint={error} onRetry={refresh} />} empty={<p>По выбранным фильтрам помещений нет.</p>}>
            <div className="grid gap-3">{rows?.map(record => {
                const room = record.room!;
                return <Card className="flex flex-wrap items-start justify-between gap-3 p-4" key={room.id}>
                    <div className="min-w-0 space-y-1 break-words"><h2 className="font-semibold">{room.name}</h2>
                        <p className="text-sm">{room.purpose === RoomPurpose.TEACHING ? "Учебное" : "Неучебное"} · {room.ownership === RoomOwnership.EXTERNAL ? "Внешняя площадка" : room.ownership === RoomOwnership.UNIVERSITY ? "ДВГМУ" : "Принадлежность не уточнена"}
                            {" · "}{room.capacity === undefined ? "Вместимость не указана" : `Мест: ${room.capacity}`}</p>
                        {room.location && <p className="text-sm text-muted-foreground">{room.location}</p>}
                        {room.closures.map(c => <p key={c.dateFrom} className="text-sm">Закрыто с {c.dateFrom} по {c.dateTo}{c.reason && ` · ${c.reason}`}</p>)}
                    </div>
                    {(infra || catalog) && <div className="flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(record)}>Изменить</Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => archive(record)}>{archived ? "Восстановить" : "В архив"}</Button>
                    </div>}
                </Card>;
            })}</div>
        </CommonControlState>
        {editing && <RoomForm record={editing === "new" ? undefined : editing} onClose={() => setEditing(undefined)} onSaved={() => { setEditing(undefined); refresh(); }} />}
    </main>;
}
