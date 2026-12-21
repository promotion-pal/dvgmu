import { UserRole } from "@fesmu/contract/fesmu/enum/v1/user.enum_pb";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { timestampFromDate } from "@bufbuild/protobuf/wkt";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { useUserProvider } from "@/features/provider/user.provider";
import { attendanceLabels, reasonLabels } from "./widgets/education";
import { portal } from "./widgets/session";

const selectClass = "min-h-11 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2.5 py-1 text-base dark:bg-muted";

export function LessonForm({
  profiles,
  reload,
}: {
  profiles: UserFull[];
  reload: () => void;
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
      reload();
    } catch {
      setNotice("Не удалось добавить запись. Проверьте поля и доступ к факультету.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="group min-w-0 rounded-2xl border bg-card">
      <summary className="portal-action-row flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl p-4 text-sm font-semibold sm:p-5">
        Добавить занятие
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <form
        className="portal-pair items-end border-t p-4 text-sm font-medium sm:p-5 [&_label]:grid [&_label]:gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          void save(e.currentTarget);
        }}
      >
        <label>
          Студент
          <select className={selectClass} required name="student">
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
        </label>
        <label>
          Дата занятия
          <Input required type="date" name="date" />
        </label>
        <label>
          Дисциплина
          <Input required name="subject" />
        </label>
        <label>
          Преподаватель
          <Input required name="teacher" />
        </label>
        <label>
          Семестр
          <Input required name="semester" />
        </label>
        <label>
          Оценка, если есть
          <Input type="number" min={2} max={5} name="grade" />
        </label>
        <label>
          Посещаемость
          <select className={selectClass} name="attendance">
            {Object.entries(attendanceLabels).map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label>
          Причина отсутствия
          <select className={selectClass} name="reason">
            {Object.entries(reasonLabels).map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label>
          Примечание
          <Input name="note" />
        </label>
        <Button type="submit" className="justify-self-start" disabled={busy}>
          Добавить
        </Button>
      </form>
      <p role="status" className="px-4 pb-4 text-sm empty:hidden sm:px-5">{notice}</p>
    </details>
  );
}
