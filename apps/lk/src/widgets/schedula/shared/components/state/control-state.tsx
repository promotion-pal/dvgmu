import type { FC, ReactNode } from "react";
import { cn } from "@/widgets/schedula/shared/lib/utils";
import { CommonEmpty } from "./empty";
import { CommonError } from "./error";
import { CommonSkeleton } from "./skeleton";

export interface CommonControlState {
  isError: boolean;
  isEmpty: boolean;
  isLoading: boolean;
}

interface CommonControlStateProps extends CommonControlState {
  error?: ReactNode;
  empty?: ReactNode;
  filtered?: boolean;
  loading?: ReactNode;
  children?: ReactNode;
  styleWrapper?: string;
}

const CommonControlState: FC<CommonControlStateProps> = ({
  error = <CommonError />,
  isError,
  loading = <CommonSkeleton />,
  isLoading,
  filtered,
  empty = <CommonEmpty filtered={filtered} />,
  isEmpty,
  children,
  styleWrapper,
}) => {
  return (
    // min-height keeps the page from jolting when a live filter shrinks the
    // list down to empty/error content that's much shorter than the grid.
    <section aria-busy={isLoading} className={cn("min-h-40 min-w-0", styleWrapper)}>
      {isError ? (
        error
      ) : isLoading ? (
        <div role="status" aria-label="Загрузка">
          {loading}
        </div>
      ) : isEmpty ? (
        <div role="status">{empty}</div>
      ) : (
        children
      )}
    </section>
  );
};

export { CommonControlState };
