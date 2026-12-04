import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { DialogClose, DialogDescription, DialogTitle } from "@/shared/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import type { Settings } from "./access";
import { scenarios, units, type Scenario } from "./model";
import c from "./analytics.module.css";

export function Picker({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className={c.select}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" className="max-w-[calc(100vw-2rem)]">
        {Object.entries(options).map(([key, title]) => (
          <SelectItem key={key} value={key} className="whitespace-normal">
            {title}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
const departments = Object.fromEntries(units.map((u) => [u.id, u.label]));
export function DemoSettings({
  settings,
  onApply,
}: {
  settings: Settings;
  onApply: (s: Settings) => void;
}) {
  const [draft, set] = useState(settings);
  const rector = draft.role === "rector";
  return (
    <>
      <DialogTitle>Настройки демо</DialogTitle>
      <DialogDescription>
        Все данные вымышлены. Настройки сбрасываются при выходе из раздела или перезагрузке.
      </DialogDescription>
      <form
        className={c.form}
        onSubmit={(e) => {
          e.preventDefault();
          onApply(draft);
        }}
      >
        <div>
          Профиль
          <Picker
            label="Профиль"
            value={draft.role}
            options={{ rector: "Ректор", head: "Руководитель подразделения" }}
            onChange={(v) => set({ ...draft, role: v as Settings["role"], details: "none" })}
          />
        </div>
        {!rector && (
          <div>
            Закреплённое подразделение
            <Picker
              label="Закреплённое подразделение"
              value={draft.assigned}
              options={departments}
              onChange={(assigned) => set({ ...draft, assigned, details: "none" })}
            />
          </div>
        )}
        <div>
          Детализация по сотрудникам
          <Picker
            label="Детализация по сотрудникам"
            value={draft.details}
            options={{
              none: "Без права детализации",
              all: rector ? "Все подразделения" : "Закреплённое подразделение",
              ...(rector ? departments : {}),
            }}
            onChange={(details) => set({ ...draft, details })}
          />
        </div>
        <div>
          Данные за ноябрь
          <Picker
            label="Данные за ноябрь"
            value={draft.scenario}
            options={scenarios}
            onChange={(scenario) => set({ ...draft, scenario: scenario as Scenario })}
          />
          {["missing", "updated", "revoked"].includes(draft.scenario) && (
            <p className={c.note}>В ноябре меняются данные кафедры сестринского дела.</p>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button type="button" variant="outline">
              Отмена
            </Button>
          </DialogClose>
          <Button type="submit">Применить</Button>
        </div>
      </form>
    </>
  );
}
