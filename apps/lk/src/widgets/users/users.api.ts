import { createClient } from "@connectrpc/connect";
import { UserService } from "@fesmu/contract/mdm/service/user.service_pb";
import type { PermissionGroup, User, UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import type { Student, StudentEducationRecord } from "@fesmu/contract/mdm/entity/student.entity_pb";
import type { Employee } from "@fesmu/contract/mdm/entity/employee.entity_pb";
import type { Dormitory } from "@fesmu/contract/mdm/entity/dormitory.entity_pb";
import { UserDormitoryBuilding, UserEmployeeStatus, UserPermission, UserRole, UserStatus, UserStudentEducationForm, UserStudentStatus } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { ENV } from "@/shared/config/env";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";

const client = createClient(UserService, createAuthenticatedTransport(ENV.MDM));

export type StudentGroupMember = { userId: bigint; fullName: string; groupCode: string; recordBook: string };
export type CreateUserInput = { firstName: string; lastName: string; patronymic?: string; email: string; phone?: string; birthday?: { seconds: bigint; nanos: number } };
export type UpdateUserInput = CreateUserInput & { id: bigint; status: UserStatus };
export type StudentUpsertInput = { id?: bigint; userId: bigint; group: string; recordBook: string; status: UserStudentStatus; educationForm: UserStudentEducationForm; education?: StudentEducationRecord[] };
export type EmployeeUpsertInput = { userId: bigint; positionId: bigint; status: UserEmployeeStatus };
export type DormitoryUpsertInput = { userId: bigint; building?: UserDormitoryBuilding; room?: string; isResident: boolean };

export async function fetchUserById(id: bigint): Promise<User> {
  const response = await client.userFetchByID({ id });
  if (!response.user) throw new Error("MDM не вернул пользователя");
  return response.user;
}
export async function fetchFullUserById(id: bigint): Promise<UserFull> {
  const response = await client.userFullFetchByID({ id });
  if (!response.userFull) throw new Error("MDM не вернул полный профиль пользователя");
  return response.userFull;
}
export async function fetchUsers(): Promise<User[]> { return (await client.userFetch({})).users; }
export async function searchStudentProfiles(query: string, facultyCode = 0, studentGroup = "") {
  const response = await client.studentDirectorySearch({ query, limit: 100, facultyCode, studentGroup });
  return { students: response.students, faculties: response.faculties.map(({ code, name }) => ({ code, name })), groups: response.groups };
}
export async function listStudentGroups(facultyCode: number, course: number): Promise<string[]> {
  return (await client.studentGroupsList({ faculty: facultyCode, course })).groups;
}
export async function listStudentGroupMembers(facultyCode: number, course: number, groupCodes: string[] = []): Promise<StudentGroupMember[]> {
  return (await client.studentGroupMembersList({ faculty: facultyCode, course, groupCodes })).students.map(({ userId, fullName, groupCode, recordBook }) => ({ userId, fullName, groupCode, recordBook }));
}
export async function createUser(input: CreateUserInput): Promise<User> {
  const response = await client.userCreate(input);
  if (!response.user) throw new Error("MDM не вернул созданный профиль");
  return response.user;
}
export async function updateUser(input: UpdateUserInput): Promise<User> {
  const response = await client.userUpdate(input);
  if (!response.user) throw new Error("MDM не вернул обновлённый профиль");
  return response.user;
}
export async function setUserRoles(id: bigint, roles: UserRole[]): Promise<User> {
  const response = await client.userRolesSet({ id, roles });
  if (!response.user) throw new Error("MDM не вернул профиль с назначенной ролью");
  return response.user;
}
export async function setUserPermissions(id: bigint, permissions: UserPermission[]): Promise<User> {
  const response = await client.userPermissionsSet({ id, permissions });
  if (!response.user) throw new Error("MDM не вернул профиль с назначенными доступами");
  return response.user;
}
export async function fetchPermissionGroups(): Promise<PermissionGroup[]> { return (await client.permissionGroupsFetch({})).groups; }
export async function savePermissionGroup(input: { id?: bigint; name: string; description: string; permissions: UserPermission[] }): Promise<PermissionGroup> {
  const response = await client.permissionGroupSave({ ...input, id: input.id ?? 0n });
  if (!response.group) throw new Error("MDM не вернул группу доступов");
  return response.group;
}
export async function deletePermissionGroup(id: bigint): Promise<void> { await client.permissionGroupDelete({ id }); }
export async function setUserPermissionGroups(userId: bigint, groupIds: bigint[], clearDirectPermissions = false): Promise<User> {
  const response = await client.userPermissionGroupsSet({ userId, groupIds, clearDirectPermissions });
  if (!response.user) throw new Error("MDM не вернул пользователя с назначенными группами");
  return response.user;
}
export async function upsertStudent(input: StudentUpsertInput): Promise<Student> {
  const response = await client.studentUpsert({ ...input, education: input.education ?? [], id: input.id ?? 0n });
  if (!response.student) throw new Error("MDM не вернул профиль студента");
  return response.student;
}
export async function fetchStudentsByUserId(userId: bigint): Promise<Student[]> { return (await client.studentFetchByUserID({ userId })).students; }
export async function upsertEmployee(input: EmployeeUpsertInput): Promise<Employee> {
  const response = await client.employeeUpsert(input);
  if (!response.employee) throw new Error("MDM не вернул профиль сотрудника");
  return response.employee;
}
export async function fetchEmployeeOrganization() { return (await client.employeeOrganizationFetch({})).departments; }
export async function saveEmployeeDepartment(input:{id?:bigint;name:string}) { return (await client.employeeDepartmentSave({id:input.id??0n,name:input.name})).department; }
export async function saveEmployeeSector(input:{id?:bigint;departmentId:bigint;name:string}) { return (await client.employeeSectorSave({id:input.id??0n,departmentId:input.departmentId,name:input.name})).sector; }
export async function saveEmployeePosition(input:{id?:bigint;sectorId:bigint;name:string}) { return (await client.employeePositionSave({id:input.id??0n,sectorId:input.sectorId,name:input.name})).position; }
export async function upsertDormitory(input: DormitoryUpsertInput): Promise<Dormitory | undefined> {
  const response = await client.dormitoryUpsert({ ...input, building: input.building ?? UserDormitoryBuilding.USER_DORMITORY_BUILDING_UNSPECIFIED, room: input.room ?? "" });
  return response.dormitory;
}
