import { Link } from "react-router";
import { ROUTER } from "@/shared/config/path";
import { usePayrollAccess } from "@/features/salaria/payroll-access";
import { useCallback, useEffect, useState } from "react";
import type { PermissionGroup, User } from "@fesmu/contract/mdm/entity/user.entity_pb";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import type { UserPermission } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { UserRole, UserStudentStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { useFetchState } from "@/shared/lib/fetch-state.fn";
import { useUserProvider } from "@/widgets/session";
import { useCommonModal } from "@/shared/components/modal";
import { UsersView } from "@/widgets/users";
import type { CreateUserInput } from "@/widgets/users/users.utils";
import { fetchActiveTaskGroupIds } from "./tasks/use-group-directory";

export function UsersPage() {
  const payroll = usePayrollAccess();
  const user = useUserProvider((state) => state.user);
  const fetchUsers = useUserProvider((state) => state.fetchUsers);
  const fetchFullByID = useUserProvider((state) => state.fetchFullByID);
  const createUser = useUserProvider((state) => state.createUser);
  const updateUser = useUserProvider((state) => state.updateUser);
  const setUserRoles = useUserProvider((state) => state.setUserRoles);
  const fetchPermissionGroups = useUserProvider((state) => state.fetchPermissionGroups);
  const savePermissionGroup = useUserProvider((state) => state.savePermissionGroup);
  const deletePermissionGroup = useUserProvider((state) => state.deletePermissionGroup);
  const setUserPermissionGroups = useUserProvider((state) => state.setUserPermissionGroups);
  const setUserPassword = useUserProvider((state) => state.setUserPassword);
  const upsertStudent = useUserProvider((state) => state.upsertStudent);
  const upsertEmployee = useUserProvider((state) => state.upsertEmployee);
  const fetchEmployeeOrganization = useUserProvider((state) => state.fetchEmployeeOrganization);
  const saveEmployeeDepartment = useUserProvider((state) => state.saveEmployeeDepartment);
  const saveEmployeeSector = useUserProvider((state) => state.saveEmployeeSector);
  const saveEmployeePosition = useUserProvider((state) => state.saveEmployeePosition);
  const upsertDormitory = useUserProvider((state) => state.upsertDormitory);
  const {
    list: users,
    loading,
    error,
    setList,
    setLoading,
    setError,
  } = useFetchState<User>();
  const {
    item: profileDetails,
    loading: detailsLoading,
    error: detailsError,
    activeId: detailsUserId,
    setItem: setProfileDetails,
    setLoading: setDetailsLoading,
    setError: setDetailsError,
    setActiveId: setDetailsUserId,
  } = useFetchState<UserFull>();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  const [pendingUser, setPendingUser] = useState<User | null>(null);
  const [permissionGroups, setPermissionGroups] = useState<PermissionGroup[]>([]);
  const [taskPermissionGroupIds, setTaskPermissionGroupIds] = useState<Set<string>>();
  const [taskPermissionGroupsError, setTaskPermissionGroupsError] = useState(false);
  const [employeeDepartments, setEmployeeDepartments] = useState<import("@fesmu/contract/mdm/entity/employee.entity_pb").EmployeeDepartment[]>([]);
  const modal = useCommonModal({ initialType: "create" });
  const isAdmin = user?.roles.includes(UserRole.ADMIN) ?? false;

  const reloadUsers = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      setList(await fetchUsers());
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [fetchUsers, setError, setList, setLoading]);

  const reloadPermissionGroups = useCallback(async () => {
    setTaskPermissionGroupIds(undefined);
    setTaskPermissionGroupsError(false);
    const [mdmResult, tasksResult] = await Promise.allSettled([
      fetchPermissionGroups(),
      fetchActiveTaskGroupIds(),
    ]);
    if (mdmResult.status === "fulfilled") setPermissionGroups(mdmResult.value);
    else setSaveError(mdmResult.reason instanceof Error ? mdmResult.reason.message : "Не удалось загрузить группы доступов");
    if (tasksResult.status === "fulfilled") setTaskPermissionGroupIds(tasksResult.value);
    else setTaskPermissionGroupsError(true);
  }, [fetchPermissionGroups]);

  const loadProfileDetails = useCallback(async (id: bigint) => {
    setDetailsUserId(id);
    setProfileDetails(undefined);
    setDetailsLoading(true);
    setDetailsError(false);
    try {
      setProfileDetails(await fetchFullByID(id));
    } catch {
      setDetailsError(true);
    } finally {
      setDetailsLoading(false);
    }
  }, [fetchFullByID, setDetailsError, setDetailsLoading, setDetailsUserId, setProfileDetails]);

  useEffect(() => {
    if (isAdmin) void reloadUsers();
  }, [isAdmin, reloadUsers]);

  useEffect(() => {
    if (isAdmin) void reloadPermissionGroups();
  }, [isAdmin, reloadPermissionGroups]);

  const reloadEmployeeOrganization = useCallback(async () => {
    try { setEmployeeDepartments(await fetchEmployeeOrganization()); }
    catch (cause) { setSaveError(cause instanceof Error ? cause.message : "Не удалось загрузить структуру сотрудников"); }
  }, [fetchEmployeeOrganization]);
  useEffect(() => { if (isAdmin) void reloadEmployeeOrganization(); }, [isAdmin, reloadEmployeeOrganization]);

  const handleCreate = async (input: CreateUserInput): Promise<boolean> => {
    setSaving(true);
    setSaveError("");
    setNotice("");
    let created: User | undefined;
    let stage = "создание пользователя";

    try {
      const birthday = input.birthday ? new Date(`${input.birthday}T00:00:00`) : undefined;
      created = pendingUser ?? await createUser({
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        patronymic: input.patronymic.trim() || undefined,
        email: input.email.trim(),
        phone: input.phone.trim() || undefined,
        birthday: birthday ? { seconds: BigInt(Math.floor(birthday.getTime() / 1000)), nanos: 0 } : undefined,
      });
      setPendingUser(created);
      stage = "назначение роли";
      await setUserRoles(created.id, [input.role]);

      if (input.role === UserRole.STUDENT) {
        stage = "сохранение профиля студента";
        await upsertStudent({
          userId: created.id,
          group: input.studentGroup.trim(),
          recordBook: input.recordBook.trim(),
          status: UserStudentStatus.STUDYING,
          educationForm: input.educationForm,
        });
        stage = "сохранение проживания в общежитии";
        await upsertDormitory({ userId: created.id, building: input.dormitoryBuilding, room: input.dormitoryRoom, isResident: input.needsDormitory });
      } else if (input.role === UserRole.EMPLOYEE) {
        stage = "сохранение профиля сотрудника";
        await upsertEmployee({
          userId: created.id,
          positionId: input.employeePosition,
          status: input.employeeStatus,
        });
      }

      setNotice(`Пользователь ${created.firstName} ${created.lastName} создан. UUID: ${created.uuid}`);
      setPendingUser(null);
      await reloadUsers();
      return true;
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : "Не удалось сохранить профиль";
      setSaveError(created
        ? `Профиль создан с UUID ${created.uuid}, ошибка на этапе «${stage}»: ${reason}`
        : reason);
      await reloadUsers();
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleUserPermissionGroups = async (id: bigint, groupIds: bigint[], clearDirectPermissions: boolean) => {
    setSaveError("");
    try {
      const assigned = await setUserPermissionGroups(id, groupIds, clearDirectPermissions);
      const target = users.find((candidate) => candidate.id === id);
      setNotice(`Группы доступов пользователя${target ? ` ${target.lastName} ${target.firstName}` : ` ${assigned.lastName} ${assigned.firstName}`} сохранены.`);
      await reloadUsers();
    } catch (cause) {
      throw (cause instanceof Error ? cause : new Error("Не удалось назначить группы доступов"));
    }
  };

  const handleSavePermissionGroup = async (input: { id?: bigint; name: string; description: string; permissions: UserPermission[] }) => {
    setSaveError("");
    await savePermissionGroup(input);
    await reloadPermissionGroups();
  };

  const handleDeletePermissionGroup = async (id: bigint) => {
    await deletePermissionGroup(id);
    await reloadPermissionGroups();
  };

  const handleUpdateProfile = async (target: User, input: CreateUserInput): Promise<boolean> => {
    setSaving(true);
    setSaveError("");
    setNotice("");
    let stage = "основные данные";
    try {
      const birthday = input.birthday ? new Date(`${input.birthday}T00:00:00`) : undefined;
      await updateUser({
        id: target.id,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        patronymic: input.patronymic.trim() || undefined,
        email: input.email.trim(),
        phone: input.phone.trim() || undefined,
        birthday: birthday ? { seconds: BigInt(Math.floor(birthday.getTime() / 1000)), nanos: 0 } : undefined,
        status: target.status,
      });

      if (input.role === UserRole.STUDENT) {
        stage = "профиль студента";
        await upsertStudent({
          id: profileDetails?.student?.id,
          userId: target.id,
          group: input.studentGroup.trim(),
          recordBook: input.recordBook.trim(),
          status: profileDetails?.student?.status ?? UserStudentStatus.STUDYING,
          educationForm: input.educationForm,
        });
        stage = "место проживания";
        await upsertDormitory({ userId: target.id, building: input.dormitoryBuilding, room: input.dormitoryRoom, isResident: input.needsDormitory });
      } else if (input.role === UserRole.EMPLOYEE) {
        stage = "профиль сотрудника";
        await upsertEmployee({ userId: target.id, positionId: input.employeePosition, status: input.employeeStatus });
      }

      setNotice(`Профиль ${target.lastName} ${target.firstName} обновлён · UUID ${target.uuid}.`);
      await reloadUsers();
      await loadProfileDetails(target.id);
      return true;
    } catch (cause) {
      setSaveError(`Не удалось сохранить ${stage}: ${cause instanceof Error ? cause.message : "ошибка MDM"}`);
      await reloadUsers();
      await loadProfileDetails(target.id);
      return false;
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    {payroll?.canManage && <Link className="block p-4 underline" to={ROUTER.PAYROLL_ACCESS}>Права Salaria</Link>}
    <UsersView
      isAdmin={isAdmin}
      users={users}
      loading={loading}
      loadError={error}
      saving={saving}
      saveError={saveError}
      notice={notice}
      modalOpen={modal.open}
      onReload={() => void reloadUsers()}
      onCreate={handleCreate}
      permissionGroups={permissionGroups}
      taskPermissionGroupIds={taskPermissionGroupIds}
      taskPermissionGroupsError={taskPermissionGroupsError}
      employeeDepartments={employeeDepartments}
      onReloadEmployeeOrganization={() => void reloadEmployeeOrganization()}
      onSaveEmployeeDepartment={async(name)=>{await saveEmployeeDepartment({name});await reloadEmployeeOrganization();}}
      onSaveEmployeeSector={async(departmentId,name)=>{await saveEmployeeSector({departmentId,name});await reloadEmployeeOrganization();}}
      onSaveEmployeePosition={async(sectorId,name)=>{await saveEmployeePosition({sectorId,name});await reloadEmployeeOrganization();}}
      onSetUserGroups={handleUserPermissionGroups}
      onSavePermissionGroup={handleSavePermissionGroup}
      onDeletePermissionGroup={handleDeletePermissionGroup}
      onReloadPermissionGroups={() => void reloadPermissionGroups()}
      onSetPassword={setUserPassword}
      onUpdateProfile={handleUpdateProfile}
      profileDetails={profileDetails}
      detailsLoading={detailsLoading}
      detailsError={detailsError}
      onOpenDetails={(target) => void loadProfileDetails(target.id)}
      onRetryDetails={() => { if (detailsUserId !== undefined) void loadProfileDetails(detailsUserId); }}
      onOpenCreate={() => {
        setSaveError("");
        modal.openModal("create");
      }}
      onCloseModal={modal.closeModal}
      onModalOpenChange={modal.onOpenChange}
    />
    </>
  );
}
