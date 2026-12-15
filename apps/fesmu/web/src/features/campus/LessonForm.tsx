import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { useState } from "react";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { useUserProvider } from "@/features/provider/user.provider";
import { attendanceLabels, reasonLabels } from "./widgets/education";
import { portal } from "./widgets/session";

export function LessonForm({
  profiles,
  reload,
}: {
  profiles: UserFull[];
  reload: () => Promise<void>;
}) {
  const can = useUserProvider((s) => s.hasRole);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  if (!can(UserRole.ADMIN)) return null;
  async function save(form: HTMLFormElement) {
    const data = new FormData(form);
    const field = (name: string) => String(data.get(name) ?? "").trim();
    setBusy(true);
    try {
      await portal.lessonAdd({
        studentId: BigInt(field("student")),
        lesson: {
          subject: field("subject"),
          teacher: field("teacher"),
          semester: field("semester"),
          lessonDate: timestampFromDate(new Date(field("date"))),
          grade: Number(field("grade")),
          attendance: Number(field("attendance")),
          absenceReason: Number(field("reason")),
          note: field("note"),
        },
      });
      setNotice("Запись добавлена");
      form.reset();
      await reload();
    } catch {
      setNotice("Не удалось добавить запись. Проверьте поля и доступ к факультету.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded-lg border p-4">
      <summary className="cursor-pointer font-medium">Добавить занятие</summary>
      <form
        className="mt-4 grid gap-3 sm:grid-cols-2 [&_input]:rounded [&_input]:border [&_input]:p-2 [&_select]:border [&_select]:p-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save(e.currentTarget);
        }}
      >
        <select aria-label="Студент" required name="student">
          <option value="">Выберите студента</option>
          {profiles.map(
            ({ user, student }) =>
              student && (
                <option key={student.id} value={String(student.id)}>
                  {student.group} · {user?.lastName} {user?.firstName} {user?.patronymic} ·{" "}
                  {student.recordBook}
                </option>
              ),
          )}
        </select>
        <input required type="date" name="date" aria-label="Дата занятия" />
        <input required name="subject" placeholder="Дисциплина" />
        <input required name="teacher" placeholder="Преподаватель" />
        <input required name="semester" placeholder="Семестр" />
        <input type="number" min={1} max={5} name="grade" placeholder="Оценка, если есть" />
        <select aria-label="Посещаемость" name="attendance">
          {Object.entries(attendanceLabels).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
        <select aria-label="Причина отсутствия" name="reason">
          {Object.entries(reasonLabels).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
        <input name="note" placeholder="Примечание" />
        <button className="rounded bg-primary p-2 text-primary-foreground" disabled={busy}>
          Добавить
        </button>
      </form>
      <p role="status">{notice}</p>
    </details>
  );
}
