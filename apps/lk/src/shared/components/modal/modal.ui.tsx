import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import type { ComponentProps, FC, ReactNode } from "react";
import { localizeReactNode } from "@/shared/lib/localize-react-node";
import { appText } from "@/widgets/test/testing-i18n";

interface CommonModalProps extends ComponentProps<typeof Dialog> {
  title?: string;
  children: ReactNode;
  description?: string;
  className?: string;
}
export const CommonModal: FC<CommonModalProps> = ({
  title,
  description,
  children,
  className,
  ...dialog
}) => {
  return (
    <Dialog {...dialog}>
      <DialogContent className={className}>
        <DialogHeader className="gap-1">
          <DialogTitle className={title ? "text-lg leading-6" : "sr-only"}>
            {title ? appText(title) : "Диалоговое окно"}
          </DialogTitle>
          {description && <DialogDescription className="text-sm leading-5">{appText(description)}</DialogDescription>}
        </DialogHeader>

        {localizeReactNode(children)}
      </DialogContent>
    </Dialog>
  );
};
