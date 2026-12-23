import { useCallback, useRef } from "react";
import { RefreshCw, Upload, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import type { FieldValues, Path } from "react-hook-form";
import { useFormField } from "../prom.form";

interface PromFieldFileProps<T extends FieldValues> {
  name: Path<T>;
  label?: string;
  placeholder?: string;
  accept?: string;
  preview?: boolean;
  maxFileSize?: number;
  disabled?: boolean;
  className?: string;
}

const formatFileSize = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export const PromFieldFile = <T extends FieldValues>({
  name,
  label,
  placeholder = "Выберите файл",
  accept = ".jpg,.jpeg,.png,.webp",
  maxFileSize = 10 * 1024 * 1024,
  preview = true,
  disabled = false,
  className = "",
}: PromFieldFileProps<T>) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { setValue, error, value } = useFormField<T>({ name });
  const currentValue: unknown = value;
  const selectedFile = currentValue instanceof File ? currentValue : null;
  const previewUrl = typeof currentValue === "string" ? currentValue : undefined;
  const hasValue = Boolean(selectedFile || previewUrl);

  const attachPreview = useCallback((image: HTMLImageElement | null) => {
    if (!image || !selectedFile) return;
    const url = URL.createObjectURL(selectedFile);
    image.src = url;
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;

    const file = files[0];

    if (file.size > maxFileSize) {
      alert(
        `Файл превышает максимальный размер ${maxFileSize / 1024 / 1024}MB`,
      );
      return;
    }

    setValue(file);

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleRemoveFile = () => {
    setValue(null);
  };

  const handleReplaceFile = () => {
    fileInputRef.current?.click();
  };

  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      {label && <label className="font-medium text-sm">{label}</label>}

      <div>
        {preview && hasValue && (
          <div className="group/file relative mb-3">
            <img
              ref={attachPreview}
              src={previewUrl}
              alt={selectedFile?.name ?? label ?? "Предпросмотр"}
              className="w-full h-[120px] object-cover rounded-lg border"
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
            />

            <div className="absolute inset-0 flex items-center justify-center gap-2 rounded-lg transition-colors group-hover/file:bg-black/30 group-focus-within/file:bg-black/30">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Заменить файл"
                disabled={disabled}
                onClick={handleReplaceFile}
              >
                <RefreshCw />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Убрать файл"
                className="text-destructive hover:text-destructive"
                disabled={disabled}
                onClick={handleRemoveFile}
              >
                <X />
              </Button>
            </div>
          </div>
        )}

        {/* Without an image preview (e.g. .xlsx), the chosen file would otherwise
            vanish from the UI entirely — the dropzone hides once a value is set. */}
        {!preview && selectedFile && (
          <div aria-disabled={disabled} className="portal-action-card flex min-w-0 items-center justify-between gap-3 rounded-xl border p-3 text-sm">
            <div className="min-w-0">
              <p className="wrap-anywhere font-medium text-foreground">{selectedFile.name}</p>
              <p className="text-xs text-muted-foreground">{formatFileSize(selectedFile.size)}</p>
            </div>
            <Button type="button" variant="destructive" onClick={handleRemoveFile} disabled={disabled}>
              Убрать
            </Button>
          </div>
        )}

        <input
          type="file"
          ref={fileInputRef}
          accept={accept}
          onChange={handleFileSelect}
          className="hidden"
          disabled={disabled}
        />

        {!hasValue && (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled}
            className="portal-action-card flex w-full flex-col items-center rounded-xl border border-dashed border-input px-4 py-3 text-sm font-medium text-foreground transition-colors disabled:opacity-50"
          >
            <Upload className="mb-1 size-6 text-brand" />
            <span>{placeholder}</span>
            <span className="mt-1 text-xs text-muted-foreground">
              До {maxFileSize / 1024 / 1024} МБ
            </span>
          </button>
        )}
      </div>

      {error && <span className="text-destructive text-sm">{error}</span>}
    </div>
  );
};
