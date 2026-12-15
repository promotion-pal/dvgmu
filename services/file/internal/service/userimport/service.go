package userimport

import (
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"dvgmu/file/internal/domain/models"
	"dvgmu/file/internal/service/tableparse"
	"dvgmu/file/internal/utils/tableparser"
	"fesmu/contract/mdm/entity"
	mdmenum "fesmu/contract/mdm/enum"
	mdmpb "fesmu/contract/mdm/service"
	"google.golang.org/protobuf/types/known/timestamppb"
)

const (
	KindStudents  = 1
	KindEmployees = 2
)

var recordBookPattern = regexp.MustCompile(`^[0-9]{7}$`)

type MDM interface {
	UserSearch(context.Context, string) ([]*entity.User, error)
	UserCreate(context.Context, int64, *mdmpb.UserCreateRequest) (*entity.User, error)
	StudentFetchByRecordBook(context.Context, string) ([]*entity.Student, error)
	StudentUpsert(context.Context, int64, *mdmpb.StudentUpsertRequest) (*entity.Student, error)
	EmployeeUpsert(context.Context, int64, *mdmpb.EmployeeUpsertRequest) (*entity.Employee, error)
}

type SourceFileSaver interface {
	SaveImportSource(context.Context, int64, string, []byte) (*models.File, error)
}

type Request struct {
	FileName  string
	Content   []byte
	SheetName string
	FirstRow  int
	Kind      int
	Fields    []tableparser.FieldMapping
}

type RowResult struct {
	RowNumber int
	Success   bool
	UserID    int64
	Message   string
}

type Result struct {
	CreatedCount int
	FailedCount  int
	Rows         []RowResult
	SourceFile   *models.File
}

type Service struct {
	parser *tableparse.Service
	mdm    MDM
	saver  SourceFileSaver
}

func New(parser *tableparse.Service, mdm MDM, saver SourceFileSaver) *Service {
	return &Service{parser: parser, mdm: mdm, saver: saver}
}

type candidate struct {
	rowNumber int
	user      *mdmpb.UserCreateRequest
	student   *mdmpb.StudentUpsertRequest
	employee  *mdmpb.EmployeeUpsertRequest
	identity  string
}

func (s *Service) Import(ctx context.Context, actorID int64, request Request) (*Result, error) {
	if actorID <= 0 {
		return nil, fmt.Errorf("authenticated administrator is required")
	}
	if request.Kind != KindStudents && request.Kind != KindEmployees {
		return nil, fmt.Errorf("unsupported user import kind")
	}
	allowed := fieldsFor(request.Kind)
	for _, field := range request.Fields {
		if _, ok := allowed[strings.ToLower(strings.TrimSpace(field.Field))]; !ok {
			return nil, fmt.Errorf("field %q is not allowed for this import", field.Field)
		}
	}
	for i := range request.Fields {
		request.Fields[i].Field = strings.ToLower(strings.TrimSpace(request.Fields[i].Field))
	}
	if err := requireMappings(request.Fields, allowed); err != nil {
		return nil, err
	}
	parsed, err := s.parser.Parse(request.FileName, request.Content, request.SheetName, request.FirstRow, request.Fields)
	if err != nil {
		return nil, err
	}
	if len(parsed.Rows) == 0 {
		return nil, fmt.Errorf("the table contains no non-empty data rows")
	}

	candidates := make([]candidate, 0, len(parsed.Rows))
	seen := make(map[string]int, len(parsed.Rows))
	preflight := &Result{Rows: make([]RowResult, 0, len(parsed.Rows))}
	for _, row := range parsed.Rows {
		item, identity, parseErr := prepareCandidate(request.Kind, row.Number, row.Values)
		if parseErr != nil {
			preflight.Rows = append(preflight.Rows, RowResult{RowNumber: row.Number, Message: parseErr.Error()})
			preflight.FailedCount++
			continue
		}
		if previous, exists := seen[identity]; exists {
			preflight.Rows = append(preflight.Rows, RowResult{RowNumber: row.Number, Message: fmt.Sprintf("duplicate identity in rows %d and %d", previous, row.Number)})
			preflight.FailedCount++
			continue
		}
		seen[identity] = row.Number
		item.identity = identity
		candidates = append(candidates, item)
	}
	if preflight.FailedCount > 0 {
		return preflight, nil
	}

	if err := s.checkExisting(ctx, request.Kind, candidates, preflight); err != nil {
		return nil, err
	}
	if preflight.FailedCount > 0 {
		return preflight, nil
	}
	if s.saver == nil {
		return nil, fmt.Errorf("import source storage is not configured")
	}
	sourceFile, err := s.saver.SaveImportSource(ctx, actorID, request.FileName, request.Content)
	if err != nil {
		return nil, fmt.Errorf("save validated import source: %w", err)
	}

	result := &Result{Rows: make([]RowResult, 0, len(candidates)), SourceFile: sourceFile}
	for _, item := range candidates {
		user, createErr := s.mdm.UserCreate(ctx, actorID, item.user)
		if createErr != nil {
			result.Rows = append(result.Rows, RowResult{RowNumber: item.rowNumber, Message: "user creation failed: " + createErr.Error()})
			result.FailedCount++
			continue
		}
		if user == nil || user.GetId() <= 0 {
			result.Rows = append(result.Rows, RowResult{RowNumber: item.rowNumber, Message: "MDM returned no user ID"})
			result.FailedCount++
			continue
		}

		var profileErr error
		if item.student != nil {
			item.student.UserId = user.GetId()
			_, profileErr = s.mdm.StudentUpsert(ctx, actorID, item.student)
		} else {
			item.employee.UserId = user.GetId()
			_, profileErr = s.mdm.EmployeeUpsert(ctx, actorID, item.employee)
		}
		if profileErr != nil {
			result.Rows = append(result.Rows, RowResult{RowNumber: item.rowNumber, UserID: user.GetId(), Message: "user was created, but the profile could not be saved: " + profileErr.Error()})
			result.FailedCount++
			continue
		}
		result.Rows = append(result.Rows, RowResult{RowNumber: item.rowNumber, Success: true, UserID: user.GetId()})
		result.CreatedCount++
	}
	return result, nil
}

func fieldsFor(kind int) map[string]bool {
	fields := map[string]bool{
		"first_name": true, "last_name": true, "patronymic": true,
		"email": true, "phone": true, "birthday": true,
	}
	if kind == KindStudents {
		fields["record_book"] = true
		fields["group"] = true
		fields["status"] = true
		fields["education_form"] = true
	} else {
		fields["position_id"] = true
		fields["status"] = true
	}
	return fields
}

func requireMappings(fields []tableparser.FieldMapping, allowed map[string]bool) error {
	provided := make(map[string]bool, len(fields))
	for _, field := range fields {
		key := strings.ToLower(strings.TrimSpace(field.Field))
		if _, exists := provided[key]; exists {
			return fmt.Errorf("duplicate field mapping %q", field.Field)
		}
		provided[key] = true
	}
	required := []string{"first_name", "last_name"}
	if allowed["record_book"] {
		required = append(required, "record_book", "group", "status", "education_form")
	} else {
		required = append(required, "email", "position_id", "status")
	}
	for _, field := range required {
		if !provided[field] {
			return fmt.Errorf("required field mapping %q is missing", field)
		}
	}
	return nil
}

func prepareCandidate(kind, rowNumber int, values map[string]string) (candidate, string, error) {
	value := func(key string) string { return strings.TrimSpace(values[key]) }
	firstName, lastName := value("first_name"), value("last_name")
	if firstName == "" || lastName == "" {
		return candidate{}, "", fmt.Errorf("first_name and last_name are required")
	}
	user := &mdmpb.UserCreateRequest{FirstName: firstName, LastName: lastName}
	if patronymic := value("patronymic"); patronymic != "" {
		user.Patronymic = &patronymic
	}
	if email := value("email"); email != "" {
		user.Email = email
	}
	if phone := value("phone"); phone != "" {
		user.Phone = &phone
	}
	if birthday := value("birthday"); birthday != "" {
		date, err := parseDate(birthday)
		if err != nil {
			return candidate{}, "", fmt.Errorf("invalid birthday")
		}
		user.Birthday = timestamppb.New(date)
	}

	item := candidate{rowNumber: rowNumber, user: user}
	if kind == KindStudents {
		recordBook := value("record_book")
		group := value("group")
		if !recordBookPattern.MatchString(recordBook) || group == "" {
			return candidate{}, "", fmt.Errorf("record_book must contain 7 digits and group is required")
		}
		status, err := studentStatus(value("status"))
		if err != nil {
			return candidate{}, "", err
		}
		form, err := educationForm(value("education_form"))
		if err != nil {
			return candidate{}, "", err
		}
		item.student = &mdmpb.StudentUpsertRequest{
			Group: group, RecordBook: recordBook, Status: status, EducationForm: form,
		}
		return item, "student:" + recordBook, nil
	}
	if user.Email == "" {
		return candidate{}, "", fmt.Errorf("email is required for employee imports")
	}
	positionID, err := strconv.ParseInt(value("position_id"), 10, 64)
	if err != nil || positionID <= 0 {
		return candidate{}, "", fmt.Errorf("position_id must be a positive number")
	}
	status, err := employeeStatus(value("status"))
	if err != nil {
		return candidate{}, "", err
	}
	item.employee = &mdmpb.EmployeeUpsertRequest{PositionId: positionID, Status: status}
	return item, "employee:" + strings.ToLower(user.Email), nil
}

func (s *Service) checkExisting(ctx context.Context, kind int, candidates []candidate, result *Result) error {
	for _, item := range candidates {
		if kind == KindStudents {
			students, err := s.mdm.StudentFetchByRecordBook(ctx, item.student.GetRecordBook())
			if err != nil {
				return fmt.Errorf("check existing student record books: %w", err)
			}
			if len(students) > 0 {
				result.Rows = append(result.Rows, RowResult{RowNumber: item.rowNumber, Message: "record_book already exists in MDM"})
				result.FailedCount++
			}
			continue
		}
		users, err := s.mdm.UserSearch(ctx, item.user.GetEmail())
		if err != nil {
			return fmt.Errorf("check existing employee email: %w", err)
		}
		for _, user := range users {
			if strings.EqualFold(strings.TrimSpace(user.GetEmail()), item.user.GetEmail()) {
				result.Rows = append(result.Rows, RowResult{RowNumber: item.rowNumber, Message: "email already exists in MDM"})
				result.FailedCount++
				break
			}
		}
	}
	return nil
}

func parseDate(value string) (time.Time, error) {
	for _, layout := range []string{"02.01.2006", "2.1.2006", "2006-01-02", "02/01/2006"} {
		if date, err := time.Parse(layout, value); err == nil {
			return date, nil
		}
	}
	return time.Time{}, fmt.Errorf("invalid date")
}

func studentStatus(value string) (mdmenum.UserStudentStatus, error) {
	value = normalize(value)
	statuses := map[string]mdmenum.UserStudentStatus{
		"1": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING, "учится": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING, "обучается": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_STUDYING,
		"2": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_EXPELLED, "отчислен": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_EXPELLED, "отчислена": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_EXPELLED,
		"3": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_ACADEMIC_LEAVE, "академический отпуск": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_ACADEMIC_LEAVE, "в академическом отпуске": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_ACADEMIC_LEAVE,
		"4": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_RESTORED, "восстановлен": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_RESTORED, "восстановлена": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_RESTORED,
		"5": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_GRADUATED, "выпустился": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_GRADUATED, "выпущен": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_GRADUATED,
		"6": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_TRANSFERRED, "переведен": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_TRANSFERRED, "переведён": mdmenum.UserStudentStatus_USER_STUDENT_STATUS_TRANSFERRED,
	}
	status, ok := statuses[value]
	if !ok {
		return 0, fmt.Errorf("unrecognized student status")
	}
	return status, nil
}

func educationForm(value string) (mdmenum.UserStudentEducationForm, error) {
	value = normalize(value)
	forms := map[string]mdmenum.UserStudentEducationForm{
		"1": mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_BUDGET, "бюджет": mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_BUDGET, "бюджетное": mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_BUDGET,
		"2": mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_TARGET, "целевое": mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_TARGET, "цп": mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_TARGET,
		"3": mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_CONTRACT, "договор": mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_CONTRACT, "платное": mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_CONTRACT,
		"4": mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_SPECIAL_QUOTA, "специальная квота": mdmenum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_SPECIAL_QUOTA,
	}
	form, ok := forms[value]
	if !ok {
		return 0, fmt.Errorf("unrecognized education_form")
	}
	return form, nil
}

func employeeStatus(value string) (mdmenum.UserEmployeeStatus, error) {
	value = normalize(value)
	statuses := map[string]mdmenum.UserEmployeeStatus{
		"1": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_AVAILABLE, "работает": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_AVAILABLE, "на связи": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_AVAILABLE,
		"2": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_VACATION, "отпуск": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_VACATION, "в отпуске": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_VACATION,
		"3": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_SICK_LEAVE, "больничный": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_SICK_LEAVE, "на больничном": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_SICK_LEAVE,
		"4": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_PARENTAL_LEAVE, "декрет": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_PARENTAL_LEAVE,
		"5": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_OUT_OF_OFFICE, "отгул": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_OUT_OF_OFFICE,
		"6": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_BUSINESS_TRIP, "командировка": mdmenum.UserEmployeeStatus_USER_PRESENCE_STATUS_BUSINESS_TRIP,
	}
	status, ok := statuses[value]
	if !ok {
		return 0, fmt.Errorf("unrecognized employee status")
	}
	return status, nil
}

func normalize(value string) string {
	return strings.Join(strings.Fields(strings.ToLower(strings.TrimSpace(value))), " ")
}
