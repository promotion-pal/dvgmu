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
      title = "Are you absolutely sure?",
  description = "This action cannot be undone. This will permanently delete your account and remove your data from our servers.",
  children,
  className,
  ...dialog
}) => {
  return (
    <Dialog {...dialog} >
      <DialogContent className={className}>
        <DialogHeader>
          <DialogTitle>{appText(title)}</DialogTitle>
          {description && <DialogDescription>{appText(description)}</DialogDescription>}
        </DialogHeader>

        {localizeReactNode(children)}
      </DialogContent>
    </Dialog>
  );
};
