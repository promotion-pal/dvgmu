import type { ReactNode } from "react";
import type { Audience, Person } from "@fesmu/contract/notification/service/center.service_pb";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { CommonControlState } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";
import { departmentName, facetKey, facetName, personName } from "./admin.utils";

export function AudienceSummary({ audience, people }: { audience?: Audience; people: Person[] }) {
  if (audience?.everyone) return <p>Весь университет</p>;
  if (!audience?.students.length && !audience?.departmentIds.length && !people.length) {
    return <p className="text-muted-foreground">Получатели не выбраны.</p>;
  }
  return (
    <details>
      <summary className="min-h-11 cursor-pointer py-2 font-medium text-brand">Выбранная аудитория</summary>
      <ul className="grid gap-1">
        {audience?.students.map((f) => <li key={facetKey(f)}>{facetName(f)}</li>)}
        {audience?.departmentIds.map((id) => <li key={id}>{departmentName(id)}</li>)}
        {people.map((p) => <li key={p.uuid}>{personName(p)}</li>)}
      </ul>
    </details>
  );
}

export function BackToJournal() {
  return <Button asChild variant="outline"><Link to={ROUTE.MAILINGS}><ArrowLeft /> К журналу</Link></Button>;
}

export function Pages({ offset, next, size, change }: {
  offset: number;
  next: number;
  size: number;
  change: (offset: number) => void;
}) {
  if (!offset && !next) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Button type="button" variant="outline" disabled={!offset} onClick={() => change(Math.max(0, offset - size))}>
        <ChevronLeft /> Назад
      </Button>
      <span className="text-sm tabular-nums">Страница {Math.floor(offset / size) + 1}</span>
      <Button type="button" variant="outline" disabled={!next} onClick={() => change(next)}>
        Далее <ChevronRight />
      </Button>
    </div>
  );
}

export function ConfirmAction({ trigger, title, description, onConfirm, disabled }: {
  trigger: ReactNode;
  title: string;
  description: ReactNode;
  onConfirm: () => void;
  disabled: boolean;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="text-destructive" disabled={disabled}>{trigger}</Button>
      </DialogTrigger>
      <DialogContent className="notifications gap-4 rounded-[1.625rem] border text-base [overflow-wrap:anywhere]" showCloseButton={false}>
        <DialogTitle className="text-xl">{title}</DialogTitle>
        <DialogDescription className="text-base">{description}</DialogDescription>
        <div className="flex flex-wrap gap-2">
          <DialogClose asChild><Button type="button" variant="outline">Вернуться</Button></DialogClose>
          <DialogClose asChild>
            <Button type="button" disabled={disabled} onClick={onConfirm}>{trigger}</Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function QueryState<T>({ query, children }: {
  query: { data?: T; error?: string; busy: boolean; refresh: () => void };
  children: (data: T) => ReactNode;
}) {
  return (
    <CommonControlState
      styleWrapper="min-h-0 min-w-0"
      isError={!!query.error}
      isLoading={!query.data}
      isEmpty={false}
      loading={<p role="status" className="py-4 text-muted-foreground">Загружаем…</p>}
      error={
        <div role="alert" className="grid justify-items-start gap-2">
          <p className="text-destructive">{query.error}</p>
          <Button type="button" variant="outline" onClick={query.refresh} disabled={query.busy}>Повторить</Button>
        </div>
      }
    >
      {query.data && <div aria-busy={query.busy}>{children(query.data)}</div>}
    </CommonControlState>
  );
}
