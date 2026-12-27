import { useRef, useState } from "react";
import { Paperclip, Upload, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { attachmentFormatLabel } from "./task-attachments";

export function TaskFileInput({ id, name, label, required, maxFiles, formats, errorId }: {
  id: string; name: string; label: string; required?: boolean; maxFiles: number; formats: string[]; errorId?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, drag] = useState(false);
  const limit = maxFiles === 1 ? "1 файл" : "до " + maxFiles + " файлов";

  function update(next: File[]) {
    const input = ref.current;
    if (!input || input.matches(":disabled")) return;
    const transfer = new DataTransfer();
    next.forEach(file => transfer.items.add(file));
    input.files = transfer.files;
    setFiles(next);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  return (
    <div className="grid min-w-0 gap-2">
      <label htmlFor={id} className="font-medium">{label}</label>
      <label
        className={"relative grid cursor-pointer justify-items-center gap-1 rounded-xl border border-dashed p-4 text-center transition-colors hover:bg-muted focus-within:ring-2 focus-within:ring-ring " +
          (dragging ? "border-primary bg-muted" : "border-muted-foreground/60")}
        onDragOver={event => { event.preventDefault(); drag(true); }}
        onDragLeave={() => drag(false)}
        onDrop={event => {
          event.preventDefault();
          drag(false);
          const incoming = Array.from(event.dataTransfer.files);
          if (!incoming.length) return;
          update(maxFiles === 1 && incoming.length === 1 ? incoming : [...files, ...incoming]);
        }}
      >
        <input ref={ref} id={id} name={name} type="file" className="sr-only" multiple={maxFiles > 1}
          accept={formats.join(",")} required={required} aria-invalid={!!errorId}
          aria-describedby={[`${id}-limits`, errorId].filter(Boolean).join(" ")}
          onChange={event => {
            const picked = Array.from(event.currentTarget.files ?? []);
            update(maxFiles === 1 && picked.length ? picked : [...files, ...picked]);
          }} />
        <span className="pointer-events-none inline-flex items-center gap-2 font-semibold text-primary">
          <Upload className="size-4" />{maxFiles === 1 ? "Выбрать файл" : "Выбрать файлы"}
        </span>
        <span id={id + "-limits"} className="pointer-events-none text-sm text-muted-foreground">
          <span className="hidden sm:inline">Или перетащите сюда · </span>
          {[formats.map(attachmentFormatLabel).join(", "), limit, "до 5 МБ на заявку"].filter(Boolean).join(" · ")}
        </span>
      </label>
      {files.map((file, i) => (
        <div key={i} className="flex min-w-0 items-center gap-2 rounded-lg bg-muted px-3 py-1">
          <Paperclip className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 wrap-anywhere">{file.name}</span>
          <Button type="button" variant="ghost" size="icon" aria-label={"Убрать " + file.name}
            onClick={() => update(files.filter((_, index) => index !== i))}><X /></Button>
        </div>
      ))}
    </div>
  );
}
