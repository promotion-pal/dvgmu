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
import "./modal.css";

interface CommonModalProps extends ComponentProps<typeof Dialog> {
  title?: string;
  children: ReactNode;
  description?: string;
  className?: string;
  width?: number | string;
}
export const CommonModal: FC<CommonModalProps> = ({
  title,
  description,
  children,
  className,
  width,
  ...dialog
}) => {
  const maxWidth = typeof width === "number" ? `${width}px` : width;
  return (
    <Dialog {...dialog}>
      <DialogContent className={`common-modal-content ${className ?? ""}`} style={maxWidth ? { maxWidth } : undefined}>
        <DialogHeader className="common-modal-header gap-1">
          <DialogTitle className={title ? "common-modal-title text-lg leading-6" : "sr-only"}>
            {title ? appText(title) : "Диалоговое окно"}
          </DialogTitle>
          {description && <DialogDescription className="common-modal-description text-sm leading-5">{appText(description)}</DialogDescription>}
        </DialogHeader>

        <div className="common-modal-body">{localizeReactNode(children)}</div>
      </DialogContent>
    </Dialog>
  );
};
