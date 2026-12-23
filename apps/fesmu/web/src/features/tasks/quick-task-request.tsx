import { useContext, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/ui/dialog";
import { Textarea } from "@/shared/ui/textarea";
import { QuickTaskDraftContext, quickTaskParam } from "./quick-task-draft";

export function QuickTaskDraftProvider({ children }: { children: ReactNode }) {
  const [description, setDescription] = useState("");

  // The text may be confidential even before an applicant chooses a service.
  return <QuickTaskDraftContext.Provider value={{ description, setDescription }}>{children}</QuickTaskDraftContext.Provider>;
}

export function QuickTaskRequest() {
  const draft = useContext(QuickTaskDraftContext);
  const navigate = useNavigate();
  if (!draft) return null;

  return (
    <Dialog>
      <DialogTrigger asChild><Button className="rounded-full">Подать заявку</Button></DialogTrigger>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Подать заявку</DialogTitle>
          <DialogDescription>Описание перенесётся в форму выбранной услуги.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(event) => {
          event.preventDefault();
          if (draft.description.trim()) {
            navigate({ pathname: ROUTE.TASKS, search: `?${quickTaskParam}=1` });
          }
        }}>
          <label className="grid gap-1.5 font-medium">
            Краткое описание
            <Textarea
              rows={3}
              required
              value={draft.description}
              onChange={(event) => draft.setDescription(event.currentTarget.value)}
            />
          </label>
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline">Закрыть</Button></DialogClose>
            <Button type="submit" disabled={!draft.description.trim()}>Выбрать услугу</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
