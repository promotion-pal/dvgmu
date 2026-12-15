import { activeResidentStudent } from "./dormitory.utils";
import { createClient } from "@connectrpc/connect";
import { DormitoryService } from "@fesmu/contract/fesmu/campus/dormitory/service/dormitory.service_pb";
import type { Timestamp } from "@bufbuild/protobuf/wkt";
import type { CalendarSlot } from "@fesmu/contract/fesmu/campus/dormitory/service/dormitory.service_pb";
import type { RegistrationView } from "@fesmu/contract/fesmu/campus/dormitory/service/dormitory.service_pb";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { connectTransport } from "@/shared/config/api";

const dormitoryClient = createClient(DormitoryService, connectTransport);

export function fetchRegistrations(
  input: {
    recordBook?: string;
    includeAll?: boolean;
    startDate?: Timestamp;
    endDate?: Timestamp;
  } = {},
): Promise<RegistrationView[]> {
  return dormitoryClient.registrationFetch(input).then((response) => response.registrations);
}

export function fetchDutyCalendar(): Promise<CalendarSlot[]> {
  return dormitoryClient.registrationCalendar({}).then((response) => response.slots);
}

export function createRegistration(dutyDate: Timestamp) {
  return dormitoryClient.registrationCreate({ dutyDate });
}

export function adminCreateRegistration(input: { userId: bigint; dutyDate: Timestamp }) {
  return dormitoryClient.registrationAdminCreate(input);
}

export function editRegistration(input: { id: bigint; dutyDate: Timestamp }) {
  return dormitoryClient.registrationEdit(input);
}

export function searchDormitoryUsers(query: string, includeFormerResidents = false): Promise<UserFull[]> {
  return dormitoryClient.userSearch({ query }).then(({ users }) =>
    includeFormerResidents ? users : users.filter(({ student }) => activeResidentStudent(student?.status)),
  );
}
