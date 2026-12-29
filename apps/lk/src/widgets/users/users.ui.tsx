import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { Building2, CheckIcon, ChevronDownIcon, KeyRound, Pencil, Plus, RefreshCw, Search, ShieldCheck, UsersRound, X } from "lucide-react";
import type { PermissionGroup, User, UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import type { EmployeeDepartment, EmployeePosition } from "@fesmu/contract/mdm/entity/employee.entity_pb";
import { UserDormitoryBuilding, UserEmployeeStatus, UserPermission, UserRole, UserStatus, UserStudentEducationForm, UserStudentStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { CommonModal } from "@/shared/components/modal";
import { CommonControlState, CommonServiceError } from "@/shared/components/state";
import { CommonPopover } from "@/shared/components/menu";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { Pagination } from "@/shared/components/pagination/pagination";
import { Card, CardContent, CardHeader } from "@/shared/ui/card";
import { Switch } from "@/shared/ui/switch";
import { cn } from "@/shared/lib/utils";
import { PromFieldInput } from "@/shared/ui/form/text/prom.form.text";
import { PromFieldSearchSelect, PromFieldSelect } from "@/shared/ui/form/select/prom.form.select";
import { PromFieldSwitch } from "@/shared/ui/form/switch/prom.form.switch";
import { promAllowedPatternEmail, promAllowedPatternNaturalNumbers, promAllowedPatternPhoneInput } from "@/shared/ui/form/text/prom.form.pattern";
import { promMaskFIO } from "@/shared/ui/form/text/prom.form.mask";
import { dormitoryBuildings, permissionModules, permissionOptions, suggestedFesmuEmail, userInputClass, userRoleLabel, userRoles, type CreateUserInput } from "./users.utils";
import { DormitoryAccessRequestsAdmin } from "./dormitory-access-requests";
import "./users.ui.css";

const summarizePositions = (positions: EmployeePosition[]) => positions.reduce((totals, position) => ({
  count: totals.count + 1,
  planned: totals.planned + position.plannedWorkload,
  filled: totals.filled + position.filledWorkload,
  vacant: totals.vacant + position.vacantWorkload,
}), { count: 0, planned: 0, filled: 0, vacant: 0 });

const formatWorkload = (value: number) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(Math.round((value + Number.EPSILON) * 100) / 100);
const pluralizeRu = (count: number, one: string, few: string, many: string) => {
  const lastTwo = count % 100;
  const last = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
};
const formatVacancy = (value: number) => value < -0.005
  ? `Сверх штата ${formatWorkload(Math.abs(value))}`
  : `Свободно ${formatWorkload(Math.max(0, value))}`;

interface UsersViewProps {
  isAdmin: boolean;
  users: User[];
  loading: boolean;
  loadError: boolean;
  saving: boolean;
  saveError: string;
  notice: string;
  modalOpen: boolean;
  onReload: () => void;
  onCreate: (input: CreateUserInput) => Promise<boolean>;
  permissionGroups: PermissionGroup[];
  taskPermissionGroupIds?: Set<string>;
  taskPermissionGroupsError: boolean;
  employeeDepartments: EmployeeDepartment[];
  onReloadEmployeeOrganization: () => void;
  onSaveEmployeeDepartment: (name:string) => Promise<void>;
  onSaveEmployeeSector: (departmentId:bigint,name:string) => Promise<void>;
  onSaveEmployeePosition: (sectorId:bigint,name:string) => Promise<void>;
  onSetUserGroups: (id: bigint, groupIds: bigint[], clearDirectPermissions: boolean) => Promise<void>;
  onSavePermissionGroup: (input: { id?: bigint; name: string; description: string; permissions: UserPermission[] }) => Promise<void>;
  onDeletePermissionGroup: (id: bigint) => Promise<void>;
  onReloadPermissionGroups: () => void;
  onSetPassword: (id: bigint, password: string) => Promise<void>;
  onUpdateProfile: (user: User, input: CreateUserInput) => Promise<boolean>;
  profileDetails?: UserFull;
  detailsLoading: boolean;
  detailsError: boolean;
  onOpenDetails: (user: User) => void;
  onRetryDetails: () => void;
  onOpenCreate: () => void;
  onCloseModal: () => void;
  onModalOpenChange: (open: boolean) => void;
}

function SearchableOrganizationSelect({
  value,
  options,
  placeholder,
  onChange,
}: {
  value: string;
  options: { value: string; label: string }[];
  placeholder: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLocaleLowerCase("ru-RU");
  const filteredOptions = useMemo(() => normalizedQuery
    ? options.filter((option) => option.label.toLocaleLowerCase("ru-RU").includes(normalizedQuery))
    : options, [normalizedQuery, options]);
  const selected = options.find((option) => option.value === value);

  return (
    <Popover open={open} onOpenChange={(nextOpen) => { setOpen(nextOpen); if (!nextOpen) setQuery(""); }}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" title={selected?.label} className={cn(userInputClass, "flex justify-between gap-3 text-left font-normal")}>
          <span className={cn("truncate", !selected && "text-slate-400")}>{selected?.label ?? placeholder}</span>
          <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={10} className="w-[var(--radix-popover-trigger-width)] min-w-72 p-2">
        <Input autoFocus placeholder="Поиск по названию" value={query} onChange={(event) => setQuery(event.target.value)} />
        <div className="mt-2 max-h-72 overflow-y-auto">
          {filteredOptions.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">Ничего не найдено</p>}
          {filteredOptions.map((option) => (
            <button key={option.value} type="button" onClick={() => { onChange(option.value); setOpen(false); setQuery(""); }} className="flex w-full items-start gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent hover:text-accent-foreground">
              <CheckIcon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", option.value === value ? "opacity-100" : "opacity-0")} />
              <span>{option.label}</span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function UsersView({
  isAdmin,
  users,
  loading,
  loadError,
  saving,
  saveError,
  notice,
  modalOpen,
  onReload,
  onCreate,
  permissionGroups,
  employeeDepartments,
  onReloadEmployeeOrganization,
  onSaveEmployeeDepartment,
  onSaveEmployeeSector,
  onSaveEmployeePosition,
  onSetUserGroups,
  taskPermissionGroupIds,
  taskPermissionGroupsError,
  onSavePermissionGroup,
  onDeletePermissionGroup,
  onReloadPermissionGroups,
  onSetPassword,
  onUpdateProfile,
  profileDetails,
  detailsLoading,
  detailsError,
  onOpenDetails,
  onRetryDetails,
  onOpenCreate,
  onCloseModal,
  onModalOpenChange,
}: UsersViewProps) {
  const [permissionUser, setPermissionUser] = useState<User | null>(null);
  const [groupManagerOpen, setGroupManagerOpen] = useState(false);
  const [employeeStructureOpen, setEmployeeStructureOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"users" | "organization" | "access">("users");
  const [departmentName,setDepartmentName]=useState("");
  const [sectorName,setSectorName]=useState("");
  const [positionName,setPositionName]=useState("");
  const [selectedDepartment,setSelectedDepartment]=useState("");
  const [selectedSector,setSelectedSector]=useState("");
  const sectorOptions=employeeDepartments.flatMap((department)=>department.sectors.map((sector)=>({id:sector.id,departmentId:department.id,label:`${department.name} · ${sector.name}`})));
  const [detailsUser, setDetailsUser] = useState<User | null>(null);
  const [passwordUser, setPasswordUser] = useState<User | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<UserRole | "all">("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const profileStats = [
    { label: "Всего", role: "all" as const, count: users.length, color: "bg-blue-50 text-blue-700" },
    { label: "Студенты", role: UserRole.STUDENT, count: users.filter((candidate) => candidate.roles.includes(UserRole.STUDENT)).length, color: "bg-violet-50 text-violet-700" },
    { label: "Сотрудники", role: UserRole.EMPLOYEE, count: users.filter((candidate) => candidate.roles.includes(UserRole.EMPLOYEE)).length, color: "bg-emerald-50 text-emerald-700" },
    { label: "Администраторы", role: UserRole.ADMIN, count: users.filter((candidate) => candidate.roles.includes(UserRole.ADMIN)).length, color: "bg-amber-50 text-amber-700" },
  ];
  const normalizedQuery = searchQuery.trim().toLocaleLowerCase("ru-RU");
  const filteredUsers = users.filter((candidate) => {
    const name = [candidate.lastName, candidate.firstName, candidate.patronymic].filter(Boolean).join(" ");
    const matchesQuery = !normalizedQuery || [name, candidate.email, candidate.uuid].some((value) => value.toLocaleLowerCase("ru-RU").includes(normalizedQuery));
    const matchesRole = roleFilter === "all" || candidate.roles.includes(roleFilter);
    return matchesQuery && matchesRole;
  });
  const pageCount = Math.max(1, Math.ceil(filteredUsers.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visibleUsers = filteredUsers.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const roleTone = (role: UserRole) => role === UserRole.ADMIN ? "admin" : role === UserRole.EMPLOYEE ? "employee" : role === UserRole.STUDENT ? "student" : "other";
  const roleChip = (role: UserRole) => <span className="users-role-chip" data-role={roleTone(role)} key={role}>{userRoleLabel(role)}</span>;
  const renderUserActions = (candidate: User) => <CommonPopover items={[
    ...(candidate.roles.includes(UserRole.STUDENT) ? [{
      label: "Задать пароль",
      icon: <KeyRound aria-hidden="true" className="size-4" />,
      onClick: () => { setPasswordUser(candidate); setNewPassword(""); setPasswordError(""); },
    }] : []), {
    label: "Настроить доступы",
    icon: <KeyRound aria-hidden="true" className="size-4" />,
    onClick: () => { onReloadPermissionGroups(); setPermissionUser(candidate); },
  }, {
    label: "Подробнее",
    icon: <UsersRound aria-hidden="true" className="size-4" />,
    onClick: () => { setDetailsUser(candidate); onOpenDetails(candidate); },
  }]} />;
  if (!isAdmin) {
    return (
      <main className="users-page-shell min-h-screen px-3 py-5 sm:px-6 sm:py-10">
        <Card className="users-access-card mx-auto w-full max-w-3xl p-6">
          <h1 className="text-2xl font-semibold text-slate-900">Пользователи</h1>
          <p className="mt-2 text-sm text-slate-600">Для управления профилями нужна роль ADMIN.</p>
        </Card>
      </main>
    );
  }

  return (
    <main className="users-page-shell min-h-screen w-full min-w-0 max-w-full overflow-x-clip px-3 py-5 text-slate-800 sm:px-6 sm:py-10">
      <div className="users-page-content mx-auto w-full min-w-0 max-w-7xl space-y-5">
        <header className="users-page-heading">
          <div className="users-heading-copy">
            <span className="users-heading-icon"><UsersRound aria-hidden="true" /></span>
            <div><h1>Пользователи</h1></div>
          </div>
          <div className="users-heading-actions">
            <CommonPopover
              triggerLabel="Дополнительные действия"
              triggerVariant="default"
              triggerClassName="users-create-button users-actions-menu-trigger"
              items={[
                { label: "Создать пользователя", icon: <Plus aria-hidden="true" className="size-4" />, onClick: onOpenCreate },
                { label: "Группы доступов", icon: <KeyRound aria-hidden="true" className="size-4" />, onClick: () => { onReloadPermissionGroups(); setGroupManagerOpen(true); } },
                { label: "Структура сотрудников", icon: <UsersRound aria-hidden="true" className="size-4" />, onClick: () => { onReloadEmployeeOrganization(); setEmployeeStructureOpen(true); } },
                { label: "Обновить список пользователей", icon: <RefreshCw aria-hidden="true" className={`size-4 ${loading ? "animate-spin" : ""}`} />, disabled: loading, onClick: onReload },
              ]}
            />
          </div>
        </header>

        <div className="users-tabs" role="tablist" aria-label="Разделы управления пользователями">
          <button type="button" role="tab" aria-selected={activeTab === "users"} onClick={() => setActiveTab("users")}>Пользователи</button>
          <button type="button" role="tab" aria-selected={activeTab === "organization"} onClick={() => { setActiveTab("organization"); onReloadEmployeeOrganization(); }}>Структура подразделений</button>
          <button type="button" role="tab" aria-selected={activeTab === "access"} onClick={() => setActiveTab("access")}>Заявки на доступ</button>
        </div>

        {activeTab === "access" && <DormitoryAccessRequestsAdmin />}

        {activeTab === "organization" && <Card className="w-full min-w-0 overflow-hidden">
          <CardHeader className="flex flex-row items-center justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-6">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-700"><Building2 aria-hidden="true" className="size-5" /></span>
              <div><h2 className="m-0 text-xl font-semibold text-slate-900">Структура подразделений</h2><p className="m-0 mt-1 text-sm text-slate-500">Отделы, секторы и должности сотрудников</p></div>
            </div>
            <Button type="button" variant="outline" onClick={() => { onReloadEmployeeOrganization(); setEmployeeStructureOpen(true); }}><Plus aria-hidden="true" className="mr-2 size-4" />Настроить</Button>
          </CardHeader>
          <CardContent className="p-4 sm:p-6">
            {employeeDepartments.length === 0 ? <p className="m-0 text-sm text-slate-500">Структура пока не заполнена.</p> : <div className="employee-structure-list">
              {employeeDepartments.map((department) => {
                const departmentPositions = department.sectors.flatMap((sector) => sector.positions);
                const departmentTotals = summarizePositions(departmentPositions);
                return <details key={String(department.id)} className="employee-department group">
                  <summary className="employee-department-summary">
                    <span className="employee-structure-icon"><Building2 aria-hidden="true" className="size-4" /></span>
                    <span className="employee-structure-name">{department.name}</span>
                    <span className="employee-structure-count">{department.sectors.length} {pluralizeRu(department.sectors.length, "сектор", "сектора", "секторов")}</span>
                    <span className="employee-structure-count">{departmentTotals.count} {pluralizeRu(departmentTotals.count, "должность", "должности", "должностей")}</span>
                    <span className="employee-structure-total"><strong>{formatWorkload(departmentTotals.planned)}</strong> ставок</span>
                    <span className={departmentTotals.vacant < -0.005 ? "employee-structure-overstaffed" : "employee-structure-vacancy"}>{formatVacancy(departmentTotals.vacant)}</span>
                    <span aria-hidden="true" className="employee-structure-chevron">⌄</span>
                  </summary>
                  <div className="employee-sector-list">
                    {department.sectors.length === 0 ? <p className="employee-structure-empty">Секторов пока нет</p> : department.sectors.map((sector) => {
                      const sectorTotals = summarizePositions(sector.positions);
                      return <section key={String(sector.id)} className="employee-sector">
                        <div className="employee-sector-heading">
                          <h3>{sector.name}</h3>
                          <div className="employee-sector-summary"><span>{sectorTotals.count} {pluralizeRu(sectorTotals.count, "должность", "должности", "должностей")}</span><span>{formatWorkload(sectorTotals.planned)} ставок</span><span className={sectorTotals.vacant < -0.005 ? "employee-structure-overstaffed" : "employee-structure-vacancy"}>{formatVacancy(sectorTotals.vacant)}</span></div>
                        </div>
                        {sector.positions.length === 0 ? <p className="employee-structure-empty">Должностей пока нет</p> : <ul className="employee-position-list">
                          {sector.positions.map((position) => <li key={String(position.id)} className="employee-position-row">
                            <span className="employee-position-name">{position.name}</span>
                            <span className="employee-position-metric">Ставок <strong>{formatWorkload(position.plannedWorkload)}</strong></span>
                            <span className="employee-position-metric">Занято <strong>{formatWorkload(position.filledWorkload)}</strong></span>
                            <span className={`employee-position-metric ${position.vacantWorkload < -0.005 ? "employee-position-overstaffed" : "employee-position-vacancy"}`}>{formatVacancy(position.vacantWorkload)}</span>
                          </li>)}
                        </ul>}
                      </section>;
                    })}
                  </div>
                </details>;
              })}
            </div>}
          </CardContent>
        </Card>}

        <CommonModal open={employeeStructureOpen} onOpenChange={setEmployeeStructureOpen} title="Настройка структуры подразделений" description="Добавьте отделы, секторы и должности, которые будут доступны в профилях сотрудников." className="max-h-[calc(100dvh-1rem)] max-w-4xl overflow-y-auto p-4 sm:p-6">
          <div className="grid gap-3 md:grid-cols-3">
            <form className="space-y-2" onSubmit={async(e)=>{e.preventDefault();if(!departmentName.trim())return;await onSaveEmployeeDepartment(departmentName.trim());setDepartmentName("");}}>
              <p className="text-sm font-semibold">Добавить отдел</p><input className={userInputClass} value={departmentName} onChange={(e)=>setDepartmentName(e.target.value)} placeholder="Название отдела" maxLength={160}/><Button type="submit">Сохранить отдел</Button>
            </form>
            <form className="space-y-2" onSubmit={async(e)=>{e.preventDefault();if(!selectedDepartment||!sectorName.trim())return;await onSaveEmployeeSector(BigInt(selectedDepartment),sectorName.trim());setSectorName("");onReloadEmployeeOrganization();}}>
              <p className="text-sm font-semibold">Добавить сектор</p><SearchableOrganizationSelect value={selectedDepartment} onChange={setSelectedDepartment} placeholder="Выберите отдел" options={employeeDepartments.map((department)=>({value:String(department.id),label:department.name}))}/><input className={userInputClass} value={sectorName} onChange={(e)=>setSectorName(e.target.value)} placeholder="Название сектора" maxLength={160}/><Button type="submit">Сохранить сектор</Button>
            </form>
            <form className="space-y-2" onSubmit={async(e)=>{e.preventDefault();if(!selectedSector||!positionName.trim())return;await onSaveEmployeePosition(BigInt(selectedSector),positionName.trim());setPositionName("");onReloadEmployeeOrganization();}}>
              <p className="text-sm font-semibold">Добавить должность</p><SearchableOrganizationSelect value={selectedSector} onChange={setSelectedSector} placeholder="Выберите сектор" options={sectorOptions.map((sector)=>({value:String(sector.id),label:sector.label}))}/><input className={userInputClass} value={positionName} onChange={(e)=>setPositionName(e.target.value)} placeholder="Название должности" maxLength={160}/><Button type="submit">Сохранить должность</Button>
            </form>
          </div>
        </CommonModal>

        {activeTab === "users" && notice && <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">{notice}</p>}
        {activeTab === "users" && saveError && <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{saveError}</p>}

        {activeTab === "users" && <Card className="users-directory-card w-full min-w-0 overflow-hidden">
          <CardHeader className="users-directory-header min-w-0 border-b border-slate-100 px-3 py-3 sm:px-6 sm:py-4">
            <div className="flex w-full min-w-0 flex-col items-stretch gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <h2 className="users-directory-title m-0 text-xl font-semibold text-slate-900">Список профилей</h2>
              <div className="users-role-filters grid w-full min-w-0 grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:gap-1.5" aria-label="Фильтр по роли">
                {profileStats.map((stat) => (
                  <button key={stat.label} type="button" aria-pressed={roleFilter === stat.role} onClick={() => { setRoleFilter(stat.role); setPage(1); }} className={`inline-flex w-full min-w-0 items-center justify-between gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium transition sm:w-auto sm:justify-center ${roleFilter === stat.role ? `${stat.color} ring-1 ring-current/20` : "bg-slate-50 text-slate-500 hover:bg-slate-100"}`}>
                    {stat.label}<strong className="text-sm font-semibold">{stat.count}</strong>
                  </button>
                ))}
              </div>
            </div>
          </CardHeader>
          <CardContent className="users-directory-content w-full min-w-0 space-y-3 overflow-hidden px-3 py-3 sm:px-6 sm:py-4">
            <label className="users-search flex h-11 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 focus-within:border-blue-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-blue-100">
              <Search aria-hidden="true" className="size-4 shrink-0 text-slate-400" />
              <input value={searchQuery} onChange={(event) => { setSearchQuery(event.target.value); setPage(1); }} placeholder="Поиск по ФИО, почте или UUID" aria-label="Поиск пользователей по ФИО, почте или UUID" className="min-w-0 flex-1 bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400" />
              {searchQuery && <button type="button" aria-label="Очистить поиск" onClick={() => { setSearchQuery(""); setPage(1); }} className="grid size-7 shrink-0 place-items-center rounded-full text-slate-400 hover:bg-slate-200 hover:text-slate-700"><X className="size-4" /></button>}
            </label>
            <CommonControlState
              isLoading={loading}
              isError={loadError}
              isEmpty={users.length === 0}
              error={<CommonServiceError service="MDM" onRetry={onReload} />}
              empty={<p className="py-5 text-sm text-slate-500">Пользователей пока нет.</p>}
              styleWrapper="min-h-0 w-full min-w-0 overflow-hidden"
            >
              {filteredUsers.length === 0 ? <p className="py-5 text-sm text-slate-500">По заданным условиям пользователи не найдены.</p> : <>
              <div className="space-y-2 md:hidden">
                {visibleUsers.map((candidate) => <article key={candidate.id.toString()} className="users-mobile-user flex min-w-0 items-start gap-2 rounded-xl border border-slate-100 bg-white p-3">
                  <div className="min-w-0 flex-1"><h3 className="m-0 break-words text-lg font-semibold text-slate-900">{[candidate.lastName, candidate.firstName, candidate.patronymic].filter(Boolean).join(" ") || "ФИО не указано"}</h3><p className="mb-0 mt-1 break-all text-xs text-slate-500">{candidate.email || "Почта не указана"}</p><div className="users-role-list mt-2">{candidate.roles.map(roleChip)}</div></div>
                  <div className="shrink-0">{renderUserActions(candidate)}</div>
                </article>)}
              </div>
              <div className="users-table-wrap hidden overflow-x-auto md:block">
                <table className="users-table w-full min-w-[760px] border-collapse text-left text-sm">
                  <thead><tr className="border-b border-slate-100 text-xs text-slate-500"><th className="px-2 py-2 font-medium">UUID</th><th className="px-2 py-2 font-medium">ФИО</th><th className="px-2 py-2 font-medium">Электронная почта</th><th className="px-2 py-2 font-medium">Роль</th><th className="px-2 py-2 text-center font-medium">Действия</th></tr></thead>
                  <tbody>
                    {visibleUsers.map((candidate) => (
                      <tr className="border-b border-slate-50 last:border-0" key={candidate.id.toString()}>
                        <td className="users-table-uuid whitespace-nowrap px-2 py-3 font-mono text-xs text-slate-500">{candidate.uuid}</td>
                        <td className="whitespace-nowrap px-2 py-3 font-medium text-slate-800">{[candidate.lastName, candidate.firstName, candidate.patronymic].filter(Boolean).join(" ") || "ФИО не указано"}</td>
                        <td className="px-2 py-3 text-slate-600">{candidate.email || "—"}</td>
                        <td className="px-2 py-3"><div className="users-role-list">{candidate.roles.length > 0 ? candidate.roles.map(roleChip) : <span className="users-no-role">Роль не назначена</span>}</div></td>
                        <td className="users-table-actions px-2 py-3 text-center">{renderUserActions(candidate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={currentPage} pageCount={pageCount} pageSize={pageSize} totalItems={filteredUsers.length} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} />
              </>}
            </CommonControlState>
          </CardContent>
        </Card>}
      </div>

      <CommonModal
        open={modalOpen}
        onOpenChange={onModalOpenChange}
        title="Создать пользователя"
        description="Базовые данные, роль и профиль студента или сотрудника сохраняются в MDM."
        className="max-h-[calc(100dvh-1rem)] max-w-3xl gap-4 p-4 sm:p-5"
      >
        <CreateUserForm saving={saving} error={saveError} onSubmit={onCreate} onSuccess={onCloseModal} employeeDepartments={employeeDepartments} />
      </CommonModal>
      <CommonModal
        open={permissionUser !== null}
        onOpenChange={(open) => { if (!open) setPermissionUser(null); }}
        title="Доступы пользователя"
        description={permissionUser ? `${permissionUser.lastName} ${permissionUser.firstName} · UUID ${permissionUser.uuid}` : undefined}
        className="max-w-xl"
      >
        {permissionUser && <PermissionForm user={permissionUser} groups={permissionGroups} taskGroupIds={taskPermissionGroupIds} taskGroupsError={taskPermissionGroupsError} onRetryTaskGroups={onReloadPermissionGroups} onSave={onSetUserGroups} onClose={() => setPermissionUser(null)} />}
      </CommonModal>
      <CommonModal
        open={groupManagerOpen}
        onOpenChange={setGroupManagerOpen}
        title="Группы доступов"
        className="max-h-[calc(100dvh-1rem)] max-w-3xl overflow-y-auto p-4 sm:p-6"
      >
        <PermissionGroupManager groups={permissionGroups} onSave={onSavePermissionGroup} onDelete={onDeletePermissionGroup} />
      </CommonModal>
      <CommonModal
        open={passwordUser !== null}
        onOpenChange={(open) => { if (!open) setPasswordUser(null); }}
        title="Задать пароль"
        description={passwordUser ? `${passwordUser.lastName} ${passwordUser.firstName} · ${passwordUser.email || "почта не указана"}` : undefined}
        className="max-w-md"
      >
        <form className="space-y-4" onSubmit={async (event) => {
          event.preventDefault();
          if (!passwordUser) return;
          setPasswordSaving(true);
          setPasswordError("");
          try {
            await onSetPassword(passwordUser.id, newPassword);
            setPasswordUser(null);
            setNewPassword("");
          } catch (error) {
            setPasswordError(error instanceof Error ? error.message : "Не удалось задать пароль");
          } finally {
            setPasswordSaving(false);
          }
        }}>
          <label className="block text-sm font-medium text-slate-700">Новый пароль
            <input className={`${userInputClass} mt-1.5`} type="password" minLength={8} autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} required />
          </label>
          {passwordError && <p className="m-0 text-sm text-red-700" role="alert">{passwordError}</p>}
          <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setPasswordUser(null)}>Отмена</Button><Button type="submit" disabled={passwordSaving || newPassword.length < 8}>{passwordSaving ? "Сохраняю…" : "Сохранить пароль"}</Button></div>
        </form>
      </CommonModal>
      <CommonModal
        open={detailsUser !== null}
        onOpenChange={(open) => { if (!open) setDetailsUser(null); }}
        title="Профиль пользователя"
        description="Полная карточка из MDM: основные сведения и связанные профили."
        className="max-h-[calc(100dvh-1rem)] max-w-4xl overflow-y-auto p-4 sm:p-6"
      >
        {editingProfile && profileDetails?.user && detailsUser ? (
          <CreateUserForm
            saving={saving}
            error={saveError}
            initialValues={userToFormValues(profileDetails)}
            showRole={false}
            submitLabel="Сохранить профиль"
            onSubmit={(input) => onUpdateProfile(detailsUser, input)}
            onSuccess={() => setEditingProfile(false)}
            employeeDepartments={employeeDepartments}
          />
        ) : <CommonControlState
          isLoading={detailsLoading}
          isError={detailsError}
          isEmpty={!profileDetails}
          error={<CommonServiceError service="MDM" onRetry={onRetryDetails} />}
          empty={<p className="py-5 text-sm text-slate-500">Полный профиль не найден.</p>}
          styleWrapper="min-h-0 w-full min-w-0 overflow-hidden"
        >
          {profileDetails && <UserFullDetails profile={profileDetails} employeeDepartments={employeeDepartments} onEdit={() => setEditingProfile(true)} />}
        </CommonControlState>}
      </CommonModal>
    </main>
  );
}

function PermissionForm({ user, groups, taskGroupIds, taskGroupsError, onRetryTaskGroups, onSave, onClose }: {
  user: User;
  groups: PermissionGroup[];
  taskGroupIds?: Set<string>;
  taskGroupsError: boolean;
  onRetryTaskGroups: () => void;
  onSave: (id: bigint, groupIds: bigint[], clearDirectPermissions: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [groupIds, setGroupIds] = useState<bigint[]>(user.permission?.groups.map((group) => group.id) ?? []);
  const [savingGroups, setSavingGroups] = useState(false);
  const [clearDirectPermissions, setClearDirectPermissions] = useState(false);
  const [error, setError] = useState("");
  const isAdmin = user.roles.includes(UserRole.ADMIN);
  const visibleGroups = isAdmin ? groups.filter(group => taskGroupIds?.has(String(group.id))) : groups;
  const selectedCount = isAdmin && taskGroupIds
    ? groupIds.filter(id => taskGroupIds.has(String(id))).length
    : groupIds.length;
  const toggleGroup = (groupId: bigint, checked: boolean) => {
    setGroupIds((current) => checked ? [...current, groupId] : current.filter((value) => value !== groupId));
  };
  return (
    <div className="users-permission-form">
      {isAdmin && <div className="users-permission-admin-note"><span aria-hidden="true"><ShieldCheck className="size-5" /></span><p>ADMIN уже имеет все разрешения MDM. Добавьте администратора в выбранные группы, если сервисы (например, заявки) назначают роли по членству в группе.</p></div>}
      <>
        {isAdmin && taskGroupsError && <div role="alert" className="users-permission-empty">Не удалось загрузить группы с ролями Tasks. <Button type="button" variant="outline" size="sm" onClick={onRetryTaskGroups}>Повторить</Button></div>}
        {isAdmin && !taskGroupIds && !taskGroupsError && <p role="status" className="users-permission-empty">Загружаем группы, назначенные в Tasks…</p>}
        {(!isAdmin || taskGroupIds) && !taskGroupsError && <>
        <div className="users-permission-summary"><div><strong>{isAdmin ? "Группы с ролями Tasks" : "Группы доступа"}</strong><span>{isAdmin ? "Показаны только группы с действующими назначениями в Tasks." : "Выберите, какие наборы разрешений назначить пользователю."}</span></div><span className="users-permission-count">{selectedCount} из {visibleGroups.length}</span></div>
        {visibleGroups.length === 0 ? <p className="users-permission-empty">{isAdmin ? "В Tasks пока нет активных назначений группам." : "Групп пока нет. Создайте группу через раздел «Группы доступов»."}</p> : <div className="users-permission-options">{visibleGroups.map((group) => {
          const selected = groupIds.includes(group.id);
          return <label className="users-permission-option" data-selected={selected} key={group.id.toString()}>
            <input className="users-permission-checkbox" type="checkbox" checked={selected} onChange={(event) => toggleGroup(group.id, event.target.checked)} />
            <span className="users-permission-option-copy"><span className="users-permission-option-title">{group.name}</span>{group.description && <span className="users-permission-option-description">{group.description}</span>}{isAdmin ? <span className="users-permission-option-description">Используется в Tasks</span> : <span className="users-permission-tags">{group.permissions.map((value) => <span key={value}>{permissionOptions.find((option) => option.value === value)?.label ?? "Неизвестное разрешение"}</span>)}</span>}</span>
            {!isAdmin && <span className="users-permission-option-count">{group.permissions.length}</span>}
          </label>;
        })}</div>}
        </>}
        {!isAdmin && (user.permission?.directPermissions.length ?? 0) > 0 && <div className="users-direct-permissions">
          <div><p className="m-0 font-semibold">Индивидуальные доступы</p><p className="m-0 mt-1">У пользователя сохранены разрешения прежнего формата.</p></div>
          <div className="users-permission-tags">{user.permission?.directPermissions.map((value) => <span key={value}>{permissionOptions.find((option) => option.value === value)?.label ?? "Неизвестное разрешение"}</span>)}</div>
          <label className="users-clear-direct"><input className="size-4 accent-amber-700" type="checkbox" checked={clearDirectPermissions} onChange={(event) => setClearDirectPermissions(event.target.checked)} /><span>Удалить индивидуальные разрешения при сохранении групп</span></label>
        </div>}
        {!isAdmin && <p className="users-permission-help">Разрешение на запись на дежурство для студентов предоставляется автоматически.</p>}
      </>
      {error && <p className="m-0 text-sm text-red-700" role="alert">{error}</p>}
      <div className="users-permission-actions">
        <Button variant="outline" type="button" onClick={onClose}>Отмена</Button>
        <Button type="button" disabled={savingGroups || (isAdmin && (!taskGroupIds || taskGroupsError))} onClick={async () => { setSavingGroups(true); setError(""); try { await onSave(user.id, groupIds, isAdmin ? false : clearDirectPermissions); onClose(); } catch (cause) { setError(permissionGroupErrorMessage(cause)); } finally { setSavingGroups(false); } }}>
          {savingGroups ? "Сохраняю…" : "Сохранить доступы"}
        </Button>
      </div>
    </div>
  );
}

function PermissionGroupManager({ groups, onSave, onDelete }: {
  groups: PermissionGroup[];
  onSave: (input: { id?: bigint; name: string; description: string; permissions: UserPermission[] }) => Promise<void>;
  onDelete: (id: bigint) => Promise<void>;
}) {
  const [editing, setEditing] = useState<PermissionGroup | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [permissions, setPermissions] = useState<UserPermission[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const startCreate = () => { setEditing(null); setCreating(true); setName(""); setDescription(""); setPermissions([]); setError(""); };
  const startEdit = (group: PermissionGroup) => { setEditing(group); setCreating(true); setName(group.name); setDescription(group.description); setPermissions([...group.permissions]); setError(""); };
  const togglePermission = (permission: UserPermission, checked: boolean) => setPermissions((current) => checked ? [...current, permission] : current.filter((value) => value !== permission));

  return (
    <div className="users-group-manager">
      {!creating ? <>
        <div className="users-group-manager-toolbar"><div><strong>Группы разрешений</strong></div><Button onClick={startCreate}><Plus aria-hidden="true" className="size-4" />Создать группу</Button></div>
        {groups.length === 0 ? <p className="users-permission-empty">Группы доступов ещё не созданы.</p> : <div className="users-group-list">
          {groups.map((group) => <article key={group.id.toString()} className="users-group-card">
            <div className="users-group-card-main"><span className="users-group-card-icon"><KeyRound aria-hidden="true" className="size-4" /></span><div className="min-w-0"><div className="users-group-card-title"><h3>{group.name}</h3><span>{group.permissions.length} прав</span></div><p>{group.description || "Описание не задано"}</p><div className="users-permission-tags">{group.permissions.map((value) => <span key={value}>{permissionOptions.find((option) => option.value === value)?.label ?? "Неизвестное разрешение"}</span>)}</div></div></div>
            <div className="users-group-card-actions"><Button type="button" variant="outline" onClick={() => startEdit(group)}><Pencil aria-hidden="true" className="size-4" />Изменить</Button><Button className="users-group-delete-button" type="button" variant="outline" onClick={async () => { setError(""); try { await onDelete(group.id); } catch (cause) { setError(permissionGroupErrorMessage(cause)); } }}>Удалить</Button></div>
          </article>)}
        </div>}
      </> : <form className="users-group-edit-form" onSubmit={async (event) => {
        event.preventDefault(); setSaving(true); setError("");
        try { await onSave({ id: editing?.id, name: name.trim(), description: description.trim(), permissions }); setCreating(false); }
        catch (cause) { setError(permissionGroupErrorMessage(cause)); }
        finally { setSaving(false); }
      }}>
        <label className="block text-sm font-medium text-slate-700">Название группы<input className={`${userInputClass} mt-1.5`} value={name} maxLength={160} onChange={(event) => setName(event.target.value)} placeholder="Например, Начальник отдела" required /></label>
        <label className="block text-sm font-medium text-slate-700">Описание<input className={`${userInputClass} mt-1.5`} value={description} maxLength={500} onChange={(event) => setDescription(event.target.value)} placeholder="За что отвечает группа" /></label>
        <fieldset className="users-permission-fieldset"><legend>Разрешения <span>{permissions.length} выбрано</span></legend><div className="users-permission-modules">{permissionModules.map((module) => <section key={module.label} className="users-permission-module"><h3>{module.label}</h3><div className="users-permission-options">{module.options.map((option) => { const selected = permissions.includes(option.value); return <div key={option.value} className="users-permission-option users-permission-option-compact" data-selected={selected}><span className="users-permission-option-title" id={`permission-${option.value}`}>{option.label}</span><Switch aria-label={option.label} aria-labelledby={`permission-${option.value}`} checked={selected} onCheckedChange={(checked) => togglePermission(option.value, checked)} /></div>; })}</div></section>)}</div></fieldset>
        {error && <p className="m-0 text-sm text-red-700" role="alert">{error}</p>}
        <div className="users-permission-actions"><Button type="button" variant="outline" onClick={() => setCreating(false)}>Назад</Button><Button type="submit" disabled={saving || !name.trim()}>{saving ? "Сохраняю…" : "Сохранить группу"}</Button></div>
      </form>}
      {error && !creating && <p className="m-0 text-sm text-red-700" role="alert">{error}</p>}
    </div>
  );
}

function permissionGroupErrorMessage(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : "";
  if (/assigned to users/i.test(message)) return "Нельзя удалить группу, пока она назначена пользователям.";
  if (/already exists|duplicate key|unique constraint/i.test(message)) return "Группа с таким названием уже существует.";
  if (/permission group not found/i.test(message)) return "Группа доступов не найдена. Обновите список и попробуйте снова.";
  return message || "Не удалось выполнить действие с группой доступов.";
}

function UserFullDetails({ profile, employeeDepartments, onEdit }: { profile: UserFull; employeeDepartments: EmployeeDepartment[]; onEdit: () => void }) {
  const user = profile.user;
  const employeePositions = profile.employee?.appointments.map((appointment) => {
    for (const department of employeeDepartments) for (const sector of department.sectors) {
      const position = sector.positions.find((item) => item.id === appointment.positionId);
      if (position) return { appointment, label: `${department.name} · ${sector.name} · ${position.name}` };
    }
    return { appointment, label: "Должность не найдена в справочнике" };
  }) ?? [];
  const hasStudentRole = user?.roles.includes(UserRole.STUDENT) ?? false;
  const hasEmployeeRole = user?.roles.includes(UserRole.EMPLOYEE) ?? false;

  return (
    <div className="space-y-4 text-sm">
      {user && <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-blue-50 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-white text-base font-semibold text-blue-700">
            {[user.firstName, user.lastName].map((part) => part[0]).filter(Boolean).join("").toLocaleUpperCase("ru-RU")}
          </span>
          <div className="min-w-0">
            <p className="m-0 truncate font-semibold text-slate-900">{[user.lastName, user.firstName, user.patronymic].filter(Boolean).join(" ")}</p>
            <p className="m-0 break-all text-xs text-slate-500">UUID {user.uuid}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-white px-3 py-1 text-xs font-medium text-blue-700">ID {user.id.toString()}</span>
          <span className={`rounded-full px-3 py-1 text-xs font-medium ${user.status === UserStatus.ACTIVE ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>
            {user.status === UserStatus.ACTIVE ? "Активен" : user.status === UserStatus.INACTIVE ? "Неактивен" : "Статус не указан"}
          </span>
          <Button type="button" size="icon-sm" variant="ghost" className="text-blue-700 hover:bg-blue-100 hover:text-blue-800" onClick={onEdit} title="Редактировать профиль" aria-label="Редактировать профиль">
            <Pencil aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </div>}

      {user && <ProfileDetailSection title="Основная информация">
        <ProfileDetail label="Фамилия" value={user.lastName} />
        <ProfileDetail label="Имя" value={user.firstName} />
        <ProfileDetail label="Отчество" value={user.patronymic || "—"} />
        <ProfileDetail label="Электронная почта" value={user.email} />
        <ProfileDetail label="Телефон" value={user.phone || "—"} />
        <ProfileDetail label="Дата рождения" value={formatDate(user.birthday)} />
        <ProfileDetail label="Роли" value={user.roles.map(userRoleLabel).join(", ") || "—"} />
        <ProfileDetail label="Группы доступов" value={user.permission?.groups.map((group) => group.name).join(", ") || "Не назначены"} />
        <ProfileDetail label="Идентификатор AD" value={user.adObjectId || "—"} />
        <ProfileDetail label="Создан" value={formatTimestamp(user.createdAt)} />
        <ProfileDetail label="Обновлён" value={formatTimestamp(user.updatedAt)} />
        <ProfileDetail label="Доступы" value={user.permission?.permissions.map((permission) => permissionOptions.find((option) => option.value === permission)?.label ?? "Неизвестный доступ").join(", ") || "Не назначены"} />
      </ProfileDetailSection>}

      {profile.student && <ProfileDetailSection title="Профиль студента">
        <ProfileDetail label="ID профиля" value={profile.student.id.toString()} />
        <ProfileDetail label="Учебная группа" value={profile.student.group} />
        <ProfileDetail label="Номер зачётной книжки" value={profile.student.recordBook} />
        <ProfileDetail label="Факультет" value={profile.student.faculty || "Не удалось определить по зачётке"} />
        <ProfileDetail label="Год поступления" value={profile.student.admissionYear ? String(profile.student.admissionYear) : "—"} />
        <ProfileDetail label="Курс" value={profile.student.course ? String(profile.student.course) : "—"} />
        <ProfileDetail label="Декан" value={profile.student.dean || "Не определён"} />
        <ProfileDetail label="Статус обучения" value={studentStatusLabel(profile.student.status)} />
        <ProfileDetail label="Форма обучения" value={educationFormLabel(profile.student.educationForm)} />
        <ProfileDetail label="Создан" value={formatTimestamp(profile.student.createdAt)} />
        <ProfileDetail label="Обновлён" value={formatTimestamp(profile.student.updatedAt)} />
      </ProfileDetailSection>}
      {!profile.student && hasStudentRole && <ProfileDetailSection title="Профиль студента"><ProfileNotice>Данные профиля студента в MDM не заполнены.</ProfileNotice></ProfileDetailSection>}

      {profile.employee && <ProfileDetailSection title="Профиль сотрудника">
        <ProfileDetail label="ID профиля" value={profile.employee.id.toString()} />
        {employeePositions.map(({ appointment, label }, index) => <ProfileDetail key={appointment.id.toString()} label={`Назначение ${index + 1}`} value={`${label} · ${appointment.workload.toLocaleString("ru-RU")} ставки${appointment.employmentStatus ? ` · ${appointment.employmentStatus}` : ""}`} />)}
        {employeePositions.length === 0 && <ProfileNotice>Назначения сотрудника не указаны.</ProfileNotice>}
        <ProfileDetail label="Статус" value={employeeStatusLabel(profile.employee.status)} />
        <ProfileDetail label="Создан" value={formatTimestamp(profile.employee.createdAt)} />
        <ProfileDetail label="Обновлён" value={formatTimestamp(profile.employee.updatedAt)} />
      </ProfileDetailSection>}
      {!profile.employee && hasEmployeeRole && <ProfileDetailSection title="Профиль сотрудника"><ProfileNotice>Данные профиля сотрудника в MDM не заполнены.</ProfileNotice></ProfileDetailSection>}

      {profile.dormitory && <ProfileDetailSection title="Проживание в общежитии">
        <ProfileDetail label="ID профиля" value={profile.dormitory.id.toString()} />
        <ProfileDetail label="Общежитие" value={dormitoryBuildings.find((building) => building.value === profile.dormitory?.building)?.label ?? "Не указано"} />
        <ProfileDetail label="Комната" value={profile.dormitory.room} />
        <ProfileDetail label="Создан" value={formatTimestamp(profile.dormitory.createdAt)} />
        <ProfileDetail label="Обновлён" value={formatTimestamp(profile.dormitory.updatedAt)} />
      </ProfileDetailSection>}
      {!profile.student && !profile.employee && !hasStudentRole && !hasEmployeeRole && <ProfileNotice>Дополнительные профили не заполнены.</ProfileNotice>}
    </div>
  );
}

function ProfileDetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="m-0 font-semibold text-slate-900">{title}</h3>
      <dl className="m-0 grid gap-2 sm:grid-cols-2">{children}</dl>
    </section>
  );
}

function ProfileDetail({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0 rounded-lg bg-slate-50 px-3 py-2"><dt className="text-xs text-slate-500">{label}</dt><dd className="m-0 break-words font-medium text-slate-800">{value || "—"}</dd></div>;
}

function ProfileNotice({ children }: { children: ReactNode }) {
  return <p className="m-0 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{children}</p>;
}

function formatDate(timestamp?: { seconds: bigint }): string {
  if (!timestamp) return "—";
  const date = new Date(Number(timestamp.seconds) * 1000);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("ru-RU");
}

function formatTimestamp(timestamp?: { seconds: bigint }): string {
  if (!timestamp) return "—";
  const date = new Date(Number(timestamp.seconds) * 1000);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("ru-RU");
}

function studentStatusLabel(status: UserStudentStatus): string {
  return ({
    [UserStudentStatus.STUDYING]: "Обучается",
    [UserStudentStatus.EXPELLED]: "Отчислен",
    [UserStudentStatus.ACADEMIC_LEAVE]: "В академическом отпуске",
    [UserStudentStatus.RESTORED]: "Восстановлен",
    [UserStudentStatus.GRADUATED]: "Выпустился",
    [UserStudentStatus.TRANSFERRED]: "Переведён",
  } as Partial<Record<UserStudentStatus, string>>)[status] ?? "Не указан";
}

function educationFormLabel(form: UserStudentEducationForm): string {
  return ({
    [UserStudentEducationForm.BUDGET]: "Бюджет",
    [UserStudentEducationForm.TARGET]: "Целевое",
    [UserStudentEducationForm.CONTRACT]: "Контракт",
    [UserStudentEducationForm.SPECIAL_QUOTA]: "Специальная квота",
  } as Partial<Record<UserStudentEducationForm, string>>)[form] ?? "Не указана";
}

function employeeStatusLabel(status: UserEmployeeStatus): string {
  return ({
    [UserEmployeeStatus.USER_PRESENCE_STATUS_AVAILABLE]: "Работает",
    [UserEmployeeStatus.USER_PRESENCE_STATUS_VACATION]: "В отпуске",
    [UserEmployeeStatus.USER_PRESENCE_STATUS_SICK_LEAVE]: "На больничном",
    [UserEmployeeStatus.USER_PRESENCE_STATUS_PARENTAL_LEAVE]: "В отпуске по уходу за ребёнком",
    [UserEmployeeStatus.USER_PRESENCE_STATUS_OUT_OF_OFFICE]: "Отсутствует",
    [UserEmployeeStatus.USER_PRESENCE_STATUS_BUSINESS_TRIP]: "В командировке",
  } as Partial<Record<UserEmployeeStatus, string>>)[status] ?? "Не указан";
}

interface UserFormValues {
  firstName: string; lastName: string; patronymic: string; email: string; phone: string; birthday: string;
  role: string; studentGroup: string; recordBook: string; educationForm: string; needsDormitory: boolean;
  dormitoryBuilding: string; dormitoryRoom: string; employeeStatus: string; employeePosition: string;
}

function CreateUserForm({ saving, error, onSubmit, onSuccess, initialValues, showRole = true, submitLabel = "Создать профиль", employeeDepartments }: {
  saving: boolean;
  error: string;
  onSubmit: (input: CreateUserInput) => Promise<boolean>;
  onSuccess: () => void;
  initialValues?: CreateUserInput;
  showRole?: boolean;
  submitLabel?: string;
  employeeDepartments: EmployeeDepartment[];
}) {
  const form = useForm<UserFormValues>({ defaultValues: initialValues ? {
    firstName: initialValues.firstName, lastName: initialValues.lastName, patronymic: initialValues.patronymic, email: initialValues.email, phone: initialValues.phone, birthday: initialValues.birthday,
    role: String(initialValues.role), studentGroup: initialValues.studentGroup, recordBook: initialValues.recordBook, educationForm: String(initialValues.educationForm), needsDormitory: initialValues.needsDormitory,
    dormitoryBuilding: initialValues.dormitoryBuilding ? String(initialValues.dormitoryBuilding) : "", dormitoryRoom: initialValues.dormitoryRoom, employeeStatus: String(initialValues.employeeStatus), employeePosition: String(initialValues.employeePosition),
  } : {
    firstName: "", lastName: "", patronymic: "", email: "", phone: "", birthday: "",
    role: String(UserRole.STUDENT), studentGroup: "", recordBook: "", educationForm: String(UserStudentEducationForm.BUDGET), needsDormitory: false,
    dormitoryBuilding: "", dormitoryRoom: "", employeeStatus: String(UserEmployeeStatus.USER_PRESENCE_STATUS_AVAILABLE), employeePosition: "",
  } });

  const role = Number(form.watch("role")) as UserRole;
  const lastName = form.watch("lastName");
  const firstName = form.watch("firstName");
  const patronymic = form.watch("patronymic");
  const email = form.watch("email");
  const lastSuggestedEmail = useRef("");

  useEffect(() => {
    if (initialValues) return;
    const suggestion = suggestedFesmuEmail(lastName, firstName, patronymic);
    if (!suggestion) return;
    if (!email || email === lastSuggestedEmail.current) {
      form.setValue("email", suggestion, { shouldDirty: true, shouldValidate: true });
      lastSuggestedEmail.current = suggestion;
    }
  }, [email, firstName, form, initialValues, lastName, patronymic]);

  async function submit(values: UserFormValues) {
    const generatedEmail = suggestedFesmuEmail(values.lastName, values.firstName, values.patronymic);
    const ok = await onSubmit({
      firstName: values.firstName, lastName: values.lastName, patronymic: values.patronymic, email: !initialValues && values.email === generatedEmail ? "" : values.email, phone: values.phone, birthday: values.birthday,
      role: Number(values.role) as UserRole, studentGroup: values.studentGroup, recordBook: values.recordBook,
      educationForm: Number(values.educationForm) as UserStudentEducationForm, needsDormitory: values.needsDormitory,
      dormitoryBuilding: Number(values.dormitoryBuilding) as UserDormitoryBuilding, dormitoryRoom: values.dormitoryRoom,
      employeeStatus: Number(values.employeeStatus) as UserEmployeeStatus, employeePosition: BigInt(values.employeePosition || "0"),
    });
    if (!ok) return;
    form.reset();
    onSuccess();
  }

  return (
    <FormProvider {...form}>
    <form className="space-y-4 text-sm text-slate-700" onSubmit={form.handleSubmit(submit)}>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <PromFieldInput<UserFormValues> name="lastName" label="Фамилия" className={userInputClass} placeholder="Например, Иванов" required autoComplete="family-name" mask={promMaskFIO} rules={{ required: "Укажите фамилию", validate: (value) => typeof value === "string" && Boolean(value.trim()) || "Укажите фамилию" }} />
        <PromFieldInput<UserFormValues> name="firstName" label="Имя" className={userInputClass} placeholder="Например, Иван" required autoComplete="given-name" mask={promMaskFIO} rules={{ required: "Укажите имя", validate: (value) => typeof value === "string" && Boolean(value.trim()) || "Укажите имя" }} />
        <PromFieldInput<UserFormValues> name="patronymic" label="Отчество" className={userInputClass} placeholder="Например, Иванович" autoComplete="additional-name" mask={promMaskFIO} />
        <PromFieldInput<UserFormValues> name="email" label="Электронная почта" className={userInputClass} type="email" placeholder="Фамилия_ии@fesmu.ru" autoComplete="email" allowedPattern={promAllowedPatternEmail} rules={{ validate: (value) => !value || (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value)) || "Введите корректный адрес электронной почты") }} />
        <PromFieldInput<UserFormValues> name="phone" label="Телефон" className={userInputClass} type="tel" placeholder="+7 (999) 123-45-67" autoComplete="off" inputMode="tel" allowedPattern={promAllowedPatternPhoneInput} rules={{ validate: (value) => { const digits = typeof value === "string" ? value.replace(/\D/g, "") : ""; return !digits || digits.length === 10 || (digits.length === 11 && /^[78]/.test(digits)) || "Введите российский номер из 10 или 11 цифр"; } }} />
        <PromFieldInput<UserFormValues> name="birthday" label="Дата рождения" className={userInputClass} type="date" />
      </div>

      {showRole && <PromFieldSelect<UserFormValues> name="role" label="Роль" className={userInputClass} options={userRoles.map((option) => ({ value: option.value, label: option.label }))} />}

      {role === UserRole.STUDENT && (
        <section className="border-t border-slate-100 pt-5">
          <h3 className="mb-4 text-lg font-semibold text-slate-800">Профиль студента</h3>
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <PromFieldInput<UserFormValues> name="studentGroup" label="Учебная группа" className={userInputClass} placeholder="Например, 1ЛД-01" required maxLength={32} rules={{ required: "Укажите учебную группу", validate: (value) => typeof value === "string" && Boolean(value.trim()) || "Укажите учебную группу" }} />
            <PromFieldInput<UserFormValues> name="recordBook" label="Номер зачётной книжки" className={userInputClass} inputMode="numeric" pattern="[0-9]{7}" maxLength={7} placeholder="7 цифр" required allowedPattern={promAllowedPatternNaturalNumbers} rules={{ required: "Укажите номер зачётной книжки", pattern: { value: /^\d{7}$/, message: "Номер зачётной книжки должен состоять из 7 цифр" } }} />
            <PromFieldSelect<UserFormValues> name="educationForm" label="Форма обучения" className={userInputClass} options={[
              { value: UserStudentEducationForm.BUDGET, label: "Бюджет" }, { value: UserStudentEducationForm.TARGET, label: "Целевое" },
              { value: UserStudentEducationForm.CONTRACT, label: "Контракт" }, { value: UserStudentEducationForm.SPECIAL_QUOTA, label: "Специальная квота" },
            ]} />
            <div className="flex items-center self-center sm:pt-6">
              <PromFieldSwitch<UserFormValues> name="needsDormitory" label="Проживает в общежитии" />
            </div>
            {form.watch("needsDormitory") && <>
              <PromFieldSelect<UserFormValues> name="dormitoryBuilding" label="Общежитие" className={userInputClass} options={dormitoryBuildings.map((option) => ({ ...option }))} placeholder="Выберите общежитие" rules={{ required: "Выберите общежитие" }} />
              <PromFieldInput<UserFormValues> name="dormitoryRoom" label="Комната" className={userInputClass} inputMode="numeric" allowedPattern={promAllowedPatternNaturalNumbers} placeholder="Например, 1014" required rules={{ required: "Укажите номер комнаты", validate: (value) => { const room = Number(value); return Number.isInteger(room) && room >= 100 && room <= 5099 || "Введите номер комнаты от 100 до 5099"; } }} />
            </>}
          </div>
        </section>
      )}

      {role === UserRole.EMPLOYEE && (
        <section className="border-t border-slate-100 pt-5">
          <h3 className="mb-4 text-lg font-semibold text-slate-800">Профиль сотрудника</h3>
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            <PromFieldSearchSelect<UserFormValues> name="employeePosition" label="Добавить должность" className="sm:col-span-2" options={employeeDepartments.flatMap((department) => department.sectors.flatMap((sector) => sector.positions.map((position) => ({ value: String(position.id), label: `${department.name} · ${sector.name} · ${position.name} (штат ${position.plannedWorkload}, занято ${position.filledWorkload}, свободно ${position.vacantWorkload})` }))))} placeholder="Выберите должность" rules={{ required: "Выберите должность" }} />
            <PromFieldSelect<UserFormValues> name="employeeStatus" label="Статус" className={userInputClass} options={[
              { value: UserEmployeeStatus.USER_PRESENCE_STATUS_AVAILABLE, label: "Работает" }, { value: UserEmployeeStatus.USER_PRESENCE_STATUS_VACATION, label: "В отпуске" },
              { value: UserEmployeeStatus.USER_PRESENCE_STATUS_SICK_LEAVE, label: "На больничном" }, { value: UserEmployeeStatus.USER_PRESENCE_STATUS_PARENTAL_LEAVE, label: "В декретном отпуске" },
              { value: UserEmployeeStatus.USER_PRESENCE_STATUS_OUT_OF_OFFICE, label: "Отсутствует" }, { value: UserEmployeeStatus.USER_PRESENCE_STATUS_BUSINESS_TRIP, label: "В командировке" },
            ]} />
            {employeeDepartments.length === 0 && <p className="text-sm text-amber-700 sm:col-span-2">Справочник должностей пуст. Создайте отдел, сектор и должность в справочнике сотрудников.</p>}
          </div>
        </section>
      )}

      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
        <Button type="button" variant="outline" onClick={onSuccess} disabled={saving}>Отмена</Button>
        <Button type="submit" disabled={saving}>{saving ? "Сохраняю…" : submitLabel}</Button>
      </div>
    </form>
    </FormProvider>
  );
}

function userToFormValues(profile: UserFull): CreateUserInput {
  const user = profile.user!;
  const role = user.roles.includes(UserRole.STUDENT) ? UserRole.STUDENT
    : user.roles.includes(UserRole.EMPLOYEE) ? UserRole.EMPLOYEE
    : UserRole.ADMIN;
  const birthdayDate = user.birthday ? new Date(Number(user.birthday.seconds) * 1000) : undefined;
  const birthday = birthdayDate ? `${birthdayDate.getFullYear()}-${String(birthdayDate.getMonth() + 1).padStart(2, "0")}-${String(birthdayDate.getDate()).padStart(2, "0")}` : "";
  return {
    firstName: user.firstName,
    lastName: user.lastName,
    patronymic: user.patronymic ?? "",
    email: user.email,
    phone: user.phone ?? "",
    birthday,
    role,
    studentGroup: profile.student?.group ?? "",
    recordBook: profile.student?.recordBook ?? "",
    educationForm: profile.student?.educationForm ?? UserStudentEducationForm.BUDGET,
    needsDormitory: Boolean(profile.dormitory),
    dormitoryBuilding: profile.dormitory?.building ?? UserDormitoryBuilding.USER_DORMITORY_BUILDING_UNSPECIFIED,
    dormitoryRoom: profile.dormitory?.room ?? "",
    employeeStatus: profile.employee?.status ?? UserEmployeeStatus.USER_PRESENCE_STATUS_AVAILABLE,
    employeePosition: profile.employee?.appointments[0]?.positionId ?? 0n,
  };
}
