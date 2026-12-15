import { useEffect, useState } from "react";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import type { FileGenerateType } from "@fesmu/contract/file/enum/file.enum_pb";
import { useUserProvider } from "@/features/provider/user.provider";
import { ENV } from "@/shared/config/env";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

type Kind = {
  type: FileGenerateType;
  label: string;
  archived: boolean;
  destination: number;
  revision: number;
};
const url = ENV.API + "/certificate-catalog";
const destinations = new Map([
  [-1, "Деканат факультета студента"],
  [0, "Общий журнал (доступ ко всем факультетам)"],
  [10, "Лечебный факультет"],
  [20, "Педиатрический факультет"],
  [30, "Стоматологический факультет"],
  [40, "Факультет фармации и биомедицины"],
  [71, "Медико-гуманитарный факультет"],
]);

export function useCatalog() {
  const [items, setItems] = useState<Kind[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    let controller = new AbortController();
    function load() {
      controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      fetch(url, { credentials: "include", signal })
        .then(async (res) => {
          if (!res.ok) throw Error();
          const data = await res.json();
          if (!signal.aborted) {
            setItems(data);
            setError(false);
          }
        })
        .catch(() => {
          if (!signal.aborted) setError(true);
        });
    }
    load();
    window.addEventListener("catalog-updated", load);
    window.addEventListener("focus", load);
    return () => {
      controller.abort();
      window.removeEventListener("catalog-updated", load);
      window.removeEventListener("focus", load);
    };
  }, []);
  return {
    items,
    error,
    active: items.filter((i) => !i.archived),
    label: (id: number) => items.find((i) => i.type === id)?.label,
  };
}

function KindEditor({ item }: { item: Kind }) {
  const [draft, setDraft] = useState(item);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const response = await fetch(url, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      if (response.status === 409) {
        setMessage("Запись изменилась. Обновите страницу.");
        return;
      }
      if (!response.ok) throw Error();
      window.dispatchEvent(new Event("catalog-updated"));
    } catch {
      setMessage("Не удалось сохранить изменения");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-end gap-3 border-t py-4">
      <label className="grid flex-1 gap-1">
        Название · ID {item.type}
        <Input
          className="min-w-44"
          maxLength={120}
          value={draft.label}
          onChange={(e) => setDraft({ ...draft, label: e.target.value })}
        />
      </label>
      <label className="grid min-w-0 flex-1 gap-1">
        Получатель новых заказов
        <select
          className="h-9 w-full min-w-48 rounded-md border bg-background px-2"
          value={draft.destination}
          onChange={(e) => setDraft({ ...draft, destination: Number(e.target.value) })}
        >
          {[...destinations].map(([code, text]) => (
            <option key={code} value={code}>
              {text}
            </option>
          ))}
        </select>
      </label>
      <label className="flex h-9 items-center gap-2">
        <input
          type="checkbox"
          checked={draft.archived}
          onChange={(e) => setDraft({ ...draft, archived: e.target.checked })}
        />
        В архиве
      </label>
      <Button
        disabled={busy || !draft.label.trim() || JSON.stringify(item) === JSON.stringify(draft)}
        onClick={save}
      >
        Сохранить
      </Button>
      {message && <p role="alert">{message}</p>}
    </div>
  );
}
export function CatalogSettings() {
  const admin = useUserProvider((s) => s.hasRole(UserRole.ADMIN));
  const { items, error } = useCatalog();
  if (!admin) return null;
  return (
    <details className="mb-4 rounded-lg border px-4 text-sm">
      <summary className="cursor-pointer py-3 font-semibold">Виды справок и маршруты</summary>
      {error && <p role="alert">Справочник недоступен</p>}
      {items.map((item) => (
        <KindEditor key={item.type + "-" + item.revision} item={item} />
      ))}
    </details>
  );
}
