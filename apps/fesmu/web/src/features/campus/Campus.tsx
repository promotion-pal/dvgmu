import { UserRole as Role } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { ROUTE } from "@/shared/config/path";
import { DormitoryPage } from "./page/dormitory.page";
import { TestingPage } from "./page/testing.page";
import { searchDormitoryUsers } from "./widgets/dormitory";
import { portal } from "./widgets/session";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";

function Residence({ refresh }: { refresh: () => void }) {
  const [results, setResults] = useState<UserFull[]>([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(data: FormData, userId?: bigint) {
    setBusy(true);
    setNotice("");
    try {
      if (!userId) {
        const list = await searchDormitoryUsers(String(data.get("query")).trim());
        setResults(list);
        if (!list.length) setNotice("Студенты не найдены");
      } else {
        const room = String(data.get("room")).trim();
        await portal.residenceSave({
          residence: { userId, building: room ? Number(data.get("building")) : 0, room },
        });
        setNotice(room ? "Комната сохранена" : "Студент выселен");
        setResults([]);
        refresh();
      }
    } catch {
      setNotice("Не удалось выполнить операцию. Проверьте данные и права доступа.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="mx-auto my-4 max-w-6xl rounded-lg border p-4">
      <summary className="cursor-pointer font-medium">Заселение и смена комнаты</summary>
      <form
        className="mt-4 flex gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(new FormData(e.currentTarget));
        }}
      >
        <input
          className="rounded border p-2"
          required
          minLength={2}
          name="query"
          placeholder="ФИО, группа или зачётка"
        />
        <button disabled={busy}>Найти</button>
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
              <select
                aria-label="Общежитие"
                name="building"
                defaultValue={dormitory?.building ?? 2}
              >
                {[2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    Общежитие №{n}
                  </option>
                ))}
              </select>
              <input
                className="w-28 rounded border p-2"
                name="room"
                required
                type="number"
                min={100}
                max={5099}
                defaultValue={dormitory?.room}
                placeholder="Комната"
              />
              <button disabled={busy}>Сохранить</button>
              {dormitory && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm("Выселить студента из комнаты?"))
                      void submit(new FormData(), user.id);
                  }}
                >
                  Выселить
                </button>
              )}
            </form>
          ),
      )}
    </details>
  );
}
export default function Campus({ dormitory }: { dormitory?: boolean }) {
  const [revision, setRevision] = useState(0);
  const can = useUserProvider((s) => s.hasPermission);
  const student = useUserProvider((s) => s.user?.roles.includes(Role.STUDENT));
  const { sessionId } = useParams();
  const { pathname } = useLocation();
  if (dormitory)
    return (
      <>
        {can("dormitory.manage") && <Residence refresh={() => setRevision((n) => n + 1)} />}
        <DormitoryPage key={revision} />
      </>
    );
  if (
    !student &&
    !can("test.manage", "test.current_manage", "test.exam_manage", "test.results_approve")
  )
    return <p>Нет доступа к тестированию</p>;
  if (sessionId && !/^[1-9]\d{0,17}$/.test(sessionId)) return <p>Некорректный номер сессии</p>;
  return (
    <TestingPage
      key={pathname}
      initialCategory={pathname === ROUTE.EXAM_TEST ? "all" : undefined}
      analysisSessionId={sessionId ? BigInt(sessionId) : undefined}
    />
  );
}
