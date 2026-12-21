package models

import (
	"slices"
	"time"

	"gorm.io/gorm"

	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
)

type Term struct {
	AcademicYear int32
	ID           string
	Name         string
	DateFrom     time.Time
	DateTo       time.Time
}

type Subject struct {
	ID           string
	Name         string
	DepartmentID int32
}

type Site struct {
	ID                string
	Name              string
	Address           string
	MeetingPoint      string
	Clinical          bool
	Archived          bool  `gorm:"->"`
	DirectoryRevision int64 `gorm:"->"`
}

const RemoteRoomID = "schedula-remote"

type Room struct {
	ID                string
	Name              string
	RoomNumber        string `gorm:"->"`
	SiteID            string
	Capacity          int32
	Equipment         []string `gorm:"serializer:json;type:jsonb"`
	OpensAt           int32
	ClosesAt          int32
	DirectoryRevision int64         `gorm:"->"`
	Retired           bool          `gorm:"->"`
	Location          string        `gorm:"->"`
	Closures          []RoomClosure `gorm:"->;serializer:json;type:jsonb"`
	Site              Site
}

type RoomClosure struct {
	DateFrom string `json:"date_from"`
	DateTo   string `json:"date_to"`
	Reason   string `json:"reason"`
}

func (r Room) Unavailable(day *time.Time) string {
	if r.Retired {
		return "Помещение выведено из учебного фонда"
	}
	if day != nil {
		date := day.Format(time.DateOnly)
		for _, period := range r.Closures {
			if period.DateFrom <= date && date <= period.DateTo {
				message := "Помещение закрыто с " + period.DateFrom + " по " + period.DateTo
				if period.Reason != "" {
					message += ": " + period.Reason
				}
				return message
			}
		}
	}
	return ""
}

func (r Room) Remote() bool {
	return r.ID == RemoteRoomID
}

type Audience struct {
	Group    string
	Subgroup string
	Course   int32
}

type SubgroupMembership struct {
	StudentID string    `gorm:"primaryKey"`
	Group     string    `gorm:"primaryKey"`
	DateFrom  time.Time `gorm:"primaryKey"`
	DateTo    time.Time
	Subgroup  string
}

type AcademicPeriod struct {
	CoursePlanID *string
	ID           string
	TermID       string
	Group        string
	Subgroup     string
	Course       int32
	Type         scheduleenum.PeriodType
	DateFrom     time.Time
	DateTo       time.Time
}

type Holiday struct {
	Date time.Time `gorm:"primaryKey"`
	Name string
}

type TravelTime struct {
	FromSiteID string `gorm:"primaryKey"`
	ToSiteID   string `gorm:"primaryKey"`
	Minutes    int32
}

type Booking struct {
	PriorityDepartment int32 `gorm:"-" json:"-"`
	ID                 string
	RoomID             string
	Date               time.Time
	StartMinute        int32
	DurationMinutes    int32
	Title              string
	Cancelled          bool
}

type EventRoom struct {
	EventID string `gorm:"primaryKey"`
	RoomID  string `gorm:"primaryKey"`
	Seats   int32
	Room    Room
}

type Event struct {
	MakeupSemester      int32               `json:",omitempty"`
	OtherInstructors    []string            `gorm:"serializer:json;type:jsonb"`
	SharedResources     map[string][]string `gorm:"serializer:json;type:jsonb"`
	Allocations         []EventRoom         `gorm:"foreignKey:EventID"`
	DepartmentID        int32
	Recurrence          scheduleenum.Recurrence
	DeletedAt           gorm.DeletedAt `json:"-"`
	ID                  string
	Revision            int32
	Status              scheduleenum.EventStatus
	TermID              string
	SubjectID           string `gorm:"default:null"`
	Type                scheduleenum.EventType
	Audiences           []Audience `gorm:"serializer:json;type:jsonb"`
	InstructorID        string
	Department          string
	Date                *time.Time
	StartMinute         *int32
	DurationMinutes     int32
	RoomID              *string
	LectureHallAssigned bool
	MeetingPoint        string
	ExpectedAttendance  int32
	AttendanceOverride  *int32
	Equipment           []string `gorm:"serializer:json;type:jsonb"`
	SeriesID            *string
	CycleID             *string
	ChangeType          scheduleenum.ChangeType
	AuthorID            string
	CreatedAt           time.Time
	UpdatedAt           time.Time
	Subject             Subject
	Room                Room
}

func (e Event) IsMakeup() bool {
	return e.Type == scheduleenum.EventType_EVENT_TYPE_MAKEUP && e.SubjectID == "" && e.DepartmentID != 0
}

func (e Event) Title() string {
	if e.IsMakeup() {
		return "Отработка"
	}
	return e.Subject.Name
}

func (e Event) InstructorIDs() []string {
	if e.InstructorID == "" {
		return nil
	}
	return append([]string{e.InstructorID}, e.OtherInstructors...)
}

func (e Event) HasInstructor(id string) bool {
	return id != "" && (id == e.InstructorID || slices.Contains(e.OtherInstructors, id))
}

func (e Event) RoomUses() []EventRoom {
	if len(e.Allocations) > 0 {
		return e.Allocations
	}
	if e.RoomID == nil {
		return nil
	}
	return []EventRoom{{EventID: e.ID, RoomID: *e.RoomID, Room: e.Room, Seats: e.ExpectedAttendance}}
}

func (e Event) RoomUse(id string) (EventRoom, bool) {
	for _, r := range e.RoomUses() {
		if r.RoomID == id {
			return r, true
		}
	}
	return EventRoom{}, false
}

func (e Event) EndMinute() int32 {
	return *e.StartMinute + e.DurationMinutes
}

func (e Event) Timed() bool {
	return e.Date != nil && e.StartMinute != nil && e.DurationMinutes > 0
}

func (e Event) Reference() *pb.EventReference {
	ref := &pb.EventReference{
		Id: e.ID, Title: e.Title(), StartMinute: e.StartMinute, DurationMinutes: e.DurationMinutes,
	}
	if e.Date != nil {
		ref.Date = e.Date.Format(time.DateOnly)
	}
	return ref
}

type Change struct {
	RequestingDepartmentID int32
	ID                     string
	EventID                *string
	EventRevision          int32
	Type                   scheduleenum.ChangeType
	Status                 scheduleenum.ChangeStatus
	Before                 Event    `gorm:"serializer:json;type:jsonb"`
	After                  Event    `gorm:"serializer:json;type:jsonb"`
	SeriesDates            []string `gorm:"serializer:json;type:jsonb;default:'[]'"`
	CycleEvents            []Event  `gorm:"serializer:json;type:jsonb;default:'[]'"`
	Reason                 string
	AuthorID               string
	SubmittedAt            time.Time
	ReviewerID             string
	DecidedAt              *time.Time
	Decision               string
	ReviewRoute            []ChangeReviewStep `gorm:"serializer:json;type:jsonb;default:'[]'"`
	ReviewStep             int32
	Reviews                []ChangeReview `gorm:"serializer:json;type:jsonb;default:'[]'"`
	AuthorName             string
}

type ChangeReviewStep struct {
	Stage  scheduleenum.ChangeStage
	Scopes []int32
}

type ChangeReview struct {
	Stage        scheduleenum.ChangeStage
	ReviewerID   string
	ReviewerName string
	DecidedAt    time.Time
	Approve      bool
	Comment      string
}

type WorkloadItem struct {
	InstructorID    string
	DepartmentID    int32
	Semester        int32  `gorm:"->;-:migration"`
	FacultyName     string `gorm:"->;-:migration"`
	CoursePlanID    *string
	DisciplineID    *string
	DraftHours      int32 `gorm:"->;-:migration"`
	PublishedHours  int32 `gorm:"->;-:migration"`
	ID              string
	Revision        int32
	DeletedAt       gorm.DeletedAt
	TermID          string
	SubjectID       string
	Type            scheduleenum.EventType
	Audiences       []Audience `gorm:"serializer:json;type:jsonb"`
	DateFrom        time.Time
	DateTo          time.Time
	PlannedHours    int32
	HoursPerClass   int32
	DurationMinutes int32
	Equipment       []string `gorm:"serializer:json;type:jsonb"`
}

type WorkloadPlacement struct {
	Ordinal     int32
	EventID     string `gorm:"primaryKey"`
	WorkloadID  string
	Hours       int32
	RequestID   string `gorm:"default:gen_random_uuid()"`
	RequestHash []byte
}

type WorkloadCharge struct {
	EventID    string
	WorkloadID string
}
