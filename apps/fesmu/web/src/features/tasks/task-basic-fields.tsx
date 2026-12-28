import { TaskTitleMode, type TaskBasicFields } from "@fesmu/contract/tasks/entity/service_form_pb";
import { useId } from "react";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";

export const defaultTitleLabel = "Тема заявки";
export const defaultDescriptionLabel = "Подробности";

type Props = {
  basic?: TaskBasicFields;
  confidential?: boolean;
  descriptionRequired?: boolean;
  title?: string;
  description?: string;
  onDescription?: (value: string) => void;
  error?: { fieldName?: string; message: string };
};

export function TaskBasicInputs({ basic, confidential, descriptionRequired, title, description, onDescription, error }: Props) {
  const titleErrorId = useId();
  const descriptionErrorId = useId();
  const titleError = error?.fieldName === "title" ? error.message : "";
  const descriptionError = error?.fieldName === "description" ? error.message : "";
  const manual = !basic || basic.titleMode === TaskTitleMode.MANUAL;
  return (
    <>
      {confidential ? (
        <p className="text-sm">Тема заявки · Конфиденциальное обращение</p>
      ) : manual ? (
        <label className="grid min-w-0 gap-1.5 wrap-anywhere font-medium">
          {basic?.titleLabel.trim() || defaultTitleLabel} *
          <Input name="title" defaultValue={title} required
            placeholder={basic?.titleHint.trim() || "Кратко опишите, что вам необходимо"}
            aria-invalid={!!titleError} aria-describedby={titleError ? titleErrorId : undefined} />
          {titleError && <span id={titleErrorId} role="alert" className="text-sm text-destructive">{titleError}</span>}
        </label>
      ) : basic.titleMode === TaskTitleMode.TEMPLATE && (
        <p className="text-sm text-muted-foreground">Тема заявки будет составлена из ответов в форме.</p>
      )}
      {!basic?.descriptionHidden && (
        <label className="grid min-w-0 gap-1.5 wrap-anywhere font-medium">
          {basic?.descriptionLabel.trim() || defaultDescriptionLabel}{descriptionRequired && " *"}
          <Textarea name="description" rows={3} required={descriptionRequired}
            placeholder={basic?.descriptionHint.trim() || "Укажите детали, которые помогут выполнить заявку"}
            aria-invalid={!!descriptionError} aria-describedby={descriptionError ? descriptionErrorId : undefined}
            defaultValue={description} onChange={event => onDescription?.(event.currentTarget.value)} />
          {descriptionError && <span id={descriptionErrorId} role="alert" className="text-sm text-destructive">{descriptionError}</span>}
        </label>
      )}
    </>
  );
}
