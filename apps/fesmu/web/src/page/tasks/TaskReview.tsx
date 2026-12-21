import type { CallOptions } from "@connectrpc/connect";
import type { TaskResultReviewsCursor } from "@fesmu/contract/tasks/service/task_service_pb";
import { useCallback, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { taskClient } from "@/features/tasks/api";
import { CommonError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { dictionaryCard, dictionaryPage } from "./dictionary-shared";
import { TaskResultReview } from "./task-result-review";
import { TaskTime } from "./task-time";
import { useTaskRequest } from "./use-task-request";

export default function TaskReviewPage() {
  const [params] = useSearchParams();
  const uuid = params.get("uuid");
  const userUuid = useUserProvider((state) => state.user?.uuid);

  return (
    <div className={`${dictionaryPage} space-y-5`}>
      {uuid && <Button asChild variant="outline"><Link to={ROUTE.TASK_REVIEW}>К списку на проверке</Link></Button>}
      <h1 className="h1">{uuid ? "Проверка результата" : "На проверке"}</h1>
      {uuid
        ? <TaskResultReview key={JSON.stringify([userUuid, uuid])} uuid={uuid} standalone />
        : <ReviewList key={userUuid} />}
    </div>
  );
}

function ReviewList() {
  const [after, setAfter] = useState<TaskResultReviewsCursor>();
  const load = useCallback((_: string, options: CallOptions) =>
    taskClient.listTaskResultReviews({ pageSize: 20, after }, options), [after]);
  const { state, retry } = useTaskRequest(load, "");

  if (state.status === "loading") return <p role="status">Загружаем заявки…</p>;
  if (state.status !== "ready") {
    return <CommonError title="Не удалось загрузить заявки на проверку" onRetry={retry} />;
  }

  const { reviews, nextCursor } = state.data;
  return (
    <>
      {reviews.length ? (
        <ul className={`${dictionaryCard} divide-y`}>
          {reviews.map((review) => (
            <li key={review.uuid} className="portal-action-row flex flex-wrap items-center justify-between gap-3 rounded-xl p-3">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">№ {review.number}</p>
                <Link
                  className="inline-flex min-h-11 items-center wrap-anywhere font-semibold text-brand hover:underline"
                  to={{ pathname: ROUTE.TASK_REVIEW, search: new URLSearchParams({ uuid: review.uuid }).toString() }}
                >
                  {review.title}
                </Link>
              </div>
              <p className="text-sm text-muted-foreground">Проверить до <TaskTime value={review.dueAt} /></p>
            </li>
          ))}
        </ul>
      ) : <p className="text-muted-foreground">Нет заявок, ожидающих вашей проверки.</p>}
      <div className="flex flex-wrap gap-2">
        {after && <Button variant="outline" onClick={() => { retry(); setAfter(undefined); }}>К первой странице</Button>}
        {nextCursor && <Button variant="outline" onClick={() => { retry(); setAfter(nextCursor); }}>Следующая страница</Button>}
      </div>
    </>
  );
}
