package campus

import (
	"cmp"
	"context"
	"errors"
	"slices"
	"strconv"
	"strings"

	"connectrpc.com/connect"

	"dvgmu/api/internal/auth"
	"dvgmu/api/internal/faculty"
	du "dvgmu/api/internal/modules/campus/dormitory/utils"
	"dvgmu/api/internal/modules/campus/identity"
	"dvgmu/api/internal/modules/campus/test/domain/models"
	tu "dvgmu/api/internal/modules/campus/test/utils"
	p "fesmu/contract/fesmu/campus/portal"
	e "fesmu/contract/mdm/entity"
	en "fesmu/contract/mdm/enum"
	mdm "fesmu/contract/mdm/service"
)

var denied = connect.NewError(connect.CodePermissionDenied, errors.New("нет доступа"))

func can(ctx context.Context, rights ...string) bool {
	u, ok := auth.UserFromContext(ctx)
	if !ok {
		return false
	}
	for _, r := range rights {
		if u.HasPermission(r) {
			return true
		}
	}
	return false
}

func (m *Module) MDMCheckPermission(ctx context.Context, id int64, right en.UserPermission) error {
	actor, err := identity.ID(ctx)
	if err != nil || actor != id {
		return denied
	}
	u, _ := auth.UserFromContext(ctx)
	if u.HasRole(auth.RoleAdmin) {
		return nil
	}
	switch right {
	case en.UserPermission_USER_PERMISSION_DORMITORY_REGISTER:
		if can(ctx, "dormitory.register") {
			return nil
		}
		return du.ErrPermissionDenied
	case en.UserPermission_USER_PERMISSION_DORMITORY_VIEW:
		if can(ctx, "dormitory.view") {
			return nil
		}
		return du.ErrPermissionDenied
	case en.UserPermission_USER_PERMISSION_DORMITORY_EDIT:
		if can(ctx, "dormitory.edit") {
			return nil
		}
		return du.ErrPermissionDenied
	case en.UserPermission_USER_PERMISSION_TEST_MANAGE:
		if can(ctx, "test.manage") {
			return nil
		}
	case en.UserPermission_USER_PERMISSION_DORMITORY_MANAGE:
		if can(ctx, "dormitory.manage") {
			return nil
		}
		return du.ErrPermissionDenied
	case en.UserPermission_USER_PERMISSION_TEST_CURRENT_MANAGE:
		if can(ctx, "test.current_manage") {
			return nil
		}
	case en.UserPermission_USER_PERMISSION_TEST_EXAM_MANAGE:
		if can(ctx, "test.exam_manage") {
			return nil
		}
	case en.UserPermission_USER_PERMISSION_TEST_RESULTS_APPROVE:
		if can(ctx, "test.results_approve") {
			return nil
		}
	}
	return tu.ErrPermissionDenied
}

func (m *Module) MDMTeachingSectorIDs(ctx context.Context, id int64) ([]int64, error) {
	var ids []int64
	for _, d := range identity.Profile(ctx).GetDepartments() {
		if strings.HasPrefix(d.String(), "USER_EMPLOYEE_DEPARTMENT_KAFEDRA_") {
			ids = append(ids, int64(d))
		}
	}
	if len(ids) == 0 {
		return nil, tu.ErrPermissionDenied
	}
	return ids, nil
}

func person(u *e.User) *e.User {
	return &e.User{Id: u.GetId(), Uuid: u.GetUuid(), LastName: u.GetLastName(), FirstName: u.GetFirstName(), Patronymic: u.Patronymic}
}

func name(u *e.User) string {
	return strings.TrimSpace(u.LastName + " " + u.FirstName + " " + u.GetPatronymic())
}

func activeStudent(s *e.Student) bool {
	return s.GetStatus() == en.UserStudentStatus_USER_STUDENT_STATUS_STUDYING || s.GetStatus() == en.UserStudentStatus_USER_STUDENT_STATUS_RESTORED
}

func activeRank(s *e.Student) int {
	if activeStudent(s) {
		return 1
	}
	return 0
}

func student(s *e.Student) *e.Student {
	if s == nil {
		return nil
	}
	book := strings.TrimSpace(s.RecordBook)
	f := faculty.ProgramFromRecordBook(book)
	var year int
	if len(book) == 7 && strings.Trim(book, "0123456789") == "" {
		if n, err := strconv.Atoi(book); err == nil {
			year = 2000 + n/1000%100
		}
	}
	course := s.Course
	if course == 0 {
		course = en.UserStudentCourse(faculty.Course(s.Group))
	}
	if s.FacultyCode != 0 {
		f = int32(s.FacultyCode)
	}
	if s.AdmissionYear > 0 {
		year = int(s.AdmissionYear)
	}
	label := faculty.Label(f)
	if label == "" {
		label = s.Faculty
	}
	return &e.Student{Id: s.Id, UserId: s.UserId, Group: strings.TrimSpace(s.Group), RecordBook: book, Status: s.Status, EducationForm: s.EducationForm, FacultyCode: en.UserStudentFaculty(f), Faculty: label, Course: course, AdmissionYear: int32(year)}
}

func (m *Module) profile(ctx context.Context, id int64) (*e.UserFull, error) {
	r, err := m.mdm.UserFetchByID(ctx, connect.NewRequest(&mdm.UserFetchByIDRequest{Id: id}))
	if err != nil {
		return nil, err
	}
	f := r.Msg.GetProfile()
	if id <= 0 || f.GetUser().GetId() != id {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("нет пользователя"))
	}
	profile := &e.UserFull{User: person(f.User)}
	if activeStudent(f.Student) && f.Student.UserId == id {
		profile.Student = student(f.Student)
	}
	return profile, nil
}

func (m *Module) search(ctx context.Context, q *p.StudentsRequest) ([]*e.UserFull, error) {
	return m.enrollments(ctx, q, nil, "", nil)
}

func (m *Module) enrollments(ctx context.Context, q *p.StudentsRequest, owner *e.User, book string, residents map[int64]bool) ([]*e.UserFull, error) {
	r, err := m.mdm.StudentFetch(ctx, connect.NewRequest(&mdm.StudentFetchRequest{UserId: owner.GetId(), RecordBook: book}))
	if err != nil {
		return nil, err
	}
	var out []*e.UserFull
	query := strings.ToLower(strings.TrimSpace(q.Query))
	for _, v := range r.Msg.Students {
		if v.GetStudent().GetUserId() <= 0 || (!activeStudent(v.Student) && !residents[v.Student.UserId]) || v.Student.UserId != v.User.GetId() {
			continue
		}
		if owner != nil && (v.User.Id != owner.Id || v.User.Uuid != owner.Uuid) {
			continue
		}
		if book != "" && strings.TrimSpace(v.Student.RecordBook) != book {
			continue
		}
		s := student(v.Student)
		if q.Faculty != 0 && int32(s.FacultyCode) != q.Faculty || q.Course != 0 && int32(s.Course) != q.Course || len(q.Groups) > 0 && !slices.Contains(q.Groups, s.Group) {
			continue
		}
		u := person(v.User)
		if query == "" || strings.Contains(strings.ToLower(name(u)+" "+s.Group+" "+s.RecordBook), query) {
			out = append(out, &e.UserFull{User: u, Student: s})
		}
	}
	slices.SortFunc(out, func(a, b *e.UserFull) int {
		return cmp.Or(
			cmp.Compare(a.User.LastName, b.User.LastName),
			cmp.Compare(a.User.FirstName, b.User.FirstName),
			cmp.Compare(a.User.Id, b.User.Id),
			cmp.Compare(activeRank(b.Student), activeRank(a.Student)),
			cmp.Compare(b.Student.Id, a.Student.Id),
		)
	})
	return out, nil
}

func (m *Module) Students(ctx context.Context, r *connect.Request[p.StudentsRequest]) (*connect.Response[p.StudentsResponse], error) {
	if !can(ctx, "test.manage", "test.current_manage", "test.exam_manage", "test.results_approve") {
		return nil, denied
	}
	a, err := m.search(ctx, r.Msg)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&p.StudentsResponse{Students: a}), nil
}

func (m *Module) MDMStudentGroupMembersList(ctx context.Context, id int64, f, c int32, groups []string, kind string) ([]models.StudentGroupMember, error) {
	if !can(ctx, "test.manage", "test.current_manage", "test.exam_manage", "test.results_approve") {
		return nil, tu.ErrPermissionDenied
	}
	a, err := m.search(ctx, &p.StudentsRequest{Faculty: f, Course: c, Groups: groups})
	if err != nil {
		return nil, err
	}
	var out []models.StudentGroupMember
	seen := make(map[int64]bool)
	for _, v := range a {
		if seen[v.User.Id] {
			continue
		}
		seen[v.User.Id] = true
		out = append(out, models.StudentGroupMember{UserID: v.User.Id, FullName: name(v.User), GroupCode: v.Student.Group, RecordBook: v.Student.RecordBook})
	}
	return out, nil
}

func (m *Module) MDMStudentProfiles(ctx context.Context, id int64) ([]models.StudentProfile, error) {
	actor, err := identity.ID(ctx)
	if err != nil {
		return nil, err
	}
	if actor != id {
		return nil, tu.ErrPermissionDenied
	}
	rows, err := m.enrollments(ctx, &p.StudentsRequest{}, identity.Profile(ctx).User, "", nil)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, tu.ErrStudentProfileRequired
	}
	profiles := make([]models.StudentProfile, 0, len(rows))
	for _, row := range rows {
		profiles = append(profiles, studentDetails(row))
	}
	return profiles, nil
}

// A record book number never authenticates another student on the portal.
func (m *Module) MDMStudentProfileByRecordBook(ctx context.Context, book string) (models.StudentProfile, error) {
	if _, err := identity.ID(ctx); err != nil {
		return models.StudentProfile{}, err
	}
	return m.studentByBook(ctx, identity.Profile(ctx).User, book)
}

// Only the manager's assignment flow may look up another student's record.
func (m *Module) MDMTargetStudent(ctx context.Context, book string) (models.StudentProfile, error) {
	if !can(ctx, "test.manage", "test.current_manage", "test.exam_manage") {
		return models.StudentProfile{}, tu.ErrPermissionDenied
	}
	return m.studentByBook(ctx, nil, book)
}

func (m *Module) studentByBook(ctx context.Context, owner *e.User, book string) (models.StudentProfile, error) {
	row, err := m.enrollmentByBook(ctx, owner, book)
	if err != nil {
		return models.StudentProfile{}, err
	}
	if row == nil {
		return models.StudentProfile{}, tu.ErrStudentProfileRequired
	}
	return studentDetails(row), nil
}

func (m *Module) enrollmentByBook(ctx context.Context, owner *e.User, book string) (*e.UserFull, error) {
	book = strings.TrimSpace(book)
	if len(book) != 7 || strings.Trim(book, "0123456789") != "" {
		return nil, nil
	}
	matches, err := m.enrollments(ctx, &p.StudentsRequest{}, owner, book, nil)
	if err != nil || len(matches) != 1 {
		return nil, err
	}
	return matches[0], nil
}

func studentDetails(v *e.UserFull) models.StudentProfile {
	s := v.Student
	return models.StudentProfile{UserID: v.User.Id, FullName: name(v.User), RecordBook: s.RecordBook, GroupCode: s.Group, Faculty: s.Faculty, FacultyCode: int32(s.FacultyCode), Course: int32(s.Course), AdmissionYear: s.AdmissionYear, EducationForm: educationFormTitle(s.EducationForm)}
}

func educationFormTitle(form en.UserStudentEducationForm) string {
	switch form {
	case en.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_BUDGET:
		return "Бюджет"
	case en.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_TARGET:
		return "Целевое"
	case en.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_CONTRACT:
		return "Контракт"
	case en.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_SPECIAL_QUOTA:
		return "Специальная квота"
	default:
		return ""
	}
}
