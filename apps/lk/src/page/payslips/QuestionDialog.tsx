import { Send } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { DialogTitle, DialogClose, DialogDescription } from "@/shared/ui/dialog";
import { Textarea } from "@/shared/ui/textarea";
import type { Question } from "./model";

interface Props {
  question: Question;
  draft: string;
  edit: (text: string) => void;
  submit: () => void;
  server?: boolean;
  sending?: boolean;
  error?: string;
}

export function QuestionDialog({ question, draft, edit, submit, server, sending, error }: Props) {
  return (
    <>
      <DialogTitle className="pr-8">Обратиться в бухгалтерию</DialogTitle>
      <form
        className="grid min-w-0 gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim() && !sending) submit();
        }}
      >
        <div className="rounded-lg bg-muted p-3">
          <p className="text-xs text-muted-foreground">{question.details}</p>
          <p className="mt-1 font-semibold">{question.title}</p>
        </div>
        <label htmlFor="payslip-question" className="font-medium">
          Ваш вопрос
        </label>
        <Textarea
          id="payslip-question"
          aria-describedby={error ? "payslip-question-error" : undefined}
          className="min-h-26"
          value={draft}
          onChange={(e) => edit(e.target.value)}
          required
          disabled={sending}
          maxLength={2000}
          placeholder="Что вы хотите уточнить?"
        />
        <DialogDescription>
          {server
            ? "Вопрос поступит в закрытую очередь бухгалтерии. Ответ появится в «Моих обращениях»."
            : "Учебная отправка. Вопрос не поступит в бухгалтерию и сохранится только до выхода из раздела или перезагрузки страницы."}
        </DialogDescription>
        {error && <p id="payslip-question-error" className="text-sm text-destructive" role="alert">{error}</p>}
        <div className="grid gap-2 sm:grid-cols-2">
          <DialogClose asChild>
            <Button type="button" variant="outline" className="h-11" disabled={sending}>
              Отмена
            </Button>
          </DialogClose>
          <Button type="submit" className="h-11 px-1" disabled={!draft.trim() || sending}>
            <Send className="hidden sm:block" />
            {sending ? "Отправляем…" : "Отправить"}
          </Button>
        </div>
      </form>
    </>
  );
}
