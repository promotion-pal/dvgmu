import { useCallback, useEffect, useState } from "react";
import type { RegistrationView } from "@fesmu/contract/dormitory/service/dormitory.service_pb";
import type { CalendarSlot } from "@fesmu/contract/dormitory/service/dormitory.service_pb";
import { UserPermission, UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { useFetchState } from "@/shared/lib/fetch-state.fn";
import { useCommonModal } from "@/shared/components/modal";
import { fetchRegistrations, fetchDutyCalendar, createRegistration, adminCreateRegistration, editRegistration, searchDormitoryUsers } from "@/widgets/dormitory";
import { useUserProvider, userHasPermission } from "@/widgets/session";
import { DormitoryView } from "@/widgets/dormitory";
import { dormitoryErrorMessage, dutyDateTimestamp } from "@/widgets/dormitory";

export function useDormitory() {
  const user = useUserProvider((state) => state.user);
  const fetchFullByID = useUserProvider((state) => state.fetchFullByID);
  const {
    list: registrations,
    loading: registrationsLoading,
    error: registrationsError,
    setList: setRegistrations,
    setLoading: setRegistrationsLoading,
    setError: setRegistrationsError,
  } = useFetchState<RegistrationView>();
  const {
    list: managedRegistrations,
    loading: managedRegistrationsLoading,
    error: managedRegistrationsError,
    setList: setManagedRegistrations,
    setLoading: setManagedRegistrationsLoading,
    setError: setManagedRegistrationsError,
  } = useFetchState<RegistrationView>();
  const {
    list: userCandidates,
    loading: userSearchLoading,
    error: userSearchError,
    setList: setUserCandidates,
    setLoading: setUserSearchLoading,
    setError: setUserSearchError,
  } = useFetchState<UserFull>();
  const {
    list: calendar,
    loading: calendarLoading,
    error: calendarError,
    setList: setCalendar,
    setLoading: setCalendarLoading,
    setError: setCalendarError,
  } = useFetchState<CalendarSlot>();
  const {
    list: fullProfiles,
    loading: studentLoading,
    error: studentError,
    setList: setStudents,
    setLoading: setStudentLoading,
    setError: setStudentError,
  } = useFetchState<UserFull>();
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [userSearchMessage, setUserSearchMessage] = useState("");
  const [notice, setNotice] = useState("");
  const editModal = useCommonModal({ initialType: "update" });
  const [editingRegistration, setEditingRegistration] = useState<RegistrationView | null>(null);
  const canManage = userHasPermission(user, UserPermission.DORMITORY_MANAGE);
  const canViewRegistrations = userHasPermission(user, UserPermission.DORMITORY_VIEW);
  const canEdit = userHasPermission(user, UserPermission.DORMITORY_EDIT);
  const canGenerateDocs = userHasPermission(user, UserPermission.DORMITORY_GENERATE_DOCS);
  const canRegisterDuty = userHasPermission(user, UserPermission.DORMITORY_REGISTER);
  const canEmployeeRegisterDuty = userHasPermission(user, UserPermission.DORMITORY_EMPLOYEE_REGISTER);
  const isEmployee = user?.roles.includes(UserRole.EMPLOYEE) ?? false;
  const profile = fullProfiles[0];
  const student = profile?.student;
  const employee = profile?.employee;
  const residence = profile?.dormitory;

  const reload = useCallback(async () => {
    if (!user) return;
    setRegistrationsLoading(true);
    setRegistrationsError(false);
    setCalendarLoading(true);
    setCalendarError(false);
    setStudentLoading(true);
    setStudentError(false);

    const [registrationResult, calendarResult, studentResult] = await Promise.allSettled([
      fetchRegistrations(),
      fetchDutyCalendar(),
      fetchFullByID(user.id).then((value) => [value]),
    ]);

    if (registrationResult.status === "fulfilled") setRegistrations(registrationResult.value);
    else setRegistrationsError(true);
    if (calendarResult.status === "fulfilled") setCalendar(calendarResult.value);
    else setCalendarError(true);
    if (studentResult.status === "fulfilled") setStudents(studentResult.value);
    else setStudentError(true);

    if (canViewRegistrations) {
      setManagedRegistrationsLoading(true);
      setManagedRegistrationsError(false);
      try {
        setManagedRegistrations(await fetchRegistrations({ includeAll: true }));
      } catch {
        setManagedRegistrationsError(true);
      } finally {
        setManagedRegistrationsLoading(false);
      }
    }

    setRegistrationsLoading(false);
    setCalendarLoading(false);
    setStudentLoading(false);
  }, [canViewRegistrations, fetchFullByID, setCalendar, setCalendarError, setCalendarLoading, setManagedRegistrations, setManagedRegistrationsError, setManagedRegistrationsLoading, setRegistrations, setRegistrationsError, setRegistrationsLoading, setStudentError, setStudentLoading, setStudents, user]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const createDuty = async (dutyDate: string): Promise<boolean> => {
    setSaving(true);
    setActionError("");
    setNotice("");
    try {
      const result = await createRegistration(dutyDateTimestamp(dutyDate));
      if (!result.success) throw new Error(result.message || "Не удалось записаться на дежурство");
      setNotice(result.message || "Запись на дежурство создана.");
      await reload();
      return true;
    } catch (cause) {
      setActionError(dormitoryErrorMessage(cause));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const createManagedDuty = async (input: { userId: bigint; dutyDate: string }): Promise<boolean> => {
    if (!canManage) return false;
    setSaving(true);
    setActionError("");
    setNotice("");
    try {
      const result = await adminCreateRegistration({ ...input, dutyDate: dutyDateTimestamp(input.dutyDate) });
      if (!result.success) throw new Error(result.message || "Не удалось назначить дежурство");
      setNotice(result.message || "Дежурство назначено.");
      await reload();
      return true;
    } catch (cause) {
      setActionError(dormitoryErrorMessage(cause));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const searchUsers = async (query: string) => {
    if (!canManage || query.trim().length < 2) {
      setUserCandidates([]);
      setUserSearchError(false);
      return;
    }
    setUserCandidates([]);
    setUserSearchLoading(true);
    setUserSearchError(false);
    setUserSearchMessage("");
    try {
      setUserCandidates(await searchDormitoryUsers(query.trim()));
    } catch (cause) {
      setUserSearchError(true);
      setUserSearchMessage(dormitoryErrorMessage(cause));
    } finally {
      setUserSearchLoading(false);
    }
  };

  const updateDuty = async (input: { id: bigint; dutyDate: string }): Promise<boolean> => {
    if (!canEdit) return false;
    setSaving(true);
    setActionError("");
    setNotice("");
    try {
      const result = await editRegistration({ ...input, dutyDate: dutyDateTimestamp(input.dutyDate) });
      if (!result.success) throw new Error(result.message || "Не удалось изменить дежурство");
      setNotice(result.message || "Дежурство обновлено.");
      await reload();
      return true;
    } catch (cause) {
      setActionError(dormitoryErrorMessage(cause));
      return false;
    } finally {
      setSaving(false);
    }
  };

  return {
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
    canEdit,
    canGenerateDocs,
    canRegisterDuty,
    canEmployeeRegisterDuty,
    isEmployee,
    employee,
    userCandidates,
    userSearchLoading,
    userSearchError,
    userSearchMessage,
    editModalOpen: editModal.open,
    editingRegistration,
    openEdit: (registration: RegistrationView) => {
      setEditingRegistration(registration);
      editModal.openModal("update", registration.registration?.id);
    },
    closeEdit: editModal.closeModal,
    onEditModalOpenChange: editModal.onOpenChange,
    reload,
    createDuty,
    createManagedDuty,
    canViewRegistrations,
    searchUsers,
    updateDuty,
  };
}

export function DormitoryPage() {
  return <DormitoryView {...useDormitory()} />;
}
