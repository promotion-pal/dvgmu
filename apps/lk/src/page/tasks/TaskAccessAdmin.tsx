import { useEffect, useId, useState } from "react";
import { listTaskDirections, listTaskQueues } from "@/features/tasks/api";
import { CommonControlState } from "@/shared/components/state";
import { CommonWrapper } from "@/shared/components/wrapper";
import { Button } from "@/shared/ui/button";
import { Label } from "@/shared/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { DirectionAccess } from "./direction-access";
import { QueueViewAccess } from "./queue-view-access";

type Item = { value: string; label: string };

export function TaskAccessAdmin() {
  const inputId = useId();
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

  const value = selection || options?.[0]?.value;
  return (
    <CommonWrapper
      title="Права на заявки"
      description="В направлении назначают роли. Просмотр заявок настраивается отдельно для каждой очереди."
    >
      <CommonControlState
        isError={error}
        isLoading={!options}
        isEmpty={!options?.length}
        error={
          <div className="space-y-2" role="alert">
            <p className="text-sm text-destructive">Сервис заявок недоступен или не подключён.</p>
            <Button variant="outline" onClick={() => { setError(false); setRevision(value => value + 1); }}>Повторить</Button>
          </div>
        }
        loading="Загружаем направления и очереди…"
        empty="Направления и очереди пока не созданы."
      >
        {value && (
          <div className="min-w-0 space-y-4">
            <div className="portal-filters grid min-w-0 gap-2 rounded-2xl bg-muted p-4">
              <Label htmlFor={inputId}>Направление или очередь заявок</Label>
              <Select value={value} onValueChange={setSelection}>
                <SelectTrigger id={inputId} className="w-full min-w-0 bg-background text-left">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="w-(--radix-select-trigger-width) min-w-0">
                  {options?.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {value.startsWith("d")
              ? <DirectionAccess key={value} directionId={BigInt(value.slice(1))} />
              : <QueueViewAccess key={value} queueCode={value.slice(1)} />}
          </div>
        )}
      </CommonControlState>
    </CommonWrapper>
  );
}
