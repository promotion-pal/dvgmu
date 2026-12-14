import { createClient } from "@connectrpc/connect";
import { DormitoryService } from "@fesmu/contract/dormitory/service/dormitory.service_pb";
import type { Timestamp } from "@bufbuild/protobuf/wkt";
import type { CalendarSlot } from "@fesmu/contract/dormitory/service/dormitory.service_pb";
import type { RegistrationView } from "@fesmu/contract/dormitory/service/dormitory.service_pb";
import type { UserFull } from "@fesmu/contract/mdm/entity/user.entity_pb";
import { ENV } from "@/shared/config/env";
import { createAuthenticatedTransport } from "@/shared/lib/connect-transport";

const dormitoryClient = createClient(
  DormitoryService,
  createAuthenticatedTransport(ENV.DORMITORY),
);

export function fetchRegistrations(input: {
  recordBook?: string;
  includeAll?: boolean;
  startDate?: Timestamp;
  endDate?: Timestamp;
} = {}): Promise<RegistrationView[]> {
  return dormitoryClient.registrationFetch(input).then((response) => response.registrations);
}

export function fetchDutyCalendar(): Promise<CalendarSlot[]> {
  return dormitoryClient.registrationCalendar({}).then((response) => response.slots);
}

export function createRegistration(dutyDate: Timestamp) {
  return dormitoryClient.registrationCreate({ dutyDate });
}

export function adminCreateRegistration(input: {
  userId: bigint;
  dutyDate: Timestamp;
}) {
  return dormitoryClient.registrationAdminCreate(input);
}

export function editRegistration(input: { id: bigint; dutyDate: Timestamp }) {
  return dormitoryClient.registrationEdit(input);
}

export function searchDormitoryUsers(query: string): Promise<UserFull[]> {
  return dormitoryClient.userSearch({ query }).then((response) => response.users);
}
