import { newCode } from "./service-code";
import { Trash2Icon } from "lucide-react";
import { Code, ConnectError } from "@connectrpc/connect";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { CommonControlState, CommonError } from "@/shared/components/state";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";

export const dictionaryPage = "portal-page w-full min-w-0 px-(--gutter) pt-4 pb-8";
export const selectClass =
  "min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-base font-normal text-foreground focus-visible:ring-2 focus-visible:ring-ring";
export const dictionaryCard = "min-w-0 rounded-2xl border bg-card p-4 text-card-foreground";

export const dictionaryListClass = "grid min-w-0 gap-3";

export function DictionaryEmpty({ children }: { children: ReactNode }) {
  return (
    <p role="status" className={`${dictionaryCard} text-sm text-muted-foreground`}>
      {children}
    </p>
  );
}

export function DictionaryHeading({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="h1">{title}</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
  );
}

type LoadState<T> = { status: "loading" | "error" } | { status: "ready"; value: T };

export function DictionaryData<T>({
  load,
  children,
}: {
  load: (signal: AbortSignal) => Promise<T>;
  children: (value: T) => ReactNode;
}) {
  const [state, setState] = useState<LoadState<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    load(signal).then(
      (value) => {
        if (!signal.aborted) setState({ status: "ready", value });
      },
      () => {
        if (!signal.aborted) setState({ status: "error" });
      },
    );

    return () => controller.abort();
  }, [load, attempt]);

  return (
    <CommonControlState
      isLoading={state.status === "loading"}
      isError={state.status === "error"}
      isEmpty={false}
      styleWrapper="min-h-0"
      loading={
        <p role="status" className="text-sm text-muted-foreground">
          Загрузка…
        </p>
      }
      error={
        <div role="alert">
          <CommonError
            title="Не удалось загрузить данные"
            description="Проверьте, запущен ли локальный сервис заявок."
            onRetry={() => {
              setState({ status: "loading" });
              setAttempt((previous) => previous + 1);
            }}
          />
        </div>
      }
    >
      {state.status === "ready" && children(state.value)}
    </CommonControlState>
  );
}

export type DictionaryValues = { name: string; code: string; sortOrder: number };

export const dictionaryDialog =
  "max-sm:h-dvh max-sm:[max-block-size:100dvh]! max-sm:w-screen max-sm:max-w-none max-sm:rounded-none max-sm:content-start sm:max-h-[90dvh]";
export type Creation = { creating: boolean; closeCreate: () => void };

export function DictionarySearch({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  return (
    <label className="grid min-w-0 flex-1 basis-52 gap-1 text-sm font-medium text-muted-foreground">
      Поиск
      <Input
        type="search"
        className="text-foreground"
        placeholder="По названию"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

export function DictionaryFields({
  entry,
  label,
  children,
  prefix,
  readOnlyCode,
}: {
  prefix: string;
  readOnlyCode?: boolean;
  entry?: Pick<DictionaryValues, "name" | "code"> & { sortOrder?: number };
  label: string;
  children?: ReactNode;
}) {
  const [code] = useState(() => entry?.code ?? newCode(prefix));
  return (
    <div className="grid min-w-0 gap-3">
      <label className="grid min-w-0 gap-1.5 text-sm font-medium">
        {label}
        <Input name="name" defaultValue={entry?.name} maxLength={150} required />
      </label>
      {children}
      <details className="min-w-0 border-t pt-2">
        <summary className="cursor-pointer py-2 font-medium">Дополнительные настройки</summary>
        <div className="grid min-w-0 gap-3">
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">
            Код
            <Input
              name="code"
              defaultValue={code}
              readOnly={readOnlyCode || (prefix === "queue-" && !!entry)}
              maxLength={64}
              pattern="[a-z0-9][a-z0-9_\-]{0,63}"
              title="Строчные латинские буквы, цифры, дефис или подчёркивание"
              required
            />
          </label>
          {prefix !== "queue-" && (
            <label className="grid min-w-0 gap-1.5 text-sm font-medium">
              Порядок сортировки
              <Input
                name="sortOrder"
                type="number"
                min={-2147483648}
                max={2147483647}
                step={1}
                defaultValue={entry?.sortOrder ?? 0}
                required
              />
            </label>
          )}
        </div>
      </details>
    </div>
  );
}

function saveError(error: unknown, showPreconditionReason?: boolean) {
  const cause = ConnectError.from(error);
  switch (cause.code) {
    case Code.FailedPrecondition:
      return showPreconditionReason ? cause.rawMessage : "Проверьте, что выбранная очередь активна.";
    case Code.AlreadyExists:
      return "Запись с таким кодом уже существует.";
    case Code.InvalidArgument:
      return "Проверьте название, код и остальные поля.";
    case Code.NotFound:
      return "Запись больше недоступна. Обновите страницу.";
    default:
      return "Не удалось сохранить изменения. Попробуйте ещё раз.";
  }
}

export function DictionaryForm({
  className,
  onSave,
  onSaved,
  children,
  showPreconditionReason,
}: {
  className?: string;
  showPreconditionReason?: boolean;
  onSave: (values: DictionaryValues, fields: FormData) => Promise<unknown>;
  onSaved: () => void;
  children: (saving: boolean) => ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name")).trim();
    if (!name) {
      setError("Укажите название.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      await onSave(
        {
          name,
          code: String(data.get("code")),
          sortOrder: Number(data.get("sortOrder")),
        },
        data,
      );
    } catch (cause) {
      setError(saveError(cause, showPreconditionReason));
      setSaving(false);
      return;
    }
    form.reset();
    setSaving(false);
    onSaved();
  }

  return (
    <form className={className} onSubmit={submit}>
      <fieldset disabled={saving} className="grid min-w-0 gap-3">
        {children(saving)}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </fieldset>
    </form>
  );
}

export function SaveButton({
  form,
  saving,
  label = "Сохранить",
  disabled,
}: {
  form?: string;
  saving: boolean;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <Button type="submit" form={form} disabled={disabled}>
      {saving ? "Сохраняем…" : label}
    </Button>
  );
}

export const dictionaryFilterClass =
  "portal-filters grid w-full max-w-xs gap-1 text-sm font-medium text-muted-foreground";

export function ActivityFilter({
  value,
  onChange,
  label = "Состояние",
  allLabel = "Все записи",
}: {
  value: boolean | undefined;
  onChange: (active: boolean | undefined) => void;
  label?: string;
  allLabel?: string;
}) {
  return (
    <label className={dictionaryFilterClass}>
      {label}
      <select
        className={selectClass}
        value={value === undefined ? "" : String(value)}
        onChange={({ target }) => onChange(target.value === "" ? undefined : target.value === "true")}
      >
        <option value="">{allLabel}</option>
        <option value="true">Активные</option>
        <option value="false">Неактивные</option>
      </select>
    </label>
  );
}

export function DeleteDictionaryEntry({
  name,
  description = "Запись будет удалена из справочника.",
  remove,
  onDeleted,
}: {
  name: string;
  description?: string;
  remove: () => Promise<unknown>;
  onDeleted: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function confirmDelete() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await remove();
    } catch (cause) {
      const code = ConnectError.from(cause).code;
      if (code !== Code.NotFound) {
        setError(
          code === Code.FailedPrecondition
            ? "Запись используется и не может быть удалена."
            : "Не удалось удалить запись. Попробуйте ещё раз.",
        );
        setPending(false);
        return;
      }
    }
    setPending(false);
    setOpen(false);
    onDeleted();
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="icon-sm"
        className="text-destructive hover:text-destructive"
        aria-label={`Удалить «${name}»`}
        title="Удалить"
        onClick={() => {
          setError("");
          setOpen(true);
        }}
      >
        <Trash2Icon />
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!pending) setOpen(next);
        }}
      >
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Удалить «{name}»?</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>
              Отмена
            </Button>
            <Button type="button" variant="destructive" disabled={pending} onClick={confirmDelete}>
              {pending ? "Удаляем…" : "Удалить"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
