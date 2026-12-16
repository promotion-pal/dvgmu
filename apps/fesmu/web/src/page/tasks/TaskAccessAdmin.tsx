import { useEffect, useState } from "react";
import { listTaskDirections, listTaskQueues } from "@/features/tasks/api";
import { Button } from "@/shared/ui/button";
import { DirectionAccess } from "./direction-access";
import { QueueViewAccess } from "./queue-view-access";

type Item = { value: string; label: string };

export function TaskAccessAdmin() {
  const [options, setOptions] = useState<Item[]>();
  const [selection, setSelection] = useState("");
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([listTaskDirections(signal), listTaskQueues(signal)]).then(([directions, queues]) => {
      if (signal.aborted) return;
      setOptions([
        ...directions.map(d => ({ value: "d" + d.id, label: "Направление · " + d.name })),
        ...queues.map(q => ({ value: "q" + q.code, label: "Очередь · " + q.name })),
      ]);
    }, () => { if (!signal.aborted) setError(true); });
    return () => controller.abort();
  }, [revision]);

  if (error) return (
    <div className="space-y-2">
      <p role="status" className="text-sm text-muted-foreground">Сервис заявок недоступен или не подключён.</p>
      <Button variant="outline" onClick={() => { setError(false); setRevision(value => value + 1); }}>Повторить</Button>
    </div>
  );
  if (!options) return <p role="status">Загружаем направления и очереди…</p>;
  if (!options.length) return <p>Направления и очереди пока не созданы.</p>;
  const value = selection || options[0].value;
  return (
    <section className="min-w-0 space-y-4">
      <label className="grid gap-1 text-sm font-medium">
        Направление или очередь заявок
        <select className="h-10 w-full rounded-md border bg-background px-2" value={value}
          onChange={event => setSelection(event.target.value)}>
          {options.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
      </label>
      <p className="text-sm text-muted-foreground">В направлении назначают роли. Просмотр заявок настраивается отдельно для каждой очереди.</p>
      {value.startsWith("d")
        ? <DirectionAccess key={value} directionId={BigInt(value.slice(1))} />
        : <QueueViewAccess key={value} queueCode={value.slice(1)} />}
    </section>
  );
}
