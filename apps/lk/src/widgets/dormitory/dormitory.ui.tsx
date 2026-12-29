import { useEffect, useState, type FormEvent } from "react";
import { Building2, CalendarDays, ChevronDown, FileText, Pencil, Printer, RefreshCw, Search } from "lucide-react";
import type { CalendarSlot, RegistrationView } from "@fesmu/contract/dormitory/service/dormitory.service_pb";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import type { Dormitory } from "@fesmu/contract/mdm/entity/dormitory.entity_pb";
import type { Student } from "@fesmu/contract/mdm/entity/student.entity_pb";
import { UserStudentStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardHeader } from "@/shared/ui/card";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { CommonModal } from "@/shared/components/modal";
import { CommonPopover } from "@/shared/components/menu";
import { CalendarPicker } from "@/shared/components/calendar";
import { CommonWrapperPage } from "@/shared/components/wrapper";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select";
import { dateKey, formatDutyDate, nextDutyDateRange, roomFloor } from "./dormitory.utils";
import "./dormitory.ui.css";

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
  canEmployeeRegisterDuty: boolean;
  isEmployee: boolean;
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

const inputClass = "mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15";
const labelClass = "block text-sm font-medium text-slate-700";
const scheduleMonths = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];

export function DormitoryView({
  registrations, registrationsLoading, registrationsError,
  managedRegistrations, managedRegistrationsLoading, managedRegistrationsError,
  calendar, calendarLoading, calendarError, student, residence, studentLoading, studentError,
  saving, actionError, notice, canManage, canViewRegistrations, canEdit, canGenerateDocs, canRegisterDuty, canEmployeeRegisterDuty, isEmployee,
  editModalOpen, editingRegistration, openEdit, closeEdit, onEditModalOpenChange,
  reload, createDuty, createManagedDuty,
  userCandidates, userSearchLoading, userSearchError, userSearchMessage, searchUsers, updateDuty,
}: DormitoryViewProps) {
  const dateRange = nextDutyDateRange();
  const [scheduleMonth, setScheduleMonth] = useState(() => dateRange.min.slice(0, 7));
  const [dutyDate, setDutyDate] = useState(dateRange.min);
  const [userQuery, setUserQuery] = useState("");
  const [searchedUserQuery, setSearchedUserQuery] = useState("");
  const [selectedUser, setSelectedUser] = useState<UserFull | null>(null);
  const [managedDate, setManagedDate] = useState(dateRange.min);
  const [editDate, setEditDate] = useState("");
  const room = Number(residence?.room);
  const floor = roomFloor(room);
  const selectedDutyDate = dutyDate
    ? new Intl.DateTimeFormat("ru-RU", { dateStyle: "full" }).format(new Date(`${dutyDate}T00:00:00`))
    : "Дата не выбрана";
  const occupiedDutyDates = calendar.filter((slot) => slot.floor === floor && slot.building === residence?.building).map((slot) => dateKey(slot.dutyDate));
  const floorIsTaken = occupiedDutyDates.includes(dutyDate);
  const occupiedDutyDatesKey = occupiedDutyDates.join("|");
  const managedFloor = roomFloor(Number(selectedUser?.dormitory?.room));
  const managedBuilding = selectedUser?.dormitory?.building;
  const managedOccupiedDates = managedBuilding === undefined ? [] : canViewRegistrations
    ? managedRegistrations
      .filter((view) => view.dormitory?.building === managedBuilding && roomFloor(Number(view.dormitory?.room)) === managedFloor)
      .map((view) => dateKey(view.registration?.dutyDate))
    : calendar
      .filter((slot) => slot.floor === managedFloor && slot.building === managedBuilding)
      .map((slot) => dateKey(slot.dutyDate));
  const editFloor = roomFloor(Number(editingRegistration?.dormitory?.room));
  const currentEditDate = dateKey(editingRegistration?.registration?.dutyDate);
  const editOccupiedDates = calendar.filter((slot) => slot.floor === editFloor && slot.building === editingRegistration?.dormitory?.building).map((slot) => dateKey(slot.dutyDate)).filter((key) => key !== currentEditDate);
  const isEligibleStudent = canRegisterDuty && student?.status === UserStudentStatus.STUDYING;
  const isEligibleEmployee = canEmployeeRegisterDuty && isEmployee;
  const canBookDuty = (isEligibleStudent || isEligibleEmployee) && Boolean(residence);
  const employeeNeedsResidence = isEligibleEmployee && !residence;
  const hasPersonalDutiesCard = registrationsLoading || registrationsError || registrations.length > 0;
  const visibleManagedRegistrations = managedRegistrations.filter((view) => {
    const dutyMonth = dateKey(view.registration?.dutyDate).slice(0, 7);
    return dutyMonth === scheduleMonth;
  });
  const [scheduleYearText, scheduleMonthNumber] = scheduleMonth.split("-");
  const scheduleYear = Number(scheduleYearText);
  const availableScheduleYears = Array.from(new Set([
    ...Array.from({ length: 7 }, (_, index) => new Date().getFullYear() - 3 + index),
    ...managedRegistrations.map((view) => Number(dateKey(view.registration?.dutyDate).slice(0, 4))).filter(Number.isInteger),
    scheduleYear,
  ])).sort((left, right) => right - left);
  const scheduleMonthLabel = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${scheduleMonth}-01T00:00:00Z`));

  useEffect(() => {
    if (!floorIsTaken) return;
    const occupiedDates = new Set(occupiedDutyDatesKey.split("|"));
    let candidate = new Date(`${dutyDate}T00:00:00Z`);
    const lastDate = new Date(`${dateRange.max}T00:00:00Z`);
    while (candidate <= lastDate && occupiedDates.has(candidate.toISOString().slice(0, 10))) {
      candidate.setUTCDate(candidate.getUTCDate() + 1);
    }
    const nextDate = candidate.toISOString().slice(0, 10);
    if (candidate <= lastDate && nextDate !== dutyDate) setDutyDate(nextDate);
  }, [dateRange.max, dutyDate, floorIsTaken, occupiedDutyDatesKey]);

  async function submitDuty(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await createDuty(dutyDate)) setDutyDate(dateRange.min);
  }

  async function submitManagedDuty(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedUser) return;
    const userId = selectedUser?.user?.id;
    if (userId !== undefined && await createManagedDuty({ userId, dutyDate: managedDate })) {
      setScheduleMonth(managedDate.slice(0, 7));
      setSelectedUser(null);
      setUserQuery("");
    }
  }

  async function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = editingRegistration?.registration?.id;
    if (id !== undefined && await updateDuty({ id, dutyDate: editDate })) closeEdit();
  }

  return (
    <CommonWrapperPage className="dormitory-page-shell" contentClassName="dormitory-page-content"
      title="Дежурства" eyebrow="Общежитие" description={isEmployee ? "Личные записи и запись на дежурство" : "График, личные записи и управление дежурствами"}
      titleVariant="banner" icon={<Building2 aria-hidden="true" />}
      actions={<Button className="dormitory-refresh-button" variant="outline" onClick={() => void reload()} disabled={calendarLoading || registrationsLoading}><RefreshCw aria-hidden="true" className="size-4" />Обновить</Button>}>

        <nav className="dormitory-quick-links" aria-label="Быстрые переходы">
          {!isEmployee && <a href="#dormitory-schedule"><CalendarDays aria-hidden="true" />График</a>}
          {hasPersonalDutiesCard && <a href="#dormitory-personal"><Building2 aria-hidden="true" />Мои дежурства</a>}
          {canBookDuty && <a href="#dormitory-book"><CalendarDays aria-hidden="true" />Записаться</a>}
          {canManage && <a href="#dormitory-manage"><Building2 aria-hidden="true" />Управление</a>}
        </nav>

        {notice && <p className="dormitory-notice" role="status">{notice}</p>}
        {actionError && <p className="dormitory-alert" role="alert">{actionError}</p>}

        {!isEmployee && <Card id="dormitory-schedule" tabIndex={-1} className="dormitory-card dormitory-schedule-card py-0">
          <CardHeader className="flex w-full flex-col items-start justify-between gap-3 border-b border-slate-100 px-4 pt-4 pb-4 sm:flex-row sm:items-center sm:gap-4 sm:px-5 sm:pt-5">
            <div className="flex min-w-0 items-center gap-3"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-700"><CalendarDays aria-hidden="true" className="size-4" /></span><div className="min-w-0"><h2 className="text-xl font-semibold capitalize text-slate-900">График на {scheduleMonthLabel}</h2><p className="mt-0.5 text-xs text-slate-500">{canViewRegistrations ? "Общежитие, этаж, дата и пользователь" : "Занятые этажи и комнаты"}</p></div></div>
            <div className="dormitory-schedule-controls flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
              {canViewRegistrations && <>
                <Select value={scheduleYearText} onValueChange={(year) => setScheduleMonth(`${year}-${scheduleMonthNumber}`)}>
                  <SelectTrigger aria-label="Год графика" className="dormitory-schedule-select min-w-24"><SelectValue /></SelectTrigger>
                  <SelectContent className="dormitory-select-content">{availableScheduleYears.map((year) => <SelectItem key={year} value={String(year)}>{year}</SelectItem>)}</SelectContent>
                </Select>
                <Select value={scheduleMonthNumber} onValueChange={(month) => setScheduleMonth(`${scheduleYearText}-${month}`)}>
                  <SelectTrigger aria-label="Месяц графика" className="dormitory-schedule-select min-w-36"><SelectValue /></SelectTrigger>
                  <SelectContent className="dormitory-select-content">{scheduleMonths.map((month, index) => <SelectItem key={month} value={String(index + 1).padStart(2, "0")}>{month}</SelectItem>)}</SelectContent>
                </Select>
              </>}
              <CountBadge value={canViewRegistrations ? visibleManagedRegistrations.length : calendar.length} label={pluralizeCount(canViewRegistrations ? visibleManagedRegistrations.length : calendar.length, "дежурство", "дежурства", "дежурств")} />
            </div>
          </CardHeader>
          <CardContent className="px-4 pt-3 pb-4 sm:px-5 sm:pt-3 sm:pb-5">
            <CommonControlState isLoading={calendarLoading || (canViewRegistrations && managedRegistrationsLoading)} isError={calendarError || (canViewRegistrations && managedRegistrationsError)} isEmpty={canViewRegistrations ? visibleManagedRegistrations.length === 0 : calendar.length === 0} error={<CommonServiceError service="общежития" onRetry={() => void reload()} />} empty={<div className="dormitory-schedule-empty"><span className="dormitory-schedule-empty-icon"><CalendarDays aria-hidden="true" /></span><div><p>На {scheduleMonthLabel} пока нет назначений</p><span>Запись на следующий месяц доступна в блоке «Записаться на дежурство».</span></div></div>} styleWrapper="min-h-0">
              {canViewRegistrations ? <DutyScheduleTable registrations={visibleManagedRegistrations} canEdit={canEdit} canGenerateDocs={canGenerateDocs} openEdit={(value) => { setEditDate(dateKey(value.registration?.dutyDate)); openEdit(value); }} /> :
                <div className="grid gap-2 sm:grid-cols-2">{calendar.map((slot) => <div className="flex min-w-0 items-center gap-3 rounded-lg border border-slate-200 bg-white p-3" key={`${slot.building}-${dateKey(slot.dutyDate)}-${slot.floor}`}><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-blue-50 text-blue-700"><CalendarDays aria-hidden="true" className="size-4" /></span><div className="min-w-0"><p className="m-0 text-sm font-semibold text-slate-900">{formatDutyDate(slot.dutyDate)}</p><p className="m-0 mt-1 text-xs text-slate-500">Общежитие {slot.building} · этаж {slot.floor} · комната {slot.room}</p></div></div>)}</div>}
            </CommonControlState>
          </CardContent>
        </Card>}

        {(canBookDuty || hasPersonalDutiesCard) && <div className="grid items-stretch gap-5 lg:grid-cols-2">
          {hasPersonalDutiesCard && <Card id="dormitory-personal" tabIndex={-1} className={`dormitory-card dormitory-panel-card h-full py-0 ${canBookDuty ? "" : "lg:col-span-2"}`}>
            <CardHeader className="dormitory-panel-heading flex w-full flex-row items-center justify-between gap-4 border-b border-slate-100 px-4 pt-4 pb-4 sm:px-5 sm:pt-5"><h2 className="text-xl font-semibold text-slate-900">Мои дежурства</h2><CountBadge value={registrations.length} label={pluralizeCount(registrations.length, "запись", "записи", "записей")} /></CardHeader>
            <CardContent className="px-4 pb-4 sm:px-5 sm:pb-5">
              <CommonControlState isLoading={registrationsLoading} isError={registrationsError} isEmpty={false} error={<CommonServiceError service="общежития" onRetry={() => void reload()} />} styleWrapper="min-h-0">
                <ul className="divide-y divide-slate-100">{registrations.map((view) => <RegistrationRow key={view.registration?.id.toString()} view={view} canEdit={canEdit} canGenerateDocs={canGenerateDocs} openEdit={(value) => { setEditDate(dateKey(value.registration?.dutyDate)); openEdit(value); }} />)}</ul>
              </CommonControlState>
            </CardContent>
          </Card>}

          {canBookDuty && <Card id="dormitory-book" tabIndex={-1} className="dormitory-card dormitory-panel-card h-full py-0 lg:col-span-2">
            <CardHeader className="dormitory-panel-heading border-b border-slate-100 px-4 pt-4 pb-4 sm:px-5 sm:pt-5"><div><h2 className="text-xl font-semibold text-slate-900">Записаться на дежурство</h2><p className="mt-1 text-xs text-slate-500">Запись доступна на следующий месяц</p></div></CardHeader>
            <CardContent className="px-4 pt-4 pb-4 sm:px-5 sm:pt-5 sm:pb-5">
              <CommonControlState isLoading={studentLoading || calendarLoading} isError={studentError || calendarError} isEmpty={!(isEligibleStudent || isEligibleEmployee) || !residence} error={<CommonServiceError service="общежития и MDM" onRetry={() => void reload()} />} empty={null} styleWrapper="min-h-0">
                <form className="flex flex-col gap-4 lg:flex-row lg:items-stretch lg:justify-between" onSubmit={submitDuty}>
                  <section className="min-w-0 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:p-5 lg:w-[35%] lg:max-w-[26rem]">
                    <div className="mb-3 flex items-center justify-between gap-3 px-1">
                      <div>
                        <h3 className="m-0 text-sm font-semibold text-slate-800">Выберите день</h3>
                        <p className="m-0 mt-1 text-xs text-slate-500">Свободные даты следующего месяца</p>
                      </div>
                      <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-slate-500" />
                    </div>
                    <CalendarPicker wide value={dutyDate} min={dateRange.min} max={dateRange.max} disabledDates={occupiedDutyDates} onChange={setDutyDate} label="Дата дежурства" />
                  </section>
                  <aside className="flex min-w-0 flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 lg:w-[34%] lg:max-w-[26rem]">
                    <div>
                      <p className="m-0 text-xs font-semibold uppercase tracking-wide text-slate-500">Выбранная дата</p>
                      <p className="m-0 mt-2 text-lg font-semibold capitalize leading-snug text-slate-900" aria-live="polite">{selectedDutyDate}</p>
                    </div>
                    {residence && <div className="rounded-xl bg-slate-50 p-3">
                      <p className="m-0 flex items-center gap-2 text-sm font-semibold text-slate-800"><Building2 aria-hidden="true" className="size-4 text-slate-500" />Общежитие {residence.building}</p>
                      <p className="m-0 mt-2 text-sm text-slate-600">Комната {residence.room}{floor ? ` · этаж ${floor}` : ""}</p>
                    </div>}
                    <p className="m-0 text-xs leading-5 text-slate-500">Янтарным отмечены дни, уже занятые на вашем этаже. На этаж назначается один дежурный в день.</p>
                    {floorIsTaken && <p className="m-0 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800" role="status">На доступные дни следующего месяца уже есть дежурные на вашем этаже.</p>}
                    <Button className="mt-auto w-full rounded-xl bg-[#14227e] text-white hover:bg-[#24368f] disabled:bg-slate-300 disabled:text-slate-500" size="lg" type="submit" disabled={!student || !residence || !dutyDate || floorIsTaken || saving}>{saving ? "Записываю…" : "Записаться"}</Button>
                  </aside>
                </form>
              </CommonControlState>
            </CardContent>
          </Card>}
        </div>}

        {employeeNeedsResidence && <Card className="dormitory-card dormitory-panel-card py-0">
          <CardHeader className="border-b border-slate-100 px-4 py-4 sm:px-5"><h2 className="m-0 text-xl font-semibold text-slate-900">Запись на дежурство</h2></CardHeader>
          <CardContent className="p-4 sm:p-5"><p className="m-0 text-sm text-slate-600">Доступ выдан, но в MDM не указано место проживания. Попросите администратора общежития добавить корпус и комнату в ваш профиль.</p></CardContent>
        </Card>}

        {canManage && <Card id="dormitory-manage" tabIndex={-1} className="dormitory-card dormitory-panel-card py-0">
          <CardHeader className="dormitory-panel-heading dormitory-manage-heading flex flex-row items-center justify-between gap-3 border-b border-slate-100 px-4 pt-4 pb-4 sm:px-5 sm:pt-5">
            <div><span className="dormitory-manage-eyebrow">ПАНЕЛЬ АДМИНИСТРАТОРА</span><h2 className="text-xl font-semibold text-slate-900">Управление дежурствами</h2></div>
            <span className="dormitory-manage-access shrink-0 rounded-full px-3 py-1 text-xs font-medium" title="USER_PERMISSION_DORMITORY_MANAGE"><span aria-hidden="true" />Доступ: управление</span>
          </CardHeader>
          <CardContent className="space-y-5 px-4 pt-3 pb-4 sm:px-5 sm:pt-3 sm:pb-5">
            <section className="dormitory-manage-step space-y-4">
              <div>
                <h3 className="m-0 text-lg font-semibold text-slate-900">1. Выберите пользователя</h3>
                <p className="mt-1 text-xs text-slate-500">Поиск по ФИО или электронной почте</p>
              </div>
              <form className="dormitory-user-search flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); setSearchedUserQuery(userQuery.trim()); void searchUsers(userQuery); }}>
                <label className={`${labelClass} min-w-0 flex-1`}><span className="sr-only">ФИО или электронная почта</span><div className="relative"><input className={`${inputClass} pr-10`} value={userQuery} onChange={(event) => { setUserQuery(event.target.value); setSelectedUser(null); }} placeholder="Введите фамилию, имя или почту" minLength={2} /><Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" /></div></label>
                <Button className="sm:mt-1.5" type="submit" disabled={userQuery.trim().length < 2 || userSearchLoading}><Search aria-hidden="true" className="size-4" />{userSearchLoading ? "Ищу…" : "Найти"}</Button>
              </form>
              {userSearchError && searchedUserQuery === userQuery.trim() && <p className="m-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{userSearchMessage || "Не удалось выполнить поиск пользователей."}</p>}
              {!userSearchLoading && !userSearchError && searchedUserQuery === userQuery.trim() && userQuery.trim().length >= 2 && userCandidates.length === 0 && <p className="m-0 text-sm text-slate-500">Пользователи не найдены. Проверьте запрос и попробуйте снова.</p>}
              {userCandidates.length > 0 && searchedUserQuery === userQuery.trim() && <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2">{userCandidates.map((candidate) => {
                const user = candidate.user;
                const name = user ? [user.lastName, user.firstName, user.patronymic].filter(Boolean).join(" ") : "Пользователь MDM";
                const dormitory = candidate.dormitory;
                return <li key={user?.id.toString()}><button type="button" onClick={() => setSelectedUser(candidate)} className={`dormitory-user-option w-full rounded-lg border bg-white p-3 text-left transition hover:border-blue-400 ${selectedUser?.user?.id === user?.id ? "is-selected border-blue-600 ring-2 ring-blue-600/15" : "border-slate-200"}`}><span className="block text-sm font-medium text-slate-800">{name}</span><span className="mt-1 block text-xs text-slate-500">{user?.email || `UUID ${user?.uuid ?? "—"}`}</span><span className="mt-1 block text-xs text-slate-500">{dormitory?.room ? `Корпус ${dormitory.building}, комната ${dormitory.room}` : "Место проживания не заполнено в MDM"}</span></button></li>;
              })}</ul>}
            </section>

            {selectedUser?.dormitory?.room ? (
              <form className="dormitory-assignment-form border-t border-slate-100 pt-4" onSubmit={submitManagedDuty}>
                <h3 className="m-0 mb-4 text-lg font-semibold text-slate-900">2. Назначьте дату</h3>
                <div className="dormitory-assignment-layout grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)] lg:items-start">
                  <section className="dormitory-selected-student min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 p-4" aria-label="Информация о студенте">
                    <span className="dormitory-selected-student-label">СТУДЕНТ</span>
                    <p className="m-0 mt-1 text-base font-semibold text-slate-900">{selectedUser.user?.lastName} {selectedUser.user?.firstName} {selectedUser.user?.patronymic}</p>
                    <p className="m-0 mt-2 break-all text-sm text-slate-600">{selectedUser.user?.email}</p>
                    <p className="m-0 mt-1 break-all text-xs text-slate-500">UUID {selectedUser.user?.uuid}</p>
                    <p className="m-0 mt-3 border-t border-slate-200 pt-3 text-sm text-slate-600">Корпус {selectedUser.dormitory?.building}, комната {selectedUser.dormitory?.room}</p>
                  </section>
                  <div className="dormitory-assignment-calendar min-w-0">
                    <div className={labelClass}><p className="m-0 mb-1.5">Дата дежурства</p><CalendarPicker value={managedDate} min={dateRange.min} max={dateRange.max} disabledDates={managedOccupiedDates} onChange={setManagedDate} label="Дата дежурства" /></div>
                    <div className="mt-3 flex flex-wrap gap-2 sm:justify-end">
                      <Button type="button" variant="outline" onClick={() => { setSelectedUser(null); setUserQuery(""); }}>Изменить пользователя</Button>
                      <Button type="submit" disabled={saving || !selectedUser.user}>{saving ? "Сохраняю…" : "Назначить дежурство"}</Button>
                    </div>
                  </div>
                </div>
              </form>
            ) : selectedUser ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                <p className="m-0 text-sm font-medium text-amber-900">Для пользователя не указано место проживания</p>
                <p className="m-0 mt-1 text-sm text-amber-800">Заполните общежитие и комнату в профиле MDM, затем выберите пользователя снова.</p>
                <Button className="mt-3" type="button" variant="outline" onClick={() => { setSelectedUser(null); setUserQuery(""); }}>Выбрать другого пользователя</Button>
              </div>
            ) : (
              null
            )}

          </CardContent>
        </Card>}

      <CommonModal open={editModalOpen} onOpenChange={onEditModalOpenChange} title="Редактировать дежурство" description="Комната и корпус берутся из профиля MDM." className="sm:max-w-lg">
        <form className="space-y-4" onSubmit={submitEdit}>
          <div className="rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-600">{editingRegistration?.dormitory ? `Корпус ${editingRegistration.dormitory.building}, комната ${editingRegistration.dormitory.room}` : "Место проживания пользователя не заполнено в MDM"}</div>
          <div className={labelClass}><p className="m-0 mb-1.5">Дата дежурства</p><CalendarPicker value={editDate} disabledDates={editOccupiedDates} onChange={setEditDate} label="Дата дежурства" /></div>
          <div className="flex justify-end gap-2"><Button variant="outline" type="button" onClick={closeEdit}>Отмена</Button><Button type="submit" disabled={saving || !editDate}>{saving ? "Сохраняю…" : "Сохранить"}</Button></div>
        </form>
      </CommonModal>
    </CommonWrapperPage>
  );
}

function CountBadge({ value, label }: { value: number; label: string }) {
  return <span className="dormitory-count-badge inline-flex shrink-0 items-baseline gap-1.5 rounded-full bg-blue-50 px-3 py-1.5 text-blue-800" aria-label={`${value} ${label}`}>
    <strong className="text-sm font-semibold text-blue-900">{value}</strong>
    <span className="text-xs">{label}</span>
  </span>;
}

function pluralizeCount(value: number, one: string, few: string, many: string): string {
  const lastTwo = value % 100;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  switch (value % 10) {
    case 1: return one;
    case 2:
    case 3:
    case 4: return few;
    default: return many;
  }
}

function DutyScheduleTable({ registrations, canEdit, canGenerateDocs, openEdit }: {
  registrations: RegistrationView[];
  canEdit: boolean;
  canGenerateDocs: boolean;
  openEdit: (view: RegistrationView) => void;
}) {
  const buildings = new Map<string, Map<number, RegistrationView[]>>();
  for (const view of registrations) {
    const building = view.dormitory?.building ? view.dormitory.building.toString() : "—";
    const room = Number(view.dormitory?.room);
    const floor = Number.isInteger(room) && room > 0 ? roomFloor(room) : 0;
    const floors = buildings.get(building) ?? new Map<number, RegistrationView[]>();
    const floorRegistrations = floors.get(floor) ?? [];
    floorRegistrations.push(view);
    floors.set(floor, floorRegistrations);
    buildings.set(building, floors);
  }
  const sortedBuildings = [...buildings.entries()].sort(([a], [b]) => a.localeCompare(b, "ru", { numeric: true }));

  return <div className="space-y-3">
    {sortedBuildings.map(([building, floors]) => <details className="group overflow-hidden rounded-xl border border-slate-200 bg-white" key={building}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 bg-slate-50 px-3 py-3 text-sm font-semibold text-slate-900 outline-none transition hover:bg-blue-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 marker:hidden sm:px-4">
        <span className="flex items-center gap-2"><ChevronDown aria-hidden="true" className="size-4 transition-transform group-open:rotate-180" />{building === "—" ? "Общежитие не указано" : `Общежитие ${building}`}</span>
        <span className="text-xs font-normal text-slate-500">{[...floors.values()].reduce((count, items) => count + items.length, 0)} дежурств</span>
      </summary>
      <div className="divide-y divide-slate-100 px-3 pb-2 sm:px-4">
        {[...floors.entries()].sort(([a], [b]) => a - b).map(([floor, floorRegistrations]) => {
          const title = `Общежитие ${building} · ${floor} этаж`;
          return <section className="min-w-0 py-1.5 first:pt-0" key={`${building}-${floor}`}>
            <header className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5">
              <h4 className="m-0 text-sm font-medium text-slate-800">{floor > 0 ? `${floor} этаж` : "Этаж не определён"}</h4>
              <div className="flex items-center gap-3">
                <span className="text-xs text-slate-500">{floorRegistrations.length} {pluralizeCount(floorRegistrations.length, "дежурство", "дежурства", "дежурств")}</span>
                {canGenerateDocs && <Button type="button" size="sm" variant="outline" onClick={() => printDutyFloor(title, floorRegistrations)} title="Печать графика этажа"><Printer aria-hidden="true" className="size-4" /><span className="sr-only">Печать этажа</span></Button>}
              </div>
            </header>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] border-collapse text-left text-sm">
                <thead><tr className="border-b border-slate-100 bg-slate-50/80 text-xs text-slate-500"><th className="px-2 py-2 font-medium">Дата</th><th className="px-2 py-2 font-medium">Пользователь</th><th className="px-2 py-2 font-medium">Комната</th><th className="w-24 px-2 py-2 text-center font-medium">Действия</th></tr></thead>
                <tbody>{floorRegistrations.sort((a, b) => dateKey(a.registration?.dutyDate).localeCompare(dateKey(b.registration?.dutyDate))).map((view) => <tr className="border-b border-slate-50 transition-colors last:border-0 hover:bg-blue-50/40" key={view.registration?.id.toString()}>
                  <td className="whitespace-nowrap px-2 py-3 font-medium text-slate-800">{formatDutyDate(view.registration?.dutyDate)}</td>
                  <td className="px-2 py-3">{view.userDisplayName && <p className="m-0 font-medium text-slate-800">{view.userDisplayName}</p>}{view.userEmail && <p className={`m-0 break-all text-xs text-slate-500 ${view.userDisplayName ? "mt-0.5" : "font-medium text-slate-700"}`}>{view.userEmail}</p>}{!view.userDisplayName && !view.userEmail && <span className="text-slate-500">Пользователь #{view.registration?.userId.toString()}</span>}</td>
                  <td className="whitespace-nowrap px-2 py-3 text-slate-600">{view.dormitory?.room || "—"}</td>
                  <td className="px-2 py-3 text-center">{canEdit && <CommonPopover items={[{ label: "Редактировать дежурство", icon: <Pencil aria-hidden="true" className="size-4" />, onClick: () => openEdit(view) }]} />}</td>
                </tr>)}</tbody>
              </table>
            </div>
          </section>;
        })}
      </div>
    </details>)}
  </div>;
}

function printDutyFloor(title: string, registrations: RegistrationView[]) {
  const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
  const rows = [...registrations].sort((a, b) => dateKey(a.registration?.dutyDate).localeCompare(dateKey(b.registration?.dutyDate))).map((view) => `<tr><td>${escapeHtml(formatDutyDate(view.registration?.dutyDate))}</td><td>${escapeHtml(view.userDisplayName || "")}</td><td>${escapeHtml(view.userEmail || "")}</td><td>${escapeHtml(view.dormitory?.room || "")}</td></tr>`).join("");
  const printWindow = window.open("", "_blank", "noopener,noreferrer,width=900,height=700");
  if (!printWindow) return;
  printWindow.document.write(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font:14px Arial,sans-serif;color:#172033;padding:24px}h1{font-size:20px;margin:0 0 20px}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:10px 8px;border-bottom:1px solid #dbe2ea}th{color:#64748b;font-weight:600}@media print{body{padding:0}}</style></head><body><h1>${escapeHtml(title)}</h1><table><thead><tr><th>Дата</th><th>Пользователь</th><th>Электронная почта</th><th>Комната</th></tr></thead><tbody>${rows}</tbody></table><script>window.onload=()=>window.print()</script></body></html>`);
  printWindow.document.close();
}

function RegistrationRow({ view, canEdit, canGenerateDocs, openEdit }: { view: RegistrationView; canEdit: boolean; canGenerateDocs: boolean; openEdit: (view: RegistrationView) => void }) {
  const registration = view.registration;
  const room = Number(view.dormitory?.room);
  return <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
    <div className="min-w-0"><p className="m-0 text-sm font-semibold text-slate-900">{formatDutyDate(registration?.dutyDate)}{view.userDisplayName ? ` · ${view.userDisplayName}` : ""}</p>{view.userEmail && <p className="m-0 mt-1 text-xs text-slate-500">{view.userEmail}</p>}<p className="m-0 mt-1 text-xs text-slate-500">{view.dormitory ? `Общежитие ${view.dormitory.building} · этаж ${roomFloor(room)} · комната ${view.dormitory.room}` : ""}</p></div>
    <div className="flex items-center gap-2">{canEdit && <Button type="button" size="sm" variant="outline" onClick={() => openEdit(view)}><Pencil aria-hidden="true" className="size-4" /><span className="sr-only">Редактировать</span></Button>}{canGenerateDocs && <Button type="button" size="sm" variant="outline" disabled title="Формирование документов будет подключено позже"><FileText aria-hidden="true" className="size-4" /><span className="sr-only">Сформировать документ</span></Button>}</div>
  </li>;
}
