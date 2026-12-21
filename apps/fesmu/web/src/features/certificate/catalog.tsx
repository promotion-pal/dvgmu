import { useState } from "react";
import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { useUserProvider } from "@/features/provider/user.provider";
import { catalogUrl, useCatalog, type Kind } from "./use-catalog";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Checkbox } from "@/shared/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";

const destinations = new Map([
  [-1, "Деканат факультета студента"],
  [0, "Общий журнал (доступ ко всем факультетам)"],
  [10, "Лечебный факультет"],
  [20, "Педиатрический факультет"],
  [30, "Стоматологический факультет"],
  [40, "Факультет фармации и биомедицины"],
  [71, "Медико-гуманитарный факультет"],
]);

function KindEditor({ item }: { item: Kind }) {
  const [draft, setDraft] = useState(item);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const response = await fetch(catalogUrl, {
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
    <div className="grid grid-cols-1 items-end gap-3 border-t py-4 @min-[45rem]/page:grid-cols-2 @min-[56rem]/page:grid-cols-[1fr_1fr_auto_auto]">
      <label className="grid min-w-0 grid-cols-1 gap-1">
        Название · ID {item.type}
        <Input
          maxLength={120}
          value={draft.label}
          onChange={(e) => setDraft({ ...draft, label: e.target.value })}
        />
      </label>
      <div className="grid min-w-0 grid-cols-1 gap-1">
        <label htmlFor={`destination-${item.type}`}>Получатель новых заказов</label>
        <Select
          value={String(draft.destination)}
          onValueChange={(value) => setDraft({ ...draft, destination: Number(value) })}
        >
          <SelectTrigger id={`destination-${item.type}`} className="w-full text-left">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[...destinations].map(([code, text]) => (
              <SelectItem key={code} value={String(code)}>{text}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <label className="portal-action-row flex min-h-11 cursor-pointer items-center gap-2 rounded-xl px-2">
        <Checkbox
          aria-label={`В архиве · ${item.label}`}
          checked={draft.archived}
          onCheckedChange={(checked) => setDraft({ ...draft, archived: checked === true })}
        />
        В архиве
      </label>
      <Button
        disabled={busy || !draft.label.trim() || JSON.stringify(item) === JSON.stringify(draft)}
        onClick={save}
      >
        Сохранить
      </Button>
      {message && <p role="alert" className="col-span-full text-destructive">{message}</p>}
    </div>
  );
}
export function CatalogSettings() {
  const admin = useUserProvider((s) => s.hasRole(UserRole.ADMIN));
  const { items, error } = useCatalog();
  if (!admin) return null;
  return (
    <details className="mb-4 min-w-0 rounded-xl border px-4 text-sm wrap-anywhere">
      <summary className="portal-action-row -mx-4 min-h-11 cursor-pointer rounded-xl px-4 py-3 font-semibold">Виды справок и маршруты</summary>
      {error && <p role="alert" className="text-destructive">Справочник недоступен</p>}
      {items.map((item) => (
        <KindEditor key={item.type + "-" + item.revision} item={item} />
      ))}
    </details>
  );
}
