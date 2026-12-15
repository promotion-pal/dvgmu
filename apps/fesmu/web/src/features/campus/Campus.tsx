import { UserRole as Role } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { useState } from "react";
import { useParams } from "react-router-dom";
import { useUserProvider } from "@/features/provider/user.provider";
import { ConnectError } from "@connectrpc/connect";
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
          className="min-w-0 flex-1 rounded border p-2"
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
              {activeResidentStudent(student?.status) ? (
                <>
                  <select
                    aria-label="Общежитие"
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
                </>
              ) : (
                <span>Общежитие №{dormitory?.building}, комната {dormitory?.room} · нет активного зачисления</span>
              )}
              {dormitory && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm("Выселить студента и отменить все его дежурства с сегодняшнего дня?"))
                      void submit(new FormData(), user.id, true);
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

export default function Campus({ mode }: { mode: "dormitory" | "student" | "manager" }) {
  const [revision, setRevision] = useState(0);
  const can = useUserProvider((s) => s.hasPermission);
  const student = useUserProvider((s) => s.user?.roles.includes(Role.STUDENT));
  const { sessionId } = useParams();
  if (mode === "dormitory")
    return (
      <>
        {can("dormitory.manage") && <Residence refresh={() => setRevision((n) => n + 1)} />}
        <DormitoryPage key={revision} />
      </>
    );
  if (mode === "student" && !student) return <p>Раздел доступен студентам.</p>;
  if (sessionId && !/^[1-9]\d{0,17}$/.test(sessionId)) return <p>Некорректный номер сессии</p>;
  return (
    <TestingPage
      key={`${mode}:${sessionId ?? "list"}`}
      mode={mode}
      analysisSessionId={sessionId ? BigInt(sessionId) : undefined}
    />
  );
}
