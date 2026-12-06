import { Link, useSearchParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { dictionaryPage } from "./dictionary-shared";
import { TaskResultReview } from "./task-result-review";

export default function TaskReviewPage() {
  const [params, setParams] = useSearchParams();
  const uuid = params.get("uuid") ?? "";
  const userUuid = useUserProvider((state) => state.user?.uuid);

  return (
    <div className={`${dictionaryPage} space-y-5`}>
      <Button asChild size="sm" variant="outline"><Link to={ROUTE.ASSIGNED_TASKS}>К списку «Назначено мне»</Link></Button>
      <h1 className="text-2xl font-semibold">Проверка результата по UUID</h1>
      <form key={uuid} className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
        event.preventDefault();
        const value = String(new FormData(event.currentTarget).get("uuid") ?? "").trim();
        if (value) setParams({ uuid: value });
      }}>
        <label className="grid min-w-0 flex-1 max-w-md gap-1.5 text-sm font-medium">
          UUID заявки
          <Input name="uuid" required defaultValue={uuid} pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}" />
        </label>
        <Button type="submit">Открыть проверку</Button>
      </form>
      {uuid && <TaskResultReview key={JSON.stringify([userUuid, uuid])} uuid={uuid} standalone />}
    </div>
  );
}
