package models

import (
	"dvgmu/mdm/internal/utils"
	"fesmu/contract/mdm/entity"
	"fesmu/contract/mdm/enum"
	"fmt"
	"strings"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"
)

type Student struct {
	ID     int64 `gorm:"primaryKey;autoIncrement"`
	UserID int64 `gorm:"not null;index;uniqueIndex:idx_students_user_group_record_book"`

	Group      string `gorm:"size:255;uniqueIndex:idx_students_user_group_record_book"`
	RecordBook string `gorm:"size:255;uniqueIndex:idx_students_user_group_record_book"`

	Status         enum.UserStudentStatus        `gorm:"not null"`
	EducationForm  enum.UserStudentEducationForm `gorm:"not null"`
	CourseOverride *int16                        `gorm:"column:course_override"`
	Education      []StudentEducationRecord      `gorm:"serializer:json;type:jsonb;not null;default:'[]'"`

	User User `gorm:"foreignKey:UserID"`

	CreatedAt time.Time
	UpdatedAt time.Time
}

// CanonicalGroupCode adds the faculty prefix to legacy three-digit group codes
// when the record book provides a valid faculty code. Five-digit group codes
// and nonstandard values are returned unchanged.
func (s *Student) CanonicalGroupCode() string {
	group := strings.TrimSpace(s.Group)
	if len(group) != 3 {
		return group
	}
	for _, char := range group {
		if char < '0' || char > '9' {
			return group
		}
	}
	facultyCode, _, err := s.ParseRecordBookCode()
	if err != nil {
		return group
	}
	if _, err := FacultyName(facultyCode); err != nil {
		return group
	}
	return fmt.Sprintf("%02d%s", facultyCode, group)
}

func (s *Student) ToProto() *entity.Student {
	faculty, _ := s.ParseFaculty()
	_, admissionYear, _ := s.ParseRecordBookCode()
	course, _ := s.ParseCourse()
	dean, _ := s.ParseDeanFaculty()
	facultyCode, _, _ := s.ParseRecordBookCode()
	education := make([]*entity.StudentEducationRecord, 0, len(s.Education))
	for _, record := range s.Education {
		education = append(education, record.ToProto())
	}
	return &entity.Student{
		Id:            s.ID,
		UserId:        s.UserID,
		Group:         s.CanonicalGroupCode(),
		RecordBook:    s.RecordBook,
		Status:        s.Status,
		EducationForm: s.EducationForm,
		Faculty:       faculty,
		AdmissionYear: int32(admissionYear),
		Course:        enum.UserStudentCourse(course),
		Dean:          dean,
		FacultyCode:   enum.UserStudentFaculty(facultyCode),
		Education:     education,
		CreatedAt:     timestamppb.New(s.CreatedAt),
		UpdatedAt:     timestamppb.New(s.UpdatedAt),
	}
}

type StudentEducationRecord struct {
	Subject       string                           `json:"subject"`
	Teacher       string                           `json:"teacher"`
	Semester      string                           `json:"semester"`
	LessonDate    time.Time                        `json:"lesson_date"`
	Grade         int32                            `json:"grade"`
	Attendance    enum.UserStudentAttendanceStatus `json:"attendance"`
	AbsenceReason enum.UserStudentAbsenceReason    `json:"absence_reason"`
	Note          string                           `json:"note"`
}

func (r StudentEducationRecord) ToProto() *entity.StudentEducationRecord {
	return &entity.StudentEducationRecord{
		Subject: r.Subject, Teacher: r.Teacher, Semester: r.Semester,
		LessonDate: timestamppb.New(r.LessonDate), Grade: r.Grade,
		Attendance: r.Attendance, AbsenceReason: r.AbsenceReason, Note: r.Note,
	}
}

type StudentCreateParams struct {
	UserID int64

	Group      string
	RecordBook string

	Status        enum.UserStudentStatus
	EducationForm enum.UserStudentEducationForm
}

func NewStudent(params StudentCreateParams) (*Student, error) {
	if params.UserID == 0 {
		return nil, utils.ErrUserIDRequired
	}

	now := time.Now()
	return &Student{
		UserID:        params.UserID,
		Group:         params.Group,
		RecordBook:    params.RecordBook,
		Status:        params.Status,
		EducationForm: params.EducationForm,
		CreatedAt:     now,
		UpdatedAt:     now,
	}, nil
}

// Ниже — производные от RecordBook/EducationForm значения (факультет, курс,
// декан и т.п.). Они намеренно не хранятся отдельными колонками: номер
// зачётки — источник истины, а отдельные поля рано или поздно разойдутся
// с ним при правках. Разбираем на лету.

// ParseRecordBookCode разбирает 7-значный номер зачётной книжки вида
// FFYYNNN, где FF — код факультета, YY — год поступления, NNN — порядковый
// номер.
func (s *Student) ParseRecordBookCode() (facultyCode, admissionYear int, err error) {
	digits := strings.TrimSpace(s.RecordBook)
	if len(digits) != 7 {
		return 0, 0, fmt.Errorf("неверный формат номера зачётки: должно быть 7 цифр, получено %d", len(digits))
	}
	for _, ch := range digits {
		if ch < '0' || ch > '9' {
			return 0, 0, fmt.Errorf("неверный формат номера зачётки: содержит не цифры")
		}
	}

	var num int
	if _, err := fmt.Sscanf(digits, "%d", &num); err != nil {
		return 0, 0, fmt.Errorf("не удалось разобрать номер зачётки: %w", err)
	}

	facultyCode = num / 100000
	yearCode := (num % 100000) / 1000
	admissionYear = 2000 + yearCode

	return facultyCode, admissionYear, nil
}

func (s *Student) ParseFaculty() (string, error) {
	facultyCode, _, err := s.ParseRecordBookCode()
	if err != nil {
		return "", err
	}

	return FacultyName(facultyCode)
}

type Faculty struct {
	Code enum.UserStudentFaculty
	Name string
}

var facultyDirectory = []Faculty{
	{Code: enum.UserStudentFaculty_USER_STUDENT_FACULTY_MEDICAL, Name: "Лечебный факультет · 31.05.01 Лечебное дело"},
	{Code: enum.UserStudentFaculty_USER_STUDENT_FACULTY_MEDICAL_BIOCHEMISTRY, Name: "Факультет фармации и биомедицины · 30.05.01 Медицинская биохимия"},
	{Code: enum.UserStudentFaculty_USER_STUDENT_FACULTY_PEDIATRIC, Name: "Педиатрический факультет · 31.05.02 Педиатрия"},
	{Code: enum.UserStudentFaculty_USER_STUDENT_FACULTY_DENTISTRY, Name: "Стоматологический факультет · 31.05.03 Стоматология"},
	{Code: enum.UserStudentFaculty_USER_STUDENT_FACULTY_PHARMACY, Name: "Фармацевтический факультет · 33.05.01 Фармация"},
	{Code: enum.UserStudentFaculty_USER_STUDENT_FACULTY_CLINICAL_PSYCHOLOGY, Name: "Медико-гуманитарный факультет · 37.05.01 Клиническая психология"},
	{Code: enum.UserStudentFaculty_USER_STUDENT_FACULTY_SOCIAL_WORK_FULL_TIME, Name: "Медико-гуманитарный факультет · 39.03.02 Социальная работа (очное)"},
	{Code: enum.UserStudentFaculty_USER_STUDENT_FACULTY_SOCIAL_WORK_DISTANCE, Name: "Медико-гуманитарный факультет · 39.03.02 Социальная работа (заочное)"},
	{Code: enum.UserStudentFaculty_USER_STUDENT_FACULTY_COLLEGE_PHARMACY, Name: "Медико-фармацевтический колледж · 33.02.01 Фармация"},
	{Code: enum.UserStudentFaculty_USER_STUDENT_FACULTY_COLLEGE_PREVENTIVE_DENTISTRY, Name: "Медико-фармацевтический колледж · 31.02.06 Стоматология профилактическая"},
	{Code: enum.UserStudentFaculty_USER_STUDENT_FACULTY_COLLEGE_ORTHOPEDIC_DENTISTRY, Name: "Медико-фармацевтический колледж · 31.02.05 Стоматология ортопедическая"},
	{Code: enum.UserStudentFaculty_USER_STUDENT_FACULTY_MGF, Name: "Медико-гуманитарный факультет · 34.03.02 Сестринское дело (очно-заочное)"},
}

// FacultyDirectory returns the complete faculty catalog used by record-book codes.
func FacultyDirectory() []Faculty {
	return append([]Faculty(nil), facultyDirectory...)
}

// FacultyName resolves a record-book faculty code using the shared catalog.
func FacultyName(facultyCode int) (string, error) {
	for _, faculty := range facultyDirectory {
		if int32(faculty.Code) == int32(facultyCode) {
			return faculty.Name, nil
		}
	}
	return "", fmt.Errorf("неизвестный код факультета: %d", facultyCode)
}

func (s *Student) ParseFacultyAdjective() (string, error) {
	facultyCode, _, err := s.ParseRecordBookCode()
	if err != nil {
		return "", err
	}

	switch facultyCode {
	case 10:
		return "Лечебного", nil
	case 11:
		return "Факультета фармации и биомедицины", nil
	case 20:
		return "Педиатрического ф.", nil
	case 30:
		return "Стоматологического ф.", nil
	case 40:
		return "Фармацевтического ф.", nil
	case 55, 56, 57, 71:
		return "Медико-гуманитарного ф.", nil
	case 60, 62, 64:
		return "Медико-фармацевтического колледжа", nil
	default:
		return "", fmt.Errorf("неизвестный код факультета: %d", facultyCode)
	}
}

func (s *Student) ParseEducationForm() (string, error) {
	switch s.EducationForm {
	case enum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_BUDGET:
		return "Бюджет", nil
	case enum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_TARGET:
		return "Целевое", nil
	case enum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_CONTRACT:
		return "Контракт", nil
	case enum.UserStudentEducationForm_USER_STUDENT_EDUCATION_FORM_SPECIAL_QUOTA:
		return "Специальная квота", nil
	default:
		return "", fmt.Errorf("неизвестная форма обучения: %d", s.EducationForm)
	}
}

func (s *Student) ParseDeanFaculty() (string, error) {
	facultyCode, _, err := s.ParseRecordBookCode()
	if err != nil {
		return "", err
	}

	switch facultyCode {
	case 10:
		return "Власюк И. В.", nil
	case 20:
		return "Каплиева О. В.", nil
	case 30:
		return "Юркевич А. В.", nil
	case 40:
		return "Слободенюк Е. В.", nil
	case 55, 56, 57, 71:
		return "Витько Е. В.", nil
	default:
		return "", fmt.Errorf("неизвестный код факультета: %d", facultyCode)
	}
}

func (s *Student) ParseCourse() (int, error) {
	if s.CourseOverride != nil {
		course := int(*s.CourseOverride)
		if course < 1 || course > 6 {
			return 0, fmt.Errorf("неверный сохранённый курс: %d", course)
		}
		return course, nil
	}

	facultyCode, admissionYear, err := s.ParseRecordBookCode()
	if err != nil {
		return 0, err
	}

	course := time.Now().Year() - admissionYear + 1
	if course < 1 {
		course = 1
	}
	maxCourse := 6
	switch facultyCode {
	case 30:
		maxCourse = 5
	case 56, 71:
		maxCourse = 4
	case 57:
		maxCourse = 5
	case 60, 62, 64:
		maxCourse = 2
	}
	if course > maxCourse {
		course = maxCourse
	}

	return course, nil
}
