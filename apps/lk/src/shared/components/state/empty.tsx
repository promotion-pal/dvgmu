import { FolderIcon } from "lucide-react";

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from "@/shared/ui/empty";

export function CommonEmpty({ filtered = false }: { filtered?: boolean }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FolderIcon />
        </EmptyMedia>

        <EmptyTitle>{filtered ? "Ничего не найдено" : "Здесь пока пусто"}</EmptyTitle>

        <EmptyDescription>
          {filtered ? "Измените запрос или сбросьте фильтры." : "В этом разделе пока нет записей."}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

