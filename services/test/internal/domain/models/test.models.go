package models

import "time"

type Test struct {
	ID                      int64                  `gorm:"primaryKey"`
	OwnerUserID             int64                  `gorm:"not null;index"`
	Title                   string                 `gorm:"not null"`
	Subject                 string                 `gorm:"not null"`
	Discipline              string                 `gorm:"type:text;not null;default:'unspecified'"`
	FacultyCode             int32                  `gorm:"column:faculty_code;not null;default:0"`
	Course                  int32                  `gorm:"not null;default:0"`
	LegacyGroupCodes        []string               `gorm:"column:group_codes;serializer:json;type:jsonb;not null;default:'[]'"`
	TeachingSectorIDs       []int64                `gorm:"column:teaching_sector_ids;serializer:json;type:jsonb;not null;default:'[]'"`
	ExcellentFromPercent    int32                  `gorm:"not null;default:90"`
	GoodFromPercent         int32                  `gorm:"not null;default:80"`
	SatisfactoryFromPercent int32                  `gorm:"not null;default:70"`
	Type                    string                 `gorm:"column:test_type;size:16;not null"`
	Archived                bool                   `gorm:"not null;default:false"`
	VariantSourceTestID     int64                  `gorm:"column:variant_source_test_id;not null;default:0;index"`
	SessionVariantIDs       []int64                `gorm:"-" json:",omitempty"`
	SessionVariantTitles    []string               `gorm:"-" json:",omitempty"`
	SectionQuotas           []SectionQuestionQuota `gorm:"column:section_quotas;serializer:json;type:jsonb;not null;default:'[]'"`
	QuestionCount           int32                  `gorm:"->;-:migration"`
	Questions               []Question             `gorm:"foreignKey:TestID"`
	CreatedAt               time.Time              `gorm:"not null"`
	UpdatedAt               time.Time              `gorm:"not null"`
}

func (Test) TableName() string { return "tests" }

type Question struct {
	ID           int64       `gorm:"primaryKey"`
	TestID       int64       `gorm:"not null;index"`
	Position     int32       `gorm:"not null"`
	Prompt       string      `gorm:"not null"`
	Section      string      `gorm:"not null;default:''"`
	ImageFileIDs []int64     `gorm:"column:image_file_ids;serializer:json;type:jsonb;not null;default:'[]'"`
	Active       bool        `gorm:"column:is_active;not null;default:true"`
	Images       []TestImage `gorm:"-"`
	Options      []Option    `gorm:"foreignKey:QuestionID"`
}

type TestImage struct {
	FileID      int64
	OwnerUserID int64
	MIME        string
	Content     []byte
}

func (Question) TableName() string { return "test_questions" }

type Option struct {
	ID         int64  `gorm:"primaryKey"`
	QuestionID int64  `gorm:"not null;index"`
	Position   int32  `gorm:"not null"`
	Text       string `gorm:"not null"`
	IsCorrect  bool   `gorm:"not null;default:false"`
}

func (Option) TableName() string { return "test_options" }

type Session struct {
	ID                   int64                 `gorm:"primaryKey"`
	TestID               int64                 `gorm:"not null;index"`
	CreatedByUserID      int64                 `gorm:"not null"`
	Mode                 string                `gorm:"size:16;not null"`
	TargetScope          string                `gorm:"size:16;not null;default:'groups'"`
	DurationMinutes      int32                 `gorm:"not null;default:30"`
	QuestionCount        int32                 `gorm:"not null;default:0"`
	ShowResult           bool                  `gorm:"not null;default:true"`
	RandomPerStudent     bool                  `gorm:"column:random_per_student;not null;default:false"`
	ResultsApproved      bool                  `gorm:"not null;default:false"`
	StudentUserID        int64                 `gorm:"column:student_user_id"`
	StudentFullName      string                `gorm:"column:student_full_name"`
	StudentRecordBook    string                `gorm:"column:student_record_book"`
	StudentGroupCode     string                `gorm:"column:student_group_code"`
	StudentFaculty       string                `gorm:"column:student_faculty"`
	StudentFacultyCode   int32                 `gorm:"column:student_faculty_code"`
	StudentCourse        int32                 `gorm:"column:student_course"`
	StudentEducationForm string                `gorm:"column:student_education_form"`
	StudentAdmissionYear int32                 `gorm:"column:student_admission_year"`
	Status               string                `gorm:"size:16;not null"`
	Archived             bool                  `gorm:"not null;default:false"`
	TestSnapshotJSON     []byte                `gorm:"column:test_snapshot_json;type:jsonb;not null;default:'{}'"`
	CreatedAt            time.Time             `gorm:"not null"`
	OpensAt              *time.Time            `gorm:"column:opens_at"`
	ClosesAt             *time.Time            `gorm:"column:closes_at"`
	Test                 Test                  `gorm:"foreignKey:TestID"`
	Targets              []SessionGroup        `gorm:"foreignKey:SessionID"`
	Students             []SessionStudent      `gorm:"foreignKey:SessionID"`
	SectionQuotas        []SessionSectionQuota `gorm:"foreignKey:SessionID"`
}

type StudentProfile struct {
	UserID        int64
	FullName      string
	RecordBook    string
	GroupCode     string
	Faculty       string
	FacultyCode   int32
	Course        int32
	EducationForm string
	AdmissionYear int32
}

// StudentResultsPublished applies the session's visibility policy to completed attempts.
func (s Session) StudentResultsPublished() bool {
	if !s.ShowResult {
		return false
	}
	switch s.Test.Type {
	case "pre_exam":
		return true
	case "exam", "gia":
		return s.ResultsApproved
	default:
		return false
	}
}

func (Session) TableName() string { return "test_sessions" }

type SessionGroup struct {
	ID         int64  `gorm:"primaryKey"`
	SessionID  int64  `gorm:"not null;index"`
	GroupCode  string `gorm:"not null"`
	Faculty    string `gorm:"not null;default:''"`
	Specialty  string `gorm:"not null;default:''"`
	Discipline string `gorm:"not null;default:''"`
	Semester   string `gorm:"not null;default:''"`
}

func (SessionGroup) TableName() string { return "test_session_groups" }

type SessionStudent struct {
	ID            int64  `gorm:"primaryKey"`
	SessionID     int64  `gorm:"not null;uniqueIndex:idx_test_session_student_user"`
	UserID        int64  `gorm:"not null;uniqueIndex:idx_test_session_student_user"`
	FullName      string `gorm:"not null"`
	RecordBook    string `gorm:"size:7;not null"`
	GroupCode     string `gorm:"not null;default:''"`
	Faculty       string `gorm:"not null;default:''"`
	FacultyCode   int32  `gorm:"not null;default:0"`
	Course        int32  `gorm:"not null;default:0"`
	EducationForm string `gorm:"not null;default:''"`
	AdmissionYear int32  `gorm:"not null;default:0"`
}

func (SessionStudent) TableName() string { return "test_session_students" }

type SectionQuestionQuota struct {
	Section       string
	QuestionCount int32
}

type SessionSectionQuota struct {
	ID            int64  `gorm:"primaryKey"`
	SessionID     int64  `gorm:"not null;uniqueIndex:idx_test_session_section_quota"`
	Section       string `gorm:"not null;uniqueIndex:idx_test_session_section_quota"`
	QuestionCount int32  `gorm:"not null"`
}

func (SessionSectionQuota) TableName() string { return "test_session_section_quotas" }

type Attempt struct {
	ID              int64     `gorm:"primaryKey"`
	SessionID       int64     `gorm:"not null;uniqueIndex:idx_test_attempt_session_user"`
	UserID          int64     `gorm:"not null;uniqueIndex:idx_test_attempt_session_user"`
	GroupCode       string    `gorm:"not null"`
	DurationMinutes int32     `gorm:"not null;default:30"`
	Status          string    `gorm:"size:16;not null"`
	StartedAt       time.Time `gorm:"not null"`
	RulesAcceptedAt time.Time `gorm:"column:rules_accepted_at;not null"`
	CompletedAt     *time.Time
	CorrectCount    int32    `gorm:"not null;default:0"`
	TotalCount      int32    `gorm:"not null;default:0"`
	ScorePercent    float64  `gorm:"type:numeric(5,2);not null;default:0"`
	QuestionIDs     []int64  `gorm:"column:question_ids;serializer:json;type:jsonb;not null;default:'[]'"`
	Session         Session  `gorm:"foreignKey:SessionID"`
	Answers         []Answer `gorm:"foreignKey:AttemptID"`
}

func (Attempt) TableName() string { return "test_attempts" }

type Answer struct {
	ID         int64     `gorm:"primaryKey"`
	AttemptID  int64     `gorm:"not null;uniqueIndex:idx_test_answer_attempt_question_option"`
	QuestionID int64     `gorm:"not null;uniqueIndex:idx_test_answer_attempt_question_option"`
	OptionID   int64     `gorm:"not null;uniqueIndex:idx_test_answer_attempt_question_option"`
	CreatedAt  time.Time `gorm:"not null"`
}

func (Answer) TableName() string { return "test_answers" }

type StudentSession struct {
	Session Session
	Attempt *Attempt
}

type SessionStatistics struct {
	Session  Session
	Attempts []Attempt
}

type StudentGroupMember struct {
	UserID     int64
	FullName   string
	GroupCode  string
	RecordBook string
}
