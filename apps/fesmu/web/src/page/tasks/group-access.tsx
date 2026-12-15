import { useEffect, useState } from "react";
import { createClient } from "@connectrpc/connect";
import { UserService } from "@fesmu/contract/mdm/service/user.service_pb";
import { connectTransport } from "@/shared/config/api";
import { ENV } from "@/shared/config/env";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

const mdm = createClient(UserService, connectTransport);
const url = ENV.API + "/task-group-access";
type Grant = { groupId: string; scope: string; role: string; expiresAt: string | null };

export function GroupAccess({ scope, role }: { scope: string; role: string }) {
  const [groups, setGroups] = useState<{ id: bigint; name: string }[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [id, setId] = useState("");
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    Promise.all([
      mdm.userPermissionGroupFetch({}, { signal }),
      fetch(url, { credentials: "include", signal }),
    ])
      .then(async ([directory, response]) => {
        if (!response.ok) throw Error();
        const all: Grant[] = await response.json();
        if (signal.aborted) return;
        setGroups(directory.groups);
        setGrants(all.filter((g) => g.scope === scope && g.role === role));
        setError("");
      })
      .catch(() => {
        if (!signal.aborted) setError("Не удалось загрузить доступ групп");
      });
    return () => controller.abort();
  }, [scope, role, revision]);

  async function change(groupId: string, remove: boolean) {
    setBusy(true);
    try {
      const response = await fetch(url, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope,
          role,
          groupId,
          remove,
          expiresAt: until && !remove ? new Date(until).toISOString() : null,
        }),
      });
      if (!response.ok) throw Error();
      setId("");
      setUntil("");
      reload((n) => n + 1);
    } catch {
      setError("Не удалось изменить права группы. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-3 rounded-lg border p-3 text-sm">
      <strong>Группы MDM</strong>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1">
          Группа
          <select
            className="h-9 w-full rounded-md border bg-background px-2"
            value={id}
            onChange={(e) => setId(e.target.value)}
          >
            <option value="">Выберите группу</option>
            {groups.map((g) => (
              <option key={String(g.id)} value={String(g.id)}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          До даты (необязательно)
          <Input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
        </label>
        <Button
          type="button"
          disabled={busy || !id || Boolean(until && Date.parse(until) <= Date.now())}
          onClick={() => change(id, false)}
        >
          {grants.some((g) => g.groupId === id) ? "Обновить" : "Выдать доступ"}
        </Button>
      </div>
      {grants.map((g) => (
        <div key={g.groupId} className="flex items-center justify-between gap-2 border-t pt-2">
          <span>
            {groups.find((item) => String(item.id) === g.groupId)?.name ?? "#" + g.groupId}
            <small className="block text-muted-foreground">
              {g.expiresAt
                ? (Date.parse(g.expiresAt) <= Date.now() ? "Истёк " : "До ") +
                  new Date(g.expiresAt).toLocaleString("ru")
                : "Бессрочно"}
            </small>
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => change(g.groupId, true)}
          >
            Отозвать
          </Button>
        </div>
      ))}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
