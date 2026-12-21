import { type CallOptions, ConnectError } from "@connectrpc/connect";
import { type FormEvent, useState } from "react";
import { taskCallOptions, taskClient } from "@/features/tasks/api";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { dictionaryCard } from "./dictionary-shared";
import { TaskTime } from "./task-time";
import { useTaskRequest } from "./use-task-request";

const getReports = (uuid: string, options: CallOptions) => taskClient.getTaskReports({ uuid }, options);
const fileTypes = ".pdf,.docx,.xlsx,.jpg,.jpeg,.png";
const sizeLimit = 5 * 1024 * 1024;
const fileUpload = async (file: File) => ({ name: file.name, content: new Uint8Array(await file.arrayBuffer()) });

export function TaskReports({ uuid, version, onRefresh }: { uuid: string; version: bigint; onRefresh: () => void }) {
  const { state, retry } = useTaskRequest(getReports, uuid);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const report = fields.get("report");
    const supporting = fields.getAll("supporting").filter((file): file is File => file instanceof File && file.name !== "");
    if (!(report instanceof File) || !report.size || supporting.length > 5 ||
      supporting.some(file => !file.size) || report.size + supporting.reduce((sum, file) => sum + file.size, 0) > sizeLimit) {
      setError("Приложите отчёт и до пяти подтверждающих файлов общим размером до 5 МБ.");
      return;
    }
    setPending(true);
    setError("");
    try {
      await taskClient.submitTaskReport({
        uuid, expectedVersion: version, report: await fileUpload(report),
        supportingFiles: await Promise.all(supporting.map(fileUpload)),
      }, taskCallOptions);
      form.reset();
      onRefresh();
    } catch (cause) {
      setError(ConnectError.from(cause).rawMessage || "Не удалось отправить отчёт.");
    } finally {
      setPending(false);
    }
  }

  async function download(fileId: bigint) {
    setPending(true);
    setError("");
    try {
      const { name, content } = await taskClient.downloadTaskReportFile({ uuid, fileId }, taskCallOptions);
      const url = URL.createObjectURL(new Blob([new Uint8Array(content)], { type: "application/octet-stream" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError("Не удалось скачать файл отчёта.");
    } finally {
      setPending(false);
    }
  }

  if (state.status === "error") return <p role="alert" className="text-sm">Не удалось загрузить отчёты. <Button type="button" variant="link" onClick={retry}>Повторить</Button></p>;
  if (state.status !== "ready" || !state.data.reportStage) return null;
  const { reports, canSubmit } = state.data;
  return (
    <section className={dictionaryCard + " space-y-4"} aria-label="Отчёт по заявке">
      <h2 className="text-lg font-semibold">Отчёт по заявке</h2>
      {reports.length === 0 && <p className="text-sm text-muted-foreground">Ожидает отчёта</p>}
      {reports.map(report => (
        <article className="space-y-2 border-t pt-3" key={String(report.id)}>
          <p className="text-sm">{report.authorName} · <TaskTime value={report.createdAt} /></p>
          {report.returnReason ? (
            <p className="whitespace-pre-wrap wrap-anywhere text-sm">Причина возврата · {report.returnReason}</p>
          ) : <p className="text-sm">{report.accepted ? "Отчёт принят" : "Ожидает проверки"}</p>}
          <ul className="space-y-1">
            {report.files.map(file => (
              <li key={String(file.id)}>
                <Button type="button" variant="outline" disabled={pending} className="max-w-full whitespace-normal text-left wrap-anywhere"
                  onClick={() => void download(file.id)}>
                  {file.mainReport ? "Отчёт" : "Подтверждение"} · {file.name}
                </Button>
              </li>
            ))}
          </ul>
        </article>
      ))}
      {canSubmit && <form className="grid gap-3" onSubmit={submit}>
        <label className="grid gap-1.5 text-sm">Файл отчёта
          <Input name="report" type="file" accept={fileTypes} required disabled={pending} />
        </label>
        <label className="grid gap-1.5 text-sm">Подтверждающие файлы
          <Input name="supporting" type="file" accept={fileTypes} multiple disabled={pending} />
        </label>
        <p className="text-sm text-muted-foreground">PDF, DOCX, XLSX, JPEG или PNG. До пяти подтверждений, общий размер до 5 МБ.</p>
        <Button type="submit" className="w-fit" disabled={pending}>{reports.length ? "Подать отчёт повторно" : "Отправить отчёт"}</Button>
      </form>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}
