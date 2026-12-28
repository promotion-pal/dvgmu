import type { TaskAssigneeSummary } from "@fesmu/contract/tasks/service/task_service_pb";
import { useEffect, useState } from "react";
import { fetchEmployeeOrganization } from "@/widgets/users/users.api";
import { dictionaryCard } from "./dictionary-shared";
import { formatResponseTime } from "./task-sla";

const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("ru-RU", { style: "percent", maximumFractionDigits: 1 });
const columns = [
  "Открыто",
  "Завершено",
  "Среднее время выполнения",
  "Выполнено в срок",
  "Средняя оценка",
];

type Metrics = Pick<
  TaskAssigneeSummary,
  | "open"
  | "completed"
  | "completionSeconds"
  | "completedWithSla"
  | "completedOnTime"
  | "ratings"
  | "ratingSum"
>;

const zero: Metrics = {
  open: 0n,
  completed: 0n,
  completionSeconds: 0,
  completedWithSla: 0n,
  completedOnTime: 0n,
  ratings: 0n,
  ratingSum: 0n,
};

function addMetrics(total: Metrics, item: Metrics): Metrics {
  return {
    open: total.open + item.open,
    completed: total.completed + item.completed,
    completionSeconds: total.completionSeconds + item.completionSeconds,
    completedWithSla: total.completedWithSla + item.completedWithSla,
    completedOnTime: total.completedOnTime + item.completedOnTime,
    ratings: total.ratings + item.ratings,
    ratingSum: total.ratingSum + item.ratingSum,
  };
}

function metricValues(stats: Metrics) {
  return [
    number.format(stats.open),
    number.format(stats.completed),
    stats.completed
      ? formatResponseTime(Math.round(stats.completionSeconds / Number(stats.completed)))
      : "—",
    stats.completedWithSla
      ? percent.format(Number(stats.completedOnTime) / Number(stats.completedWithSla))
      : "—",
    stats.ratings
      ? `${number.format(Number(stats.ratingSum) / Number(stats.ratings))} из 5 · ${number.format(stats.ratings)} оценок`
      : "—",
  ];
}

function groupByDepartment(assignees: TaskAssigneeSummary[], labels: Map<number, string>, selectedDepartment?: number) {
  const groups = new Map<number, TaskAssigneeSummary[]>();
  for (const assignee of assignees) {
    const { departmentCodes } = assignee;
    const code =
      selectedDepartment ??
      (departmentCodes.length === 1 ? departmentCodes[0] : departmentCodes.length > 1 ? -1 : 0);
    const group = groups.get(code);
    if (group) group.push(assignee);
    else groups.set(code, [assignee]);
  }
  return [...groups]
    .map(([code, employees]) => ({
      code,
      name:
        code === -1
          ? "Несколько отделов"
          : (labels.get(code) ?? (code > 0 ? `Подразделение ${code}` : "Отдел не указан")),
      employees: employees.sort((a, b) => a.fullName.localeCompare(b.fullName, "ru")),
      total: employees.reduce(addMetrics, zero),
    }))
    .sort(
      (a, b) => Number(a.code <= 0) - Number(b.code <= 0) || a.name.localeCompare(b.name, "ru"),
    );
}

export function TaskDepartmentAnalytics({
  assignees,
  unavailable,
  selectedDepartment,
}: {
  assignees: TaskAssigneeSummary[];
  unavailable: boolean;
  selectedDepartment?: number;
}) {
  const [labels, setLabels] = useState<Map<number, string>>(() => new Map());
  useEffect(() => {
    let active = true;
    void fetchEmployeeOrganization().then((items) => {
      if (active) setLabels(new Map(items.map((item) => [Number(item.id), item.name])));
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const departments = groupByDepartment(assignees, labels, selectedDepartment);
  return (
    <section className={`${dictionaryCard} space-y-3`} aria-labelledby="task-department-analytics">
      <h2 id="task-department-analytics" className="text-lg font-semibold">
        Работа отделов
      </h2>
      <p className="text-sm text-muted-foreground">
        По текущим исполнителям и их отделам в MDM. Средние считаются по всем подходящим заявкам
        отдела.
      </p>
      {unavailable ? (
        <p role="status" className="text-sm text-muted-foreground">
          Справочник сотрудников временно недоступен.
        </p>
      ) : departments.length === 0 ? (
        <p className="text-sm text-muted-foreground">В выбранной выборке нет назначенных заявок.</p>
      ) : (
        departments.map(({ code, name, employees, total }) => (
          <details key={code} className="@container rounded-xl border">
            <summary className="portal-action-row min-h-11 rounded-xl px-4 py-3">
              <strong>{name}</strong>
              <dl className="portal-kpis mt-2 text-sm">
                {metricValues(total).map((value, index) => (
                  <div key={columns[index]}>
                    <dt className="text-muted-foreground">{columns[index]}</dt>
                    <dd className="font-medium tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            </summary>
            <p className="px-4 pb-2 text-sm text-muted-foreground @min-[48rem]:hidden">
              Прокрутите таблицу по горизонтали →
            </p>
            <div
              className="overflow-x-auto border-t"
              tabIndex={0}
              role="region"
              aria-label={`Сотрудники отдела «${name}»`}
            >
              <table
                className="w-full min-w-[48rem] table-fixed text-sm"
                aria-label={`Сотрудники отдела «${name}»`}
              >
                <thead>
                  <tr className="border-b bg-muted text-left text-muted-foreground">
                    <th scope="col" className="p-3">
                      Сотрудник
                    </th>
                    {columns.map((column) => (
                      <th key={column} scope="col" className="px-2 py-2 text-end">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {employees.map((employee, index) => (
                    <tr key={index}>
                      <th scope="row" className="p-3 text-left font-medium">
                        {employee.fullName || "Имя недоступно"}
                      </th>
                      {metricValues(employee).map((value, metric) => (
                        <td key={columns[metric]} className="px-2 py-2 text-end tabular-nums">
                          {value}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        ))
      )}
    </section>
  );
}
