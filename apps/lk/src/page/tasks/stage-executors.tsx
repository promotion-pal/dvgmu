import type { WorkflowStage } from "@fesmu/contract/tasks/service/service_routes_service_pb";
import { Users } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { TaskToggleRow } from "@/features/tasks/task-toggle-row";
import { executorName, type useAccessDirectory } from "./use-access-directory";
import type { useGroupDirectory } from "./use-group-directory";

type Props = {
  stage: WorkflowStage;
  owner?: bigint;
  directory: ReturnType<typeof useAccessDirectory>;
  access: ReturnType<typeof useGroupDirectory>;
  onChange: (users: string[], groups: bigint[]) => void;
};

const normalize = (text: string) => text.trim().toLocaleLowerCase("ru").replaceAll("ё", "е");

export function StageExecutors({ stage, owner, directory, access, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const { groups, details, loadError } = access;
  const { users, directoryError } = directory;
  const failed = loadError || directoryError;
  const ready = !!details && !!directory.directory;
  const saved = [...stage.executorUuids, ...stage.executorGroupIds.map(id => "group:" + id)];
  const eligible = (row: { scope: string; role: string }) =>
    !!owner && row.scope === String(owner) && row.role === "executor";
  const allowed = new Set([
    ...(details?.effective.filter(eligible).map(row => row.userUuid) ?? []),
    ...(details?.groups.filter(g => eligible(g) && !g.expired && g.groupId).map(g => "group:" + g.groupId) ?? []),
  ]);

  const name = (key: string) => executorName(key, users, groups);

  const options = open ? [...new Set([...saved, ...allowed])]
    .filter(key => normalize(name(key) + " " + (users.get(key)?.email ?? "")).includes(normalize(search)))
    .sort((a, b) => name(a).localeCompare(name(b), "ru")) : [];
  function apply() {
    onChange(selection.filter(k => !k.startsWith("group:")),
      selection.filter(k => k.startsWith("group:")).map(k => BigInt(k.slice(6))));
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={value => {
      if (value) {
        setSelection(saved);
        setSearch("");
      }
      setOpen(value);
    }}>
      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-background p-3 text-sm">
        <Users className="size-5 text-primary" aria-hidden="true" />
        <div className="min-w-0 flex-1 basis-44 space-y-1">
          <h4 className="font-semibold">Исполнители этапа</h4>
          <p className="wrap-anywhere text-muted-foreground">
            {saved.length ? saved.map(name).join(", ") : owner ? "Все исполнители направления" : "Сначала выберите очередь"}
          </p>
        </div>
        <DialogTrigger asChild>
          <Button type="button" variant="outline" size="sm" disabled={!owner && !saved.length}>
            {saved.length ? "Изменить" : "Выбрать"}
          </Button>
        </DialogTrigger>
      </div>
      <DialogContent className="max-h-[90dvh] gap-4">
        <DialogHeader>
          <DialogTitle>Исполнители этапа</DialogTitle>
          <DialogDescription>Кому диспетчер сможет назначить заявку на этом этапе?</DialogDescription>
        </DialogHeader>
        {failed && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-muted p-3">
            <span>{ready ? "Не удалось обновить список. Выбор сохранён." : "Не удалось загрузить список исполнителей."}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => {
              if (loadError) access.setRevision(n => n + 1);
              if (directoryError) directory.retryDirectory();
            }}>Повторить</Button>
          </div>
        )}
        {!ready && !failed && <p role="status">Загружаем исполнителей…</p>}
        {ready && (
          <>
            <Input type="search" aria-label="Поиск исполнителей" placeholder="Фамилия, почта или группа"
              value={search} onChange={e => setSearch(e.target.value)} />
            <div className="max-h-[40dvh] space-y-1 overflow-y-auto">
              {options.map(key => (
                <TaskToggleRow key={key} className="gap-3 px-3 py-2 has-checked:bg-primary/5">
                  <input type="checkbox" checked={selection.includes(key)}
                    onChange={e => setSelection(e.target.checked ? [...selection, key] : selection.filter(id => id !== key))} />
                  <span className="grid min-w-0">
                    <span className="font-medium">{name(key)}</span>
                    <span className="text-muted-foreground">{key.startsWith("group:") ? "Группа" : users.get(key)?.email ?? key}</span>
                    {!allowed.has(key) && <span className="text-destructive">Нет доступа к этому этапу</span>}
                  </span>
                </TaskToggleRow>
              ))}
              {!options.length && <p className="text-muted-foreground">{search.trim() ? "Никого не нашли." : "Добавьте исполнителей в настройках направления."}</p>}
            </div>
          </>
        )}
        <p aria-live="polite" className="text-muted-foreground">
          {selection.length ? `Выбрано — ${selection.length}` : "Без отметок заявку можно назначить любому исполнителю направления."}
        </p>
        <div className="flex justify-between gap-2">
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Отмена</Button>
          <Button type="button" disabled={!ready || failed} onClick={apply}>Применить</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
