import type { CallOptions } from "@connectrpc/connect";
import { FileTextIcon } from "lucide-react";
import { taskClient } from "@/features/tasks/api";
import { PdfPreview } from "@/shared/components/pdf-preview";
import { CommonError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { useTaskRequest } from "./use-task-request";

const getPdf = (uuid: string, options: CallOptions) => taskClient.getMyTaskPDF({ uuid }, { ...options, timeoutMs: 30000 });

export function TaskResultPdf({ uuid, number }: { uuid: string; number: string }) {
  const title = "Результат заявки № " + number;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" className="mt-2" size="sm"><FileTextIcon />Открыть PDF</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[94dvh] grid-cols-1 gap-4 sm:max-w-3xl">
        <DialogHeader className="pr-8">
          <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
          <DialogDescription>Просмотр и скачивание готового документа</DialogDescription>
        </DialogHeader>
        <ResultPreview key={uuid} uuid={uuid} title={title} />
      </DialogContent>
    </Dialog>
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
