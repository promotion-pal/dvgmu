import { ENV } from "@/shared/config/env";
import { generatePath } from "react-router-dom";
import { timestampDate, type Timestamp } from "@bufbuild/protobuf/wkt";
import { createClient } from "@connectrpc/connect";
import { CertificateOrderStatus } from "@fesmu/contract/fesmu/service/v1/certificate.service_pb";
import { PurchaseService } from "@fesmu/contract/fesmu/service/v3/purchase.service_pb";
import { RoomPurpose } from "@fesmu/contract/facilities/service/room.service_pb";
import { TaskSlaState } from "@fesmu/contract/tasks/entity/task_pb";
import { ChangeStatus } from "@fesmu/contract/schedula/enum/schedule.enum_pb";
import { certificateClient, certificateStatus } from "@/features/certificate/certificate.fn";
import { libraryApi } from "@/features/library/library.api";
import { taskClient } from "@/features/tasks/api";
import { connectTransport } from "@/shared/config/api";
import { teachingDepartmentLabel } from "@/shared/config/departments";
import { ROUTE } from "@/shared/config/path";
import { roomClient } from "@/widgets/facilities/facilities.api";
import { isOverdue, isTask } from "@/widgets/purchase-v3/purchase-v3.schema";
import { schedulaClient } from "@/widgets/schedula/schedula.api";
import { dateLabel, today } from "@/widgets/schedula/schedula.utils";
import { hallApi } from "@/widgets/schedule/schedule_hall/schedule_hall.api";
import { latestPublications, remainingHallSlots } from "./favorite-previews";
import type { Update, Loader } from "./highlights";

const purchases = createClient(PurchaseService, connectTransport);
const dateTime = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Asia/Vladivostok", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});
const format = (time: Timestamp) => dateTime.format(timestampDate(time));

function summary(title: string, detail = ""): Update {
  return { title, detail, summaryOnly: true };
}

async function planner(signal: AbortSignal): Promise<Update | undefined> {
  const access = await schedulaClient.scheduleFetch({ personal: true, capabilitiesOnly: true }, { signal });
  const pending = access.pendingRoomDepartments[0];
  const departmentId = pending ?? access.headedDepartments[0];
  if (departmentId) {
    const { rooms } = await schedulaClient.myRoomsFetch({ departmentId }, { signal });
    const mine = rooms.filter(room => room.departmentIds.includes(departmentId));
    const missing = mine.filter(room => !room.capacity).length;
    const shared = mine.filter(room => room.departmentIds.length > 1).length;
    return {
      title: pending ? "Подтвердите аудитории кафедры" : missing ? "Уточните вместимость аудиторий" : "Закреплённые аудитории",
      detail: teachingDepartmentLabel(departmentId),
      counts: { "Закреплено": mine.length, "Общих": shared, "Без вместимости": missing },
      to: ROUTE.SCHEDULA_PLANNER + "?tab=rooms&roomDepartment=" + departmentId,
      urgent: !!pending,
    };
  }
  if (access.canReviewChanges && access.canEdit) {
    const queue = await schedulaClient.changeQueueFetch({ status: ChangeStatus.PENDING, requestingDepartmentId: 0 }, { signal });
    if (queue.changes.length) return {
      title: "Согласуйте переносы занятий",
      detail: "На рассмотрении — " + queue.changes.length + (queue.hasMore ? "+" : ""),
      to: ROUTE.SCHEDULA_PLANNER + "?tab=transfers",
    };
    return summary("Нет переносов на согласовании");
  }
}

async function studentTests(signal: AbortSignal): Promise<Update | undefined> {
  const { listStudentSessions } = await import("@/features/campus/widgets/test/test.api");
  const { sessionWindowState, studentSessionShouldDisplay } = await import("@/features/campus/widgets/test/testing.utils");
  const sessions = (await listStudentSessions(signal)).filter(item => studentSessionShouldDisplay(item))
    .flatMap(item => item.session ?? []);
  const open = sessions.filter(s => sessionWindowState(s) === "open")
    .sort((a, b) => Number(a.closesAt?.seconds ?? Infinity) - Number(b.closesAt?.seconds ?? Infinity))[0];
  if (open) return {
    title: open.testTitle,
    detail: open.closesAt ? "Тест доступен до " + format(open.closesAt) : "Тест доступен для прохождения",
    urgent: true,
  };
  const next = sessions.filter(s => sessionWindowState(s) === "scheduled")
    .sort((a, b) => Number(a.opensAt?.seconds) - Number(b.opensAt?.seconds))[0];
  if (next?.opensAt) return { title: next.testTitle, detail: "Начало — " + format(next.opensAt) };
  return summary("Нет открытых или предстоящих тестов");
}

async function task(assigned: boolean, signal: AbortSignal): Promise<Update> {
  const { tasks } = assigned
    ? await taskClient.listAssignedTasks({ pageSize: 20, workGroup: "open" }, { signal })
    : await taskClient.listMyTasks({ pageSize: 20, completed: false }, { signal });
  const overdue = tasks.find(t => t.sla?.state === TaskSlaState.OVERDUE);
  const active = tasks.filter(t => t.sla?.state === TaskSlaState.IN_TIME && t.sla.dueAt);
  active.sort((a, b) => Number(a.sla?.dueAt?.seconds) - Number(b.sla?.dueAt?.seconds));
  const item = overdue ?? active[0] ?? tasks[0];
  if (!item) return summary(assigned ? "Нет назначенных заявок" : "Нет активных заявок");
  const due = item.sla?.dueAt;
  return {
    title: item.title,
    detail: ["№ " + item.number, item.statusName, overdue ? "Срок истёк" : due && item.sla?.state === TaskSlaState.IN_TIME && "До " + format(due)].filter(Boolean).join(" · "),
    to: generatePath(assigned ? ROUTE.ASSIGNED_TASK : ROUTE.MY_TASK, { uuid: item.uuid }),
    urgent: !!overdue,
  };
}

async function certificate(signal: AbortSignal): Promise<Update> {
  const { orders } = await certificateClient.certificateMyFetch({}, { signal });
  const entries = ENV.LOCAL_TASKS ? orders.filter(o => !o.taskNumber) : orders;
  const ready = entries.find(o => o.status === CertificateOrderStatus.READY && o.deliveryMethod === "paper");
  const order = ready ?? entries.find(o => o.status === CertificateOrderStatus.READY)
    ?? entries.find(o => o.status === CertificateOrderStatus.ORDERED);
  if (!order) return summary("Нет активных заказов", "Заказать справку");
  return {
    title: order.serviceName || (ready ? "Справка готова" : "Заявка на справку"),
    to: ENV.LOCAL_TASKS ? ROUTE.MY_TASKS + "?certificate=" + order.id : ROUTE.MY.CERTIFICATE,
    detail: certificateStatus(order).hint,
    urgent: !!ready,
  };
}

async function studentRequests(signal: AbortSignal): Promise<Update> {
  const [mine, order] = await Promise.allSettled([task(false, signal), certificate(signal)]);
  if (mine.status === "rejected") {
    if (order.status === "fulfilled" && !order.value.summaryOnly) return order.value;
    throw mine.reason;
  }
  if (order.status === "rejected") {
    if (!mine.value.summaryOnly) return mine.value;
    throw order.reason;
  }
  if (order.value.summaryOnly) return mine.value;
  if (mine.value.summaryOnly) return order.value;
  const [main, extra] = order.value.urgent ? [order.value, mine.value] : [mine.value, order.value];
  return { ...main, links: [{ title: extra.title, detail: extra.detail, to: extra.to ?? ROUTE.MY_TASKS }] };
}

const campusClock = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Asia/Vladivostok", hour: "2-digit", minute: "2-digit",
});
const publicationDate = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Asia/Vladivostok", day: "numeric", month: "short", year: "numeric",
});

async function halls(reviewer: boolean, signal: AbortSignal): Promise<Update> {
  const [rooms, calendar, mine] = await Promise.all([
    hallApi.fetchHalls(signal),
    hallApi.fetchBookings(reviewer ? "staff" : "public", signal),
    reviewer ? undefined : hallApi.fetchMine(signal).catch(() => []),
  ]);
  const day = today();
  const clock = campusClock.format();
  const next = (mine ?? calendar.events)
    .filter(b => (b.status === "pending" || (!reviewer && b.status === "approved")) &&
      (b.date > day || (b.date === day && b.timeEnd > clock)))
    .sort((a, b) => (a.date + a.timeStart).localeCompare(b.date + b.timeStart))[0];
  const options = rooms.map(room => ({ ...room, availability: calendar.availability[room.id] }));
  const slots = remainingHallSlots(options, day, clock);
  const links = slots.slice(0, 3).map(slot => ({
    title: slot.title,
    detail: (slot.start === clock ? "Сейчас до " : slot.start + "–") + slot.end,
    to: ROUTE.STUDY.SCHEDULE_HALL + "?hall=" + slot.id,
  }));
  const known = options.some(room => !room.calendarHidden && !room.unavailable && room.availability?.hours);
  const title = slots.length ? "Свободные залы сегодня"
    : known ? "На сегодня свободных интервалов нет" : "Нет данных о свободных залах";
  const detail = slots.length ? "" : "Открыть расписание залов";
  if (!next) return links.length ? { title, detail, links } : summary(title, detail);
  const status = reviewer ? "На согласовании" : next.status === "pending" ? "Ожидает решения" : "Подтверждено";
  return {
    title: next.title, detail: [dateLabel(next.date), next.timeStart + "–" + next.timeEnd, status].join(" · "),
    links, linkHeading: title, urgent: true,
  };
}

export function updateLoaders(signal: AbortSignal, { reviewHalls, student, canExecute }: {
  reviewHalls: boolean; student?: boolean; canExecute?: boolean;
}): Map<string, Loader> {
  let progress: ReturnType<typeof libraryApi.progress> | undefined;
  async function reading(kind: "item" | "manual"): Promise<Update> {
    progress ??= libraryApi.progress(undefined, undefined, signal).catch(() => []);
    const manuals = kind === "manual";
    const [positions, entries] = await Promise.all([
      progress, manuals ? libraryApi.manuals("", "", signal) : libraryApi.items("", "", signal),
    ]);
    const path = manuals ? ROUTE.LIBRARY.MANUAL : ROUTE.LIBRARY.ITEM;
    const latest = latestPublications(entries);
    const current = positions.find(p => p.kind === kind && p.percent < 100 && latest.some(entry => entry.id === p.refId));
    const links = latest.filter(entry => entry.id !== current?.refId).slice(0, 2).map(entry => ({
      title: entry.title, detail: entry.date ? publicationDate.format(entry.date) : "",
      to: generatePath(path, { id: entry.id }),
    }));
    const heading = manuals ? "Последние публикации" : "Новые книги";
    if (current) return {
      title: current.title, detail: "Продолжить чтение · " + current.percent + "% прочитано",
      to: generatePath(path, { id: current.refId }), links, linkHeading: heading,
    };
    if (!links.length) return summary(manuals ? "Опубликованных методичек пока нет" : "В каталоге пока нет изданий");
    return { title: heading, detail: "", links };
  }
  const loaders = new Map<string, Loader>([
    [ROUTE.TASK_REVIEW, async () => {
      const { reviews } = await taskClient.listTaskResultReviews({ pageSize: 1 }, { signal });
      const first = reviews[0];
      if (first) return {
        title: first.title, detail: first.dueAt ? "Проверить до " + format(first.dueAt) : "Проверьте результат заявки",
        to: ROUTE.TASK_REVIEW + "?uuid=" + encodeURIComponent(first.uuid),
      };
      return summary("Нет результатов на проверке");
    }],
    [ROUTE.EXAM_TEST, () => studentTests(signal)],
    [ROUTE.SCHEDULA_PLANNER, () => planner(signal)],
    [ROUTE.MY_TASKS, () => student ? studentRequests(signal) : task(false, signal)],
    [ROUTE.ADMIN.CERTIFICATES, async () => {
      const { orders } = await certificateClient.certificateFetch({ status: CertificateOrderStatus.ORDERED }, { signal });
      if (orders.length) return { title: "Подготовьте справки", detail: "Новых заказов — " + orders.length };
      return summary("Новых заказов на справки нет");
    }],
    [ROUTE.STUDY.SCHEDULE_HALL, () => halls(reviewHalls, signal)],
    [ROUTE.PURCHASE.V3, async () => {
      const { requests, lots } = await purchases.purchaseOverviewFetch({ visit: false }, { signal });
      const mine = [...requests, ...lots].filter(isTask);
      const late = mine.filter(isOverdue).length;
      if (mine.length) return {
        title: "Требуют решения — " + mine.length, detail: late ? "Просрочено — " + late : "Ваши заявки и закупки",
        urgent: late > 0,
      };
      return summary("Нет закупок, требующих решения", "Заявок — " + requests.length + " · Лотов — " + lots.length);
    }],
    [ROUTE.FACILITIES, async () => {
      let afterId = "";
      let total = 0;
      do {
        const page = await roomClient.roomFetch({
          purposes: [RoomPurpose.TEACHING], archived: false, siteArchived: false, limit: 100, afterId,
        }, { signal });
        total += page.rooms.length;
        const room = page.rooms.find(r => r.room && !r.room.capacity)?.room;
        if (room) return {
          title: "Укажите вместимость аудитории",
          detail: [room.roomNumber && "Ауд. " + room.roomNumber, room.name].filter(Boolean).join(" · "),
          to: ROUTE.FACILITIES + "?room=" + encodeURIComponent(room.id),
        };
        afterId = page.nextAfterId;
      } while (afterId && !signal.aborted);
      signal.throwIfAborted();
      return summary("Учебных аудиторий — " + total, total ? "Вместимость указана у всех" : "");
    }],
    [ROUTE.LIBRARY.MANUALS, () => reading("manual")],
    [ROUTE.LIBRARY.CATALOG, () => reading("item")],
  ]);
  if (student && !ENV.LOCAL_TASKS) loaders.set(ROUTE.MY.CERTIFICATE, () => certificate(signal));
  if (canExecute) loaders.set(ROUTE.TASK_WORK, () => task(true, signal));
  const rooms = loaders.get(ROUTE.FACILITIES);
  if (rooms) loaders.set(ROUTE.USER.INFRASTRUCTURE, rooms);
  return loaders;
}
