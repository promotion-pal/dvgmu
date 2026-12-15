import type {
  UserStudentAbsenceReason,
  UserStudentAttendanceStatus,
  UserStudentFaculty,
} from "@fesmu/contract/mdm/enum/user.enum_pb";

export type Lesson = {
  subject: string;
  teacher: string;
  semester: string;
  date: Date;
  grade: number;
  attendance: UserStudentAttendanceStatus;
  reason: UserStudentAbsenceReason;
  note: string;
};

export type StudentRow = {
  id: string;
  name: string;
  group: string;
  facultyCode: UserStudentFaculty;
  faculty: string;
  recordBook: string;
  records: Lesson[];
};
