import { useState, type FormEvent } from "react";
import {
  Building2,
  CalendarDays,
  ChevronDown,
  FileText,
  Pencil,
  Printer,
  RefreshCw,
  Search,
} from "lucide-react";
import type {
  CalendarSlot,
  RegistrationView,
} from "@fesmu/contract/fesmu/campus/dormitory/service/dormitory.service_pb";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import type { Dormitory } from "@fesmu/contract/mdm/entity/dormitory.entity_pb";
import type { Student } from "@fesmu/contract/mdm/entity/student.entity_pb";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardHeader } from "@/shared/ui/card";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { CommonModal } from "@/shared/components/modal";
import { CommonPopover } from "@/features/campus/shared/components/menu";
import { CalendarPicker } from "@/features/campus/shared/components/calendar";
import {
  CommonWrapper,
  CommonWrapperTitle,
} from "@/features/campus/shared/components/common-wrapper";
import { printDutyFloor } from "./dormitory.print";
import { activeResidentStudent, availableDutyDate, dateKey, formatDutyDate, historicalDuty, nextDutyDateRange, roomFloor } from "./dormitory.utils";

interface DormitoryViewProps {
  registrations: RegistrationView[];
  registrationsLoading: boolean;
  registrationsError: boolean;
  managedRegistrations: RegistrationView[];
  managedRegistrationsLoading: boolean;
  managedRegistrationsError: boolean;
  calendar: CalendarSlot[];
  calendarLoading: boolean;
  calendarError: boolean;
  student: Student | undefined;
  residence: Dormitory | undefined;
  studentLoading: boolean;
  studentError: boolean;
  saving: boolean;
  actionError: string;
  notice: string;
  canManage: boolean;
  canViewRegistrations: boolean;
  canEdit: boolean;
  canGenerateDocs: boolean;
  canRegisterDuty: boolean;
  editModalOpen: boolean;
  editingRegistration: RegistrationView | null;
  openEdit: (registration: RegistrationView) => void;
  closeEdit: () => void;
  onEditModalOpenChange: (open: boolean) => void;
  reload: () => Promise<void>;
  createDuty: (dutyDate: string) => Promise<boolean>;
  createManagedDuty: (input: { userId: bigint; dutyDate: string }) => Promise<boolean>;
  userCandidates: UserFull[];
  userSearchLoading: boolean;
  userSearchError: boolean;
  userSearchMessage: string;
  searchUsers: (query: string) => Promise<void>;
  updateDuty: (input: { id: bigint; dutyDate: string }) => Promise<boolean>;
}

const inputClass =
  "mt-1.5 min-h-10 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15";
const labelClass = "block text-sm font-medium text-foreground";
const scheduleMonths = [
  "Январь",
  "Февраль",
  "Март",
  "Апрель",
  "Май",
  "Июнь",
  "Июль",
  "Август",
  "Сентябрь",
  "Октябрь",
  "Ноябрь",
  "Декабрь",
];

export function DormitoryView({
  registrations,
  registrationsLoading,
  registrationsError,
  managedRegistrations,
  managedRegistrationsLoading,
  managedRegistrationsError,
  calendar,
  calendarLoading,
  calendarError,
  student,
  residence,
  studentLoading,
  studentError,
  saving,
  actionError,
  notice,
  canManage,
  canViewRegistrations,
  canEdit,
  canGenerateDocs,
  canRegisterDuty,
  editModalOpen,
  editingRegistration,
  openEdit,
  closeEdit,
  onEditModalOpenChange,
  reload,
  createDuty,
  createManagedDuty,
  userCandidates,
  userSearchLoading,
  userSearchError,
  userSearchMessage,
  searchUsers,
  updateDuty,
}: DormitoryViewProps) {
  const dateRange = nextDutyDateRange();
  const [scheduleMonth, setScheduleMonth] = useState(() => dateRange.min.slice(0, 7));
  const [preferredDate, setDutyDate] = useState(dateRange.min);
  const [userQuery, setUserQuery] = useState("");
  const [searchedUserQuery, setSearchedUserQuery] = useState("");
  const [selectedUser, setSelectedUser] = useState<UserFull | null>(null);
  const [preferredManagedDate, setManagedDate] = useState(dateRange.min);
  const [editDate, setEditDate] = useState("");
  const room = Number(residence?.room);
  const floor = roomFloor(room);
  const occupiedDutyDates = calendar
    .filter((slot) => slot.floor === floor && slot.building === residence?.building)
    .map((slot) => dateKey(slot.dutyDate));
  const dutyDate = availableDutyDate(preferredDate, dateRange, occupiedDutyDates);
  const managedFloor = roomFloor(Number(selectedUser?.dormitory?.room));
  const managedOccupiedDates = calendar
    .filter(
      (slot) => slot.floor === managedFloor && slot.building === selectedUser?.dormitory?.building,
    )
    .map((slot) => dateKey(slot.dutyDate));
  const managedDate = availableDutyDate(preferredManagedDate, dateRange, managedOccupiedDates);
  const editFloor = roomFloor(Number(editingRegistration?.dormitory?.room));
  const currentEditDate = dateKey(editingRegistration?.registration?.dutyDate);
  const historical = historicalDuty(currentEditDate);
  const editOccupiedDates = historical ? [] : calendar
    .filter(
      (slot) =>
        slot.floor === editFloor && slot.building === editingRegistration?.dormitory?.building,
    )
    .map((slot) => dateKey(slot.dutyDate))
    .filter((key) => key !== currentEditDate);
  const activeStudent = activeResidentStudent(student?.status);
  const hasPersonalDutiesCard =
    registrationsLoading || registrationsError || registrations.length > 0;
  const visibleManagedRegistrations = managedRegistrations.filter((view) => {
    const dutyMonth = dateKey(view.registration?.dutyDate).slice(0, 7);
    return dutyMonth === scheduleMonth;
  });
  const [scheduleYearText, scheduleMonthNumber] = scheduleMonth.split("-");
  const scheduleYear = Number(scheduleYearText);
  const availableScheduleYears = Array.from(
    new Set([
      ...Array.from({ length: 7 }, (_, index) => new Date().getFullYear() - 3 + index),
      ...managedRegistrations
        .map((view) => Number(dateKey(view.registration?.dutyDate).slice(0, 4)))
        .filter(Number.isInteger),
      scheduleYear,
    ]),
  ).sort((left, right) => right - left);
  const scheduleMonthLabel = new Intl.DateTimeFormat("ru-RU", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${scheduleMonth}-01T00:00:00Z`));

  async function submitDuty(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (dutyDate && await createDuty(dutyDate)) setDutyDate(dateRange.min);
  }

  async function submitManagedDuty(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedUser || !managedDate) return;
    const userId = selectedUser?.user?.id;
    if (userId !== undefined && (await createManagedDuty({ userId, dutyDate: managedDate }))) {
      setScheduleMonth(managedDate.slice(0, 7));
      setSelectedUser(null);
      setUserQuery("");
    }
  }

  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = editingRegistration?.registration?.id;
    if (id !== undefined && (await updateDuty({ id, dutyDate: editDate }))) closeEdit();
  }

  return (
    <CommonWrapper>
      <CommonWrapperTitle
        icon={<Building2 aria-hidden="true" className="size-5" />}
        iconClassName="bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"
        title="Дежурства"
        description="Расписание и запись на дежурство"
        actions={
          <Button
            variant="outline"
            onClick={() => void reload()}
            disabled={calendarLoading || registrationsLoading}
          >
            <RefreshCw aria-hidden="true" className="size-4" />
            Обновить
          </Button>
        }
      />

      {notice && (
        <p
          className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-200"
          role="status"
        >
          {notice}
        </p>
      )}
      {actionError && (
        <p
          className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950 px-4 py-3 text-sm text-red-800 dark:text-red-200"
          role="alert"
        >
          {actionError}
        </p>
      )}

      <Card>
        <CardHeader className="flex w-full flex-col items-start justify-between gap-3 border-b border-border sm:flex-row sm:items-center sm:gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300">
              <CalendarDays aria-hidden="true" className="size-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold capitalize text-foreground">
                График на {scheduleMonthLabel}
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {canViewRegistrations
                  ? "Общежитие, этаж, дата и пользователь"
                  : "Занятые этажи и комнаты"}
              </p>
            </div>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
            {canViewRegistrations && (
              <>
                <label className="sr-only" htmlFor="duty-schedule-year">
                  Год графика
                </label>
                <select
                  id="duty-schedule-year"
                  value={scheduleYearText}
                  onChange={(event) =>
                    setScheduleMonth(`${event.target.value}-${scheduleMonthNumber}`)
                  }
                  className="h-10 min-w-24 rounded-lg border border-border bg-card px-3 text-sm text-foreground outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100 dark:focus:ring-blue-800"
                >
                  {availableScheduleYears.map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </select>
                <label className="sr-only" htmlFor="duty-schedule-month">
                  Месяц графика
                </label>
                <select
                  id="duty-schedule-month"
                  value={scheduleMonthNumber}
                  onChange={(event) =>
                    setScheduleMonth(`${scheduleYearText}-${event.target.value}`)
                  }
                  className="h-10 min-w-36 rounded-lg border border-border bg-card px-3 text-sm text-foreground outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-100 dark:focus:ring-blue-800"
                >
                  {scheduleMonths.map((month, index) => (
                    <option key={month} value={String(index + 1).padStart(2, "0")}>
                      {month}
                    </option>
                  ))}
                </select>
              </>
            )}
            <CountBadge
              value={canViewRegistrations ? visibleManagedRegistrations.length : calendar.length}
              label={pluralizeCount(
                canViewRegistrations ? visibleManagedRegistrations.length : calendar.length,
                "дежурство",
                "дежурства",
                "дежурств",
              )}
            />
          </div>
        </CardHeader>
        <CardContent className="py-4">
          <CommonControlState
            isLoading={calendarLoading || (canViewRegistrations && managedRegistrationsLoading)}
            isError={calendarError || (canViewRegistrations && managedRegistrationsError)}
            isEmpty={
              canViewRegistrations
                ? visibleManagedRegistrations.length === 0
                : calendar.length === 0
            }
            error={<CommonServiceError service="общежития" onRetry={() => void reload()} />}
            empty={<p className="py-5 text-sm text-muted-foreground">В этом месяце пока нет записей.</p>}
            styleWrapper="min-h-0"
          >
            {canViewRegistrations ? (
              <DutyScheduleTable
                registrations={visibleManagedRegistrations}
                canEdit={canEdit}
                canGenerateDocs={canGenerateDocs}
                openEdit={(value) => {
                  setEditDate(dateKey(value.registration?.dutyDate));
                  openEdit(value);
                }}
              />
            ) : (
              <div className="divide-y divide-border">
                {calendar.map((slot) => (
                  <div
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0"
                    key={`${slot.building}-${dateKey(slot.dutyDate)}-${slot.floor}`}
                  >
                    <span className="text-sm font-medium text-foreground">
                      {formatDutyDate(slot.dutyDate)}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      Общежитие {slot.building} · этаж {slot.floor} · комната {slot.room}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CommonControlState>
        </CardContent>
      </Card>

      {(canRegisterDuty || hasPersonalDutiesCard) && (
        <div className="grid items-stretch gap-5 lg:grid-cols-2">
          {hasPersonalDutiesCard && (
            <Card className={`h-full ${canRegisterDuty ? "" : "lg:col-span-2"}`}>
              <CardHeader className="flex w-full flex-row items-center justify-between gap-4 border-b border-border">
                <h2 className="text-base font-semibold text-foreground">Мои дежурства</h2>
                <CountBadge
                  value={registrations.length}
                  label={pluralizeCount(registrations.length, "запись", "записи", "записей")}
                />
              </CardHeader>
              <CardContent className="py-4">
                <CommonControlState
                  isLoading={registrationsLoading}
                  isError={registrationsError}
                  isEmpty={false}
                  error={<CommonServiceError service="общежития" onRetry={() => void reload()} />}
                  styleWrapper="min-h-0"
                >
                  <ul className="divide-y divide-border">
                    {registrations.map((view) => (
                      <RegistrationRow
                        key={view.registration?.id.toString()}
                        view={view}
                        canEdit={canEdit}
                        canGenerateDocs={canGenerateDocs}
                        openEdit={(value) => {
                          setEditDate(dateKey(value.registration?.dutyDate));
                          openEdit(value);
                        }}
                      />
                    ))}
                  </ul>
                </CommonControlState>
              </CardContent>
            </Card>
          )}

          {canRegisterDuty && (
            <Card
              className={`h-full ${hasPersonalDutiesCard ? "" : "lg:col-span-2 lg:w-full lg:max-w-2xl"}`}
            >
              <CardHeader className="border-b border-border">
                <div>
                  <h2 className="text-base font-semibold text-foreground">
                    Записаться на дежурство
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">Запись доступна на следующий месяц</p>
                </div>
              </CardHeader>
              <CardContent className="py-4">
                <CommonControlState
                  isLoading={studentLoading}
                  isError={studentError}
                  isEmpty={!activeStudent || !residence}
                  error={<CommonServiceError service="MDM" onRetry={() => void reload()} />}
                  empty={
                    <p className="text-sm text-muted-foreground" role="status">
                      {!activeStudent
                        ? "Для записи нужен действующий профиль студента."
                        : "Комната не указана. Обратитесь к коменданту для заселения."}
                    </p>
                  }
                  styleWrapper="min-h-0"
                >
                  <form className="space-y-4" onSubmit={submitDuty}>
                    <div className={labelClass}>
                      <p className="m-0 mb-1.5">Дата дежурства</p>
                      <CalendarPicker
                        value={dutyDate}
                        min={dateRange.min}
                        max={dateRange.max}
                        disabledDates={occupiedDutyDates}
                        onChange={setDutyDate}
                        label="Дата дежурства"
                      />
                    </div>
                    {residence && (
                      <p className="m-0 text-sm text-muted-foreground">
                        Корпус {residence.building}, комната {residence.room}
                      </p>
                    )}
                    {!dutyDate && !calendarLoading && (
                      <p className="m-0 text-sm text-amber-700 dark:text-amber-300" role="status">
                        На доступные даты следующего месяца уже есть дежурные на вашем этаже.
                      </p>
                    )}
                    <Button
                      className="w-full bg-blue-600 text-white hover:bg-blue-700 disabled:bg-secondary disabled:text-muted-foreground"
                      size="lg"
                      type="submit"
                      disabled={!student || !residence || !dutyDate || calendarLoading || calendarError || saving}
                    >
                      {saving ? "Записываю…" : "Записаться"}
                    </Button>
                  </form>
                </CommonControlState>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {canManage && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-3 border-b border-border">
            <h2 className="text-base font-semibold text-foreground">Управление дежурствами</h2>
            <span
              className="shrink-0 rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground"
              title="USER_PERMISSION_DORMITORY_MANAGE"
            >
              Доступ: управление
            </span>
          </CardHeader>
          <CardContent className="space-y-4 py-4">
            <section className="space-y-4">
              <div>
                <h3 className="m-0 text-sm font-semibold text-foreground">
                  1. Выберите пользователя
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">Поиск по ФИО, группе или номеру зачётки</p>
              </div>
              <form
                className="flex flex-col gap-2 sm:flex-row"
                onSubmit={(event) => {
                  event.preventDefault();
                  setSearchedUserQuery(userQuery.trim());
                  void searchUsers(userQuery);
                }}
              >
                <label className={`${labelClass} min-w-0 flex-1`}>
                  <span className="sr-only">ФИО, группа или номер зачётки</span>
                  <div className="relative">
                    <input
                      className={`${inputClass} pr-10`}
                      value={userQuery}
                      onChange={(event) => {
                        setUserQuery(event.target.value);
                        setSelectedUser(null);
                      }}
                      placeholder="ФИО, группа или номер зачётки"
                      minLength={2}
                    />
                    <Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  </div>
                </label>
                <Button
                  className="sm:mt-1.5"
                  type="submit"
                  disabled={userQuery.trim().length < 2 || userSearchLoading}
                >
                  <Search aria-hidden="true" className="size-4" />
                  {userSearchLoading ? "Ищу…" : "Найти"}
                </Button>
              </form>
              {userSearchError && searchedUserQuery === userQuery.trim() && (
                <p className="m-0 rounded-lg bg-red-50 dark:bg-red-950 px-3 py-2 text-sm text-red-700 dark:text-red-300" role="alert">
                  {userSearchMessage || "Не удалось выполнить поиск пользователей."}
                </p>
              )}
              {!userSearchLoading &&
                !userSearchError &&
                searchedUserQuery === userQuery.trim() &&
                userQuery.trim().length >= 2 &&
                userCandidates.length === 0 && (
                  <p className="m-0 text-sm text-muted-foreground">
                    Пользователи не найдены. Проверьте запрос и попробуйте снова.
                  </p>
                )}
              {userCandidates.length > 0 && searchedUserQuery === userQuery.trim() && (
                <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2">
                  {userCandidates.map((candidate) => {
                    const user = candidate.user;
                    const name = user
                      ? [user.lastName, user.firstName, user.patronymic].filter(Boolean).join(" ")
                      : "Пользователь MDM";
                    const dormitory = candidate.dormitory;
                    return (
                      <li key={user?.id.toString()}>
                        <button
                          type="button"
                          onClick={() => setSelectedUser(candidate)}
                          className={`w-full rounded-lg border bg-card p-3 text-left transition hover:border-blue-400 ${selectedUser?.user?.id === user?.id ? "border-blue-600 ring-2 ring-blue-600/15" : "border-border"}`}
                        >
                          <span className="block text-sm font-medium text-foreground">{name}</span>
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {[candidate.student?.group, candidate.student?.recordBook].filter(Boolean).join(" · ")}
                          </span>
                          <span className="mt-1 block text-xs text-muted-foreground">
                            {dormitory?.room
                              ? `Корпус ${dormitory.building}, комната ${dormitory.room}`
                              : "Место проживания не указано"}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {selectedUser?.dormitory?.room ? (
              <form
                className="grid gap-4 border-t border-border pt-4 sm:grid-cols-[1fr_auto] sm:items-end"
                onSubmit={submitManagedDuty}
              >
                <div className="min-w-0">
                  <h3 className="m-0 mb-3 text-sm font-semibold text-foreground">
                    2. Назначьте дату
                  </h3>
                  <div className="mb-3">
                    <p className="m-0 text-sm font-medium text-foreground">
                      {selectedUser.user?.lastName} {selectedUser.user?.firstName}{" "}
                      {selectedUser.user?.patronymic}
                    </p>
                    <p className="m-0 mt-1 break-all text-xs text-muted-foreground">
                      {[selectedUser.student?.group, selectedUser.student?.recordBook].filter(Boolean).join(" · ")}
                    </p>
                    <p className="m-0 mt-1 text-xs text-muted-foreground">
                      Корпус {selectedUser.dormitory?.building}, комната{" "}
                      {selectedUser.dormitory?.room}
                    </p>
                  </div>
                  <div className={labelClass}>
                    <p className="m-0 mb-1.5">Дата дежурства</p>
                    <CalendarPicker
                      value={managedDate}
                      min={dateRange.min}
                      max={dateRange.max}
                      disabledDates={managedOccupiedDates}
                      onChange={setManagedDate}
                      label="Дата дежурства"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 sm:justify-end">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setSelectedUser(null);
                      setUserQuery("");
                    }}
                  >
                    Изменить пользователя
                  </Button>
                  {!managedDate && !calendarLoading && <p role="status">На этом этаже нет свободных дат.</p>}
                  <Button type="submit" disabled={saving || !selectedUser.user || !managedDate || calendarLoading || calendarError}>
                    {saving ? "Сохраняю…" : "Назначить дежурство"}
                  </Button>
                </div>
              </form>
            ) : selectedUser ? (
              <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 p-4">
                <p className="m-0 text-sm font-medium text-amber-900 dark:text-amber-200">
                  Для пользователя не указано место проживания
                </p>
                <p className="m-0 mt-1 text-sm text-amber-800 dark:text-amber-200">
                  Укажите общежитие и комнату в разделе «Заселение и смена комнаты», затем выберите студента снова.
                </p>
                <Button
                  className="mt-3"
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setSelectedUser(null);
                    setUserQuery("");
                  }}
                >
                  Выбрать другого пользователя
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}

      <CommonModal
        open={editModalOpen}
        onOpenChange={onEditModalOpenChange}
        title="Редактировать дежурство"
        description={historical
          ? "Указана комната на дату дежурства. При переносе на сегодня или позднее сервер проверит занятость по текущему месту проживания."
          : "Проверьте корпус и комнату перед переносом."}
        className="sm:max-w-lg"
      >
        <form className="space-y-4" onSubmit={submitEdit}>
          {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
          <div className="rounded-lg bg-muted px-3 py-2.5 text-sm text-muted-foreground">
            {editingRegistration?.dormitory
              ? `Корпус ${editingRegistration.dormitory.building}, комната ${editingRegistration.dormitory.room || "не указана"}`
              : "Место проживания не указано"}
          </div>
          <div className={labelClass}>
            <p className="m-0 mb-1.5">Дата дежурства</p>
            <CalendarPicker
              value={editDate}
              disabledDates={editOccupiedDates}
              onChange={setEditDate}
              label="Дата дежурства"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={closeEdit}>
              Отмена
            </Button>
            <Button type="submit" disabled={saving || !editDate}>
              {saving ? "Сохраняю…" : "Сохранить"}
            </Button>
          </div>
        </form>
      </CommonModal>
    </CommonWrapper>
  );
}

function CountBadge({ value, label }: { value: number; label: string }) {
  return (
    <span
      className="inline-flex shrink-0 items-baseline gap-1.5 rounded-full bg-muted px-3 py-1.5 text-muted-foreground"
      aria-label={`${value} ${label}`}
    >
      <strong className="text-sm font-semibold text-foreground">{value}</strong>
      <span className="text-xs">{label}</span>
    </span>
  );
}

function pluralizeCount(value: number, one: string, few: string, many: string): string {
  const lastTwo = value % 100;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  switch (value % 10) {
    case 1:
      return one;
    case 2:
    case 3:
    case 4:
      return few;
    default:
      return many;
  }
}

function DutyScheduleTable({
  registrations,
  canEdit,
  canGenerateDocs,
  openEdit,
}: {
  registrations: RegistrationView[];
  canEdit: boolean;
  canGenerateDocs: boolean;
  openEdit: (view: RegistrationView) => void;
}) {
  const buildings = new Map<string, Map<number, RegistrationView[]>>();
  for (const view of registrations) {
    const building = view.dormitory?.building ? view.dormitory.building.toString() : "—";
    const room = Number(view.dormitory?.room);
    const floor = view.floor || (Number.isInteger(room) && room > 0 ? roomFloor(room) : 0);
    const floors = buildings.get(building) ?? new Map<number, RegistrationView[]>();
    const floorRegistrations = floors.get(floor) ?? [];
    floorRegistrations.push(view);
    floors.set(floor, floorRegistrations);
    buildings.set(building, floors);
  }
  const sortedBuildings = [...buildings.entries()].sort(([a], [b]) =>
    a.localeCompare(b, "ru", { numeric: true }),
  );

  return (
    <div className="space-y-3">
      {sortedBuildings.map(([building, floors]) => {
        const total = [...floors.values()].reduce((count, items) => count + items.length, 0);
        return <details className="group" key={building}>
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 border-b border-border px-1 py-2 text-sm font-semibold text-foreground marker:hidden">
            <span className="flex items-center gap-2">
              <ChevronDown
                aria-hidden="true"
                className="size-4 transition-transform group-open:rotate-180"
              />
              {building === "—" ? "Общежитие не указано" : `Общежитие ${building}`}
            </span>
            <span className="text-xs font-normal text-muted-foreground">
              {total} {pluralizeCount(total, "дежурство", "дежурства", "дежурств")}
            </span>
          </summary>
          <div className="divide-y divide-border">
            {[...floors.entries()]
              .sort(([a], [b]) => a - b)
              .map(([floor, floorRegistrations]) => {
                const title = `Общежитие ${building} · ${floor} этаж`;
                return (
                  <section className="min-w-0 py-1.5 first:pt-0" key={`${building}-${floor}`}>
                    <header className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5">
                      <h4 className="m-0 text-sm font-medium text-foreground">
                        {floor > 0 ? `${floor} этаж` : "Этаж не определён"}
                      </h4>
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-muted-foreground">
                          {floorRegistrations.length}{" "}
                          {pluralizeCount(
                            floorRegistrations.length,
                            "дежурство",
                            "дежурства",
                            "дежурств",
                          )}
                        </span>
                        {canGenerateDocs && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => printDutyFloor(title, floorRegistrations)}
                            title="Печать графика этажа"
                          >
                            <Printer aria-hidden="true" className="size-4" />
                            <span className="sr-only">Печать этажа</span>
                          </Button>
                        )}
                      </div>
                    </header>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[620px] border-collapse text-left text-sm">
                        <thead>
                          <tr className="border-b border-border text-xs text-muted-foreground">
                            <th className="px-2 py-2 font-medium">Дата</th>
                            <th className="px-2 py-2 font-medium">Пользователь</th>
                            <th className="px-2 py-2 font-medium">Комната</th>
                            <th className="w-24 px-2 py-2 text-center font-medium">Действия</th>
                          </tr>
                        </thead>
                        <tbody>
                          {floorRegistrations
                            .sort((a, b) =>
                              dateKey(a.registration?.dutyDate).localeCompare(
                                dateKey(b.registration?.dutyDate),
                              ),
                            )
                            .map((view) => (
                              <tr
                                className="border-b border-border last:border-0"
                                key={view.registration?.id.toString()}
                              >
                                <td className="whitespace-nowrap px-2 py-3 font-medium text-foreground">
                                  {formatDutyDate(view.registration?.dutyDate)}
                                </td>
                                <td className="px-2 py-3">
                                  {view.userDisplayName && (
                                    <p className="m-0 font-medium text-foreground">
                                      {view.userDisplayName}
                                    </p>
                                  )}
                                  {view.userEmail && (
                                    <p
                                      className={`m-0 break-all text-xs text-muted-foreground ${view.userDisplayName ? "mt-0.5" : "font-medium text-foreground"}`}
                                    >
                                      {view.userEmail}
                                    </p>
                                  )}
                                  {!view.userDisplayName && !view.userEmail && (
                                    <span className="text-muted-foreground">
                                      Пользователь #{view.registration?.userId.toString()}
                                    </span>
                                  )}
                                </td>
                                <td className="whitespace-nowrap px-2 py-3 text-muted-foreground">
                                  {view.dormitory?.room || "—"}
                                </td>
                                <td className="px-2 py-3 text-center">
                                  {canEdit && (
                                    <CommonPopover
                                      items={[
                                        {
                                          label: "Редактировать дежурство",
                                          icon: <Pencil aria-hidden="true" className="size-4" />,
                                          onClick: () => openEdit(view),
                                        },
                                      ]}
                                    />
                                  )}
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                );
              })}
          </div>
        </details>;
      })}
    </div>
  );
}

function RegistrationRow({
  view,
  canEdit,
  canGenerateDocs,
  openEdit,
}: {
  view: RegistrationView;
  canEdit: boolean;
  canGenerateDocs: boolean;
  openEdit: (view: RegistrationView) => void;
}) {
  const registration = view.registration;
  const room = Number(view.dormitory?.room);
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div>
        <p className="m-0 text-sm font-medium text-foreground">
          {formatDutyDate(registration?.dutyDate)}
          {view.userDisplayName ? ` · ${view.userDisplayName}` : ""}
        </p>
        {view.userEmail && <p className="m-0 mt-1 text-xs text-muted-foreground">{view.userEmail}</p>}
        <p className="m-0 mt-1 text-xs text-muted-foreground">
          {view.dormitory
            ? `Общежитие ${view.dormitory.building} · этаж ${view.floor || roomFloor(room)} · комната ${view.dormitory.room || "не указана"}`
            : ""}
        </p>
      </div>
      <div className="flex items-center gap-2">
        {canEdit && (
          <Button type="button" size="sm" variant="outline" onClick={() => openEdit(view)}>
            <Pencil aria-hidden="true" className="size-4" />
            <span className="sr-only">Редактировать</span>
          </Button>
        )}
        {canGenerateDocs && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled
            title="Формирование документов будет подключено позже"
          >
            <FileText aria-hidden="true" className="size-4" />
            <span className="sr-only">Сформировать документ</span>
          </Button>
        )}
      </div>
    </li>
  );
}
