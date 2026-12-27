import type { JsonValue } from "@bufbuild/protobuf";

export const maxTaskAttachmentBytes = 5 * 1024 * 1024;

type Attachment = { name: string; content: string };

export function readAttachment(file: File): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onabort = () => reject(new Error("File read cancelled"));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string" || !result.includes(",")) {
        reject(new Error("Invalid file contents"));
        return;
      }
      resolve({ name: file.name, content: result.slice(result.indexOf(",") + 1) });
    };
    reader.readAsDataURL(file);
  });
}

export function isTaskAttachment(value: JsonValue): value is Attachment {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    typeof value.name === "string" && typeof value.content === "string";
}

export function downloadTaskAttachment({ name, content }: Attachment) {
  const data = Uint8Array.from(atob(content), (value) => value.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const attachmentFormats = [
  { type: "image/*", label: "Изображения" },
  { type: "application/pdf", label: "PDF" },
  { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "Word (DOCX)" },
  { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", label: "Excel (XLSX)" },
  { type: "application/zip", label: "Архивы ZIP" },
];

const formatLabels = new Map<string, string>([
  ...attachmentFormats.map(({ type, label }) => [type, label] as const),
  ["image/jpeg", "JPG"], ["image/png", "PNG"], ["image/webp", "WebP"],
  ["image/gif", "GIF"], ["text/plain", "TXT"], ["text/csv", "CSV"],
] as const);

export function attachmentFormatLabel(type: string) {
  return formatLabels.get(type) ?? type;
}
