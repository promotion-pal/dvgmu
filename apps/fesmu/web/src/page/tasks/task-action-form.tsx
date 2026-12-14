import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";

import { validTaskText } from "./task-text";

export function TaskActionForm({ label, submitLabel, pending, onSubmit, onCancel }: {
  label: string;
  submitLabel: string;
  pending: boolean;
  onSubmit: (text: string) => void;
  onCancel?: () => void;
}) {
  const [text, setText] = useState("");
  const valid = validTaskText(text.trim());

  return (
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      if (valid && !pending) onSubmit(text.trim());
    }}>
      <label className="grid gap-1.5 text-sm font-medium">
        {label}
        <Textarea rows={3} value={text} onChange={({ target }) => setText(target.value)} required disabled={pending} />
        <span className="text-muted-foreground">До 4000 символов</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!valid || pending}>{submitLabel}</Button>
        {onCancel && <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>Отмена</Button>}
      </div>
    </form>
  );
}
