import { useState } from "react";
import { Building2Icon } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { handleOptionKeys } from "@/shared/components/filter/option-keys";
import { CommonError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogClose, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { useTaskRequest } from "./use-task-request";
import { listTaskServiceRooms } from "@/features/tasks/api";
import type { CallOptions } from "@connectrpc/connect";

const loadRooms = (_: string, { signal }: CallOptions) => listTaskServiceRooms(signal);

export function TaskRoomPicker({ hasRoom }: { hasRoom: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline">{hasRoom ? "Сменить помещение" : "Выбрать помещение"}</Button>
      </DialogTrigger>
      {open && <RoomSearch />}
    </Dialog>
  );
}

function RoomSearch() {
  const [params] = useSearchParams();
  const [search, setSearch] = useState("");
  const { state, retry } = useTaskRequest(loadRooms, "");
  const query = search.trim().toLocaleLowerCase("ru");
  const rooms = state.status === "ready" ? state.data.filter(({ id, name }) =>
    name.toLocaleLowerCase("ru").includes(query) || id.toLowerCase().includes(query),
  ) : [];
  return (
    <DialogContent aria-describedby={undefined}>
      <DialogHeader><DialogTitle>Выберите помещение</DialogTitle></DialogHeader>
      {state.status === "loading" && <p role="status">Загружаем помещения…</p>}
      {(state.status === "error" || state.status === "missing") && (
        <CommonError
          title="Не удалось загрузить помещения"
          description="Сервис помещений сейчас недоступен. Попробуйте ещё раз."
          className="min-h-0 rounded-2xl border-border bg-muted/40 px-4 py-6"
          onRetry={retry}
        />
      )}
      {state.status === "ready" && (
        <div className="space-y-3" onKeyDown={handleOptionKeys}>
          <label className="grid gap-1.5 text-sm font-medium">
            Поиск помещения
            <Input type="search" className="rounded-full px-4" value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
          </label>
          {rooms.length === 0 ? (
            <div role="status" className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border bg-muted/40 px-4 py-7 text-center">
              <span className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary">
                <Building2Icon aria-hidden="true" className="size-5" />
              </span>
              <p className="font-medium text-foreground">В справочнике пока нет помещений</p>
              <p className="max-w-sm text-sm text-muted-foreground">
                Помещения появятся здесь после добавления в разделе инфраструктуры.
              </p>
            </div>
          ) : (
            <ul className="max-h-64 divide-y overflow-y-auto rounded-xl border p-1">
              {rooms.map(({ id, name }) => {
                const search = new URLSearchParams(params);
                search.set("roomId", id);
                return (
                  <li key={id}>
                    <DialogClose asChild>
                      <Link data-option className="portal-action-row flex min-h-11 items-center rounded-xl px-3 py-2 text-[.9375rem] wrap-anywhere"
                        to={{ pathname: ROUTE.TASKS, search: search.toString() }}>
                        {name}
                      </Link>
                    </DialogClose>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </DialogContent>
  );
}
