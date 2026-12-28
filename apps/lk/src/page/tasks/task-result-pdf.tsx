import type { CallOptions } from "@connectrpc/connect";
import { useEffect, useRef, useState } from "react";
import { DownloadIcon, FileTextIcon } from "lucide-react";
import { taskClient } from "@/features/tasks/api";
import { PdfPreview } from "@/shared/components/pdf-preview";
import { CommonError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { useTaskRequest } from "./use-task-request";

const getPdf = (uuid: string, options: CallOptions) => taskClient.getMyTaskPDF({ uuid }, { ...options, timeoutMs: 30000 });

export function TaskResultPdf({ uuid, number }: { uuid: string; number: string }) {
  const title = "Результат заявки № " + number;
  const pending = useRef<AbortController | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  useEffect(() => () => pending.current?.abort(), []);
  async function download() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setState("loading");
    try {
      const { content } = await getPdf(uuid, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!content.length) throw new Error("empty document");
      const url = URL.createObjectURL(new Blob([new Uint8Array(content)], { type: "application/pdf" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = title + ".pdf";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setState("idle");
    } catch {
      if (!controller.signal.aborted) setState("error");
    } finally {
      pending.current = null;
    }
  }
  return (
    <div className="space-y-2 pt-2">
      <Button type="button" className="min-h-14 w-full text-base font-semibold" onClick={download} disabled={state === "loading"}>
        <DownloadIcon />{state === "loading" ? "Загружаем…" : "Скачать PDF"}
      </Button>
      {state === "error" && <p role="alert" className="text-sm text-destructive">Не удалось скачать документ. Повторите попытку или обновите заявку.</p>}
      <Dialog>
        <DialogTrigger asChild>
          <Button type="button" variant="outline" className="min-h-11 w-full"><FileTextIcon />Предпросмотр PDF</Button>
        </DialogTrigger>
        <DialogContent className="max-h-[94dvh] grid-cols-1 gap-4 sm:max-w-3xl">
          <DialogHeader className="pr-8">
            <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
            <DialogDescription>Просмотр и скачивание готового документа</DialogDescription>
          </DialogHeader>
          <ResultPreview key={uuid} uuid={uuid} title={title} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ResultPreview({ uuid, title }: { uuid: string; title: string }) {
  const { state, retry } = useTaskRequest(getPdf, uuid);
  if (state.status === "loading") return <p role="status">Загружаем документ…</p>;
  if (state.status === "missing") return <p role="alert">Документ недоступен. Обновите карточку заявки.</p>;
  if (state.status !== "ready" || !state.data.content.length) {
    return <div role="alert"><CommonError title="Не удалось загрузить PDF" onRetry={retry} /></div>;
  }
  return <PdfPreview content={state.data.content} title={title} />;
}
