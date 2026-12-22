import { UserRole as Role } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { useState } from "react";
import { useParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { ConnectError } from "@connectrpc/connect";
import { CommonWrapper } from "./shared/components/common-wrapper";
import { DormitoryPage } from "./page/dormitory.page";
import { TestingPage } from "./page/testing.page";
import { activeResidentStudent, searchDormitoryUsers } from "./widgets/dormitory";
import { portal } from "./widgets/session";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";

function Residence({ refresh }: { refresh: () => void }) {
  const [results, setResults] = useState<UserFull[]>([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(data: FormData, userId?: bigint, confirmEviction = false) {
    setBusy(true);
    setNotice("");
    try {
      if (!userId) {
        const list = await searchDormitoryUsers(String(data.get("query")).trim(), true);
        setResults(list);
        if (!list.length) setNotice("Студенты не найдены");
      } else {
        const room = String(data.get("room") ?? "").trim();
        if (!room && !confirmEviction) return;
        await portal.residenceSave({
          confirmEviction,
          residence: { userId, building: room ? Number(data.get("building")) : 0, room },
        });
        setNotice(room ? "Комната сохранена" : "Студент выселен");
        setResults([]);
        refresh();
      }
    } catch (error) {
      setNotice(error instanceof ConnectError ? error.rawMessage : "Не удалось выполнить операцию. Проверьте данные и права доступа.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded-2xl bg-muted px-4 open:pb-2">
      <summary className="portal-action-row -mx-4 min-h-11 rounded-2xl px-4 py-4 font-medium">Заселение и смена комнаты</summary>
      <form
        className="portal-filters my-2 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(new FormData(e.currentTarget));
        }}
      >
        <label className="flex min-w-0 flex-[1_1_16rem] flex-col gap-1">
          <span className="text-xs font-medium text-muted-foreground">Поиск</span>
          <Input
            className="rounded-control bg-background dark:bg-background"
            aria-label="ФИО, группа или зачётка"
            type="search"
            required
            minLength={2}
            name="query"
            placeholder="ФИО, группа или зачётка"
          />
        </label>
        <Button type="submit" disabled={busy}>Найти</Button>
      </form>
      <p role="status">{notice}</p>
      {results.map(
        ({ user, student, dormitory }) =>
          user && (
            <form
              key={user.id}
              className="flex flex-wrap items-center gap-3 border-b py-3"
              onSubmit={(e) => {
                e.preventDefault();
                void submit(new FormData(e.currentTarget), user.id);
              }}
            >
              <span>
                {user.lastName} {user.firstName} {user.patronymic} · {student?.group} ·{" "}
                {student?.recordBook}
              </span>
              {activeResidentStudent(student?.status) ? (
                <>
                  <select
                    aria-label="Общежитие"
                    className="min-h-11 max-w-full rounded-md border border-input bg-background px-3"
                    name="building"
                    required
                    defaultValue={dormitory?.building ?? ""}
                  >
                    <option value="" disabled>Выберите общежитие</option>
                    {[2, 3, 4].map((n) => (
                      <option key={n} value={n}>
                        Общежитие №{n}
                      </option>
                    ))}
                  </select>
                  <Input
                    className="w-32 max-w-full bg-background dark:bg-background"
                    aria-label="Комната"
                    name="room"
                    required
                    type="number"
                    min={100}
                    max={5099}
                    defaultValue={dormitory?.room}
                    placeholder="Комната"
                  />
                  <Button type="submit" disabled={busy}>Сохранить</Button>
                </>
              ) : (
                <span>Общежитие №{dormitory?.building}, комната {dormitory?.room} · нет активного зачисления</span>
              )}
              {dormitory && (
                <Button
                  variant="destructive"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm("Выселить студента и отменить все его дежурства с сегодняшнего дня?"))
                      void submit(new FormData(), user.id, true);
                  }}
                >
                  Выселить
                </Button>
              )}
            </form>
          ),
      )}
    </details>
  );
}

export default function Campus({ mode }: { mode: "dormitory" | "student" | "manager" }) {
  const [revision, setRevision] = useState(0);
  const can = useUserProvider((s) => s.hasPermission);
  const student = useUserProvider((s) => s.user?.roles.includes(Role.STUDENT));
  const { sessionId } = useParams();
  if (mode === "dormitory")
    return (
      <>
        {can("dormitory.manage") && (
          <CommonWrapper className="pb-0">
            <Residence refresh={() => setRevision((n) => n + 1)} />
          </CommonWrapper>
        )}
        <DormitoryPage key={revision} />
      </>
    );
  if (mode === "student" && !student) {
    return (
      <CommonWrapper title="Экзаменационные тесты">
        <p className="rounded-2xl bg-muted p-4 text-muted-foreground">Раздел доступен студентам.</p>
      </CommonWrapper>
    );
  }
  if (sessionId && !/^[1-9]\d{0,17}$/.test(sessionId)) {
    return (
      <CommonWrapper title="Анализ сессии">
        <p role="alert" className="rounded-2xl bg-muted p-4 text-destructive">Некорректный номер сессии</p>
      </CommonWrapper>
    );
  }
  return (
    <TestingPage
      key={`${mode}:${sessionId ?? "list"}`}
      mode={mode}
      analysisSessionId={sessionId ? BigInt(sessionId) : undefined}
    />
  );
}
