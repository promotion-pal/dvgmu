import { useCallback, useState } from "react";
import type { CallOptions } from "@connectrpc/connect";
import { ConnectError } from "@connectrpc/connect";
import { taskClient } from "@/features/tasks/api";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/shared/ui/dialog";
import { PdfPreview } from "@/shared/components/pdf-preview";
import { useTaskRequest } from "./use-task-request";

type Props = { uuid: string; version: bigint; result: string };

export function TaskPreparation(props: Props) {
  const { uuid, version } = props;
  const [open, setOpen] = useState(false);
  const read = useCallback((uuid: string, options: CallOptions) =>
    taskClient.prepareTaskDocument({ uuid, expectedVersion: version, metadataOnly: true }, options), [version]);
  const { state, retry } = useTaskRequest(read, uuid);
  if (state.status === "error") return <Button variant="outline" onClick={retry}>Повторить проверку шаблона</Button>;
  if (state.status !== "ready") return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button className="w-full min-h-11" onClick={() => setOpen(true)}>Подготовить документ</Button>
      <DialogContent className="max-h-[94dvh] grid-cols-1 gap-4 overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{state.data.title}</DialogTitle>
          <DialogDescription>Проверьте данные до завершения заявки. Предпросмотр доступен только исполнителю.</DialogDescription>
        </DialogHeader>
        {open && <PreparationForm {...props} templateVersion={state.data.templateVersion} />}
      </DialogContent>
    </Dialog>
  );
}

function PreparationForm({ uuid, version, result, templateVersion }: Props & { templateVersion: bigint }) {
  const load = useCallback((uuid: string, options: CallOptions) =>
    taskClient.prepareTaskDocument({ uuid, expectedVersion: version, templateVersion, result }, options),
  [version, templateVersion, result]);
  const { state, retry } = useTaskRequest(load, uuid);
  const [error, setError] = useState("");
  const [pdf, setPdf] = useState<Uint8Array>();
  const [pending, setPending] = useState(false);
  if (state.status === "loading") return <p role="status">Подставляем данные…</p>;
  if (state.status !== "ready") return <p role="alert">Данные недоступны. <Button variant="outline" onClick={retry}>Повторить</Button></p>;
  const { fields, document } = state.data;
  async function preview() {
    setPending(true);
    setError("");
    try {
      const data = await taskClient.prepareTaskDocument({ uuid, expectedVersion: version, templateVersion, result, preview: true }, { timeoutMs: 30000 });
      setPdf(data.document?.content);
    } catch (cause) {
      setError(ConnectError.from(cause).rawMessage || "Не удалось подготовить документ.");
    } finally { setPending(false); }
  }
  return (
    <>
      {["Данные из информационной системы", "Данные заявки", "Значения шаблона"].map((title, index) => {
        const items = fields.filter(f => (f.sourceKey === "task.field" ? 1 : f.mdmKey || f.sourceKey ? 0 : 2) === index);
        if (!items.length) return null;
        return (
          <section key={title} className="space-y-2 rounded-xl bg-muted p-4">
            <h3 className="font-semibold">{title}</h3>
            {items.map(field => (
              <div key={field.name} className="grid gap-1 wrap-anywhere sm:grid-cols-2">
                <span className="text-sm text-muted-foreground">{field.label || field.name}</span>
                <span>{String(document?.resolved?.[field.name] ?? "—")}</span>
              </div>
            ))}
          </section>
        );
      })}
      {!!document?.missing.length && <p role="alert">Заполните недостающие данные в заявке или тексте результата.</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <Button disabled={pending || !!document?.missing.length} onClick={() => void preview()}>
        {pending ? "Формируем…" : "Предпросмотр PDF"}
      </Button>
      {pdf && <PdfPreview content={pdf} title="Предварительный документ" />}
    </>
  );
}
