import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/shared/ui/dialog";
import { quickActions, roleNames, useNavigation } from "@/widgets/layout/navigation";

export function QuickActionSettings({ showCalendar }: { showCalendar: boolean }) {
  const { role, items, groups, preferredActions, preferences, saveActions } = useNavigation();
  const [draft, setDraft] = useState<string[]>();
  const selected = quickActions(role, items, showCalendar, draft ?? preferredActions);

  function choose(index: number, url: string) {
    const next = selected.map(item => item.url);
    const previous = next.indexOf(url);
    if (previous !== -1) next[previous] = next[index];
    next[index] = url;
    setDraft(next);
  }

  return (
    <Dialog onOpenChange={open => { if (open) setDraft(undefined); }}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" className="rounded-full text-brand"
          disabled={!preferences.ready} aria-label="Настроить быстрые действия" title="Настроить быстрые действия">
          <SlidersHorizontal />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Быстрые действия</DialogTitle>
          <DialogDescription>
            Выберите кнопки для роли «{roleNames[role]}». Чтобы поменять две кнопки местами, выберите уже занятое действие.
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-4">
          {selected.map((item, index) => (
            <label key={index} className="grid min-w-0 gap-1.5 font-medium">
              Кнопка {index + 1}
              <select className="min-h-11 w-full min-w-0 rounded-xl border border-input px-3 text-base"
                value={item.url} onChange={event => choose(index, event.target.value)}>
                {groups.map(group => {
                  const options = group.items.filter(option => showCalendar || option.url !== ROUTE.SCHEDULA);
                  return options.length > 0 && (
                    <optgroup key={group.label} label={group.label}>
                      {options.map(option => (
                        <option key={option.url} value={option.url}>{option.action ?? option.title}</option>
                      ))}
                    </optgroup>
                  );
                })}
              </select>
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" className="sm:mr-auto" onClick={() => setDraft([])}>По умолчанию</Button>
          <DialogClose asChild><Button variant="outline">Отмена</Button></DialogClose>
          <DialogClose asChild>
            <Button onClick={() => { if (draft) saveActions(draft); }}>Сохранить</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
