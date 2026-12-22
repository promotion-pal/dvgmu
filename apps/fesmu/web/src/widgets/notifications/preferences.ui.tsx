import { useState } from "react";
import type { Preferences } from "@fesmu/contract/notification/service/center.service_pb";
import { BellIcon, MailIcon } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Switch } from "@/shared/ui/switch";
import { inbox } from "./notifications.api";
import { useInboxAction } from "./notifications.fn";
import { categoryLabel } from "./notifications.utils";

export function PreferencesForm({ data, stale, retry, onSave }: {
  data: Preferences; stale: boolean; retry: () => void; onSave: (updated: Preferences) => void;
}) {
  const [changes, setChanges] = useState(new Map<string, boolean>());
  const [saved, setSaved] = useState(false);
  const action = useInboxAction();
  const categories = data.availableCategories;
  const shownInBell = (category: string) => !data.portal?.mutedCategories.includes(category);
  const bell = (category: string) => changes.get("bell:" + category) ?? shownInBell(category);
  const mail = (category: string) => changes.get("mail:" + category) ?? data.emailCategories.includes(category);
  const autoRead = !data.portal?.manualRead;
  const automatic = changes.get("automatic") ?? autoRead;
  const changed = automatic !== autoRead || categories.some((category) =>
    bell(category) !== shownInBell(category) || mail(category) !== data.emailCategories.includes(category));
  const toggle = (key: string, label: string, checked: boolean) => (
    <label key={key} className="flex min-h-11 cursor-pointer items-center justify-between gap-4 py-3">
      {label}
      <Switch checked={checked} disabled={action.busy} onCheckedChange={(value) => {
        setSaved(false);
        setChanges((prev) => new Map(prev).set(key, value));
      }} />
    </label>
  );

  return (
    <form className="max-w-3xl space-y-4" aria-busy={action.busy}
      onSubmit={(event) => {
        event.preventDefault();
        if (!changed || stale) return;
        void action.run(async () => {
          onSave(await inbox.updatePreferences({
            emailCategories: categories.filter(mail),
            portal: { mutedCategories: categories.filter((category) => !bell(category)), manualRead: !automatic },
          }));
          setChanges(new Map());
          setSaved(true);
        });
      }}>
      {stale && <p role="status">Не удалось обновить настройки. <Button type="button" variant="link" onClick={retry}>Повторить</Button></p>}
      <section aria-labelledby="portal-settings" className="space-y-3 rounded-[1.25rem] border bg-card p-4 @lg:p-6">
        <h2 id="portal-settings" className="flex items-center gap-3 text-xl font-semibold">
          <BellIcon className="shrink-0 text-brand" />На портале
        </h2>
        <p className="text-muted-foreground">Выберите, что показывать в колокольчике и учитывать в счётчике.
          Важные сообщения видны всегда. В истории сохраняются все уведомления.</p>
        <div className="divide-y border-t">
          {categories.map((category) => toggle("bell:" + category, categoryLabel(category), bell(category)))}
          {toggle("automatic", "Отмечать прочитанным при открытии", automatic)}
        </div>
      </section>
      <section aria-labelledby="email-settings" className="space-y-3 rounded-[1.25rem] border bg-card p-4 @lg:p-6">
        <h2 id="email-settings" className="flex items-center gap-3 text-xl font-semibold">
          <MailIcon className="shrink-0 text-brand" />Электронная почта
        </h2>
        <p className="text-muted-foreground">Письмо содержит ссылку на сообщение в личном кабинете.</p>
        <div className="divide-y border-t">
          {categories.map((category) => toggle("mail:" + category, categoryLabel(category), mail(category)))}
        </div>
      </section>
      {action.error ? <p role="alert" className="text-destructive">{action.error}</p> :
        saved && <p role="status" className="text-success">Настройки сохранены.</p>}
      <Button type="submit" disabled={!changed || action.busy || stale}>{action.busy ? "Сохраняем…" : "Сохранить настройки"}</Button>
    </form>
  );
}
