import type { ReactNode } from "react";
import { AlertCircleIcon, RefreshCwIcon } from "lucide-react";

import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/shared/ui/empty";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/lib/utils";

interface CommonErrorProps {
  title?: string;
  description?: ReactNode;
  onRetry?: () => void;
  className?: string;
}

export function CommonError({
  title = "Что-то пошло не так",
  description = "Не удалось загрузить данные. Попробуйте обновить страницу.",
  onRetry,
  className,
}: CommonErrorProps = {}) {
  return (
    <Empty role="alert" className={cn("rounded-2xl border border-divider bg-card px-5 py-7 shadow-sm", className)}>
      <EmptyHeader className="gap-2.5">
        <EmptyMedia variant="icon" className="size-12 rounded-2xl bg-destructive/10 text-destructive">
          <AlertCircleIcon />
        </EmptyMedia>

        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription className="max-w-xl leading-6">{description}</EmptyDescription>
      </EmptyHeader>

      {onRetry && (
        <EmptyContent>
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RefreshCwIcon className="size-3.5" />
            Повторить
          </Button>
        </EmptyContent>
      )}
    </Empty>
  );
}

interface CommonServiceErrorProps {
  service?: string;
  hint?: ReactNode;
  onRetry?: () => void;
  className?: string;
}

export function CommonServiceError({
  service,
  hint,
  onRetry,
  className,
}: CommonServiceErrorProps = {}) {
  return (
    <Empty role="alert" className={cn("rounded-2xl border border-divider bg-card px-5 py-7 shadow-sm", className)}>
      <EmptyHeader className="gap-2.5">
        <EmptyMedia variant="icon" className="size-12 rounded-2xl bg-destructive/10 text-destructive">
          <AlertCircleIcon />
        </EmptyMedia>

        <EmptyTitle>Сервис недоступен</EmptyTitle>

        <EmptyDescription className="max-w-xl leading-6">
          Не удалось загрузить данные{service ? ` ${service}` : ""}. Попробуйте повторить запрос.
        </EmptyDescription>
      </EmptyHeader>

      <EmptyContent className="gap-2.5">
        {hint && (
          <p className="rounded-lg border border-divider bg-muted/50 px-3 py-1.5 font-mono text-xs text-muted-foreground">
            Код ошибки: {hint}
          </p>
        )}

        {onRetry && (
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RefreshCwIcon className="size-3.5" />
            Повторить подключение
          </Button>
        )}
      </EmptyContent>
    </Empty>
  );
}
