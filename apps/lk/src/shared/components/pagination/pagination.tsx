import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/shared/ui/button";

interface PaginationLabels {
  navigation: string;
  shown: string;
  of: string;
  perPage: string;
  pageSize: string;
  previous: string;
  next: string;
}

const defaultLabels: PaginationLabels = {
  navigation: "Постраничная навигация", shown: "Показано", of: "из",
  perPage: "На странице", pageSize: "Количество записей на странице",
  previous: "Предыдущая", next: "Следующая",
};

interface PaginationProps {
  labels?: PaginationLabels;
  page: number;
  pageCount: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}

const pageSizes = [10, 25, 50, 100];

export function Pagination({ page, pageCount, pageSize, totalItems, onPageChange, onPageSizeChange, labels = defaultLabels }: PaginationProps) {
  const firstItem = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastItem = Math.min(page * pageSize, totalItems);

  return (
    <nav aria-label={labels.navigation} className="flex flex-col gap-3 border-t border-slate-100 pt-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-slate-500">
        <span>{labels.shown} {firstItem}–{lastItem} {labels.of} {totalItems}</span>
        <label className="flex items-center gap-2">
          <span>{labels.perPage}</span>
          <select
            aria-label={labels.pageSize}
            className="h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30"
            value={pageSize}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
          >
            {pageSizes.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
      </div>
      <div className="flex items-center gap-2 self-end sm:self-auto">
        <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
          <ChevronLeft aria-hidden="true" className="size-4" />{labels.previous}
        </Button>
        <span aria-live="polite" className="min-w-16 text-center text-xs tabular-nums text-slate-600">{page} {labels.of} {pageCount}</span>
        <Button type="button" variant="outline" size="sm" disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>
          {labels.next}<ChevronRight aria-hidden="true" className="size-4" />
        </Button>
      </div>
    </nav>
  );
}
