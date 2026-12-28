package service

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"

	"dvgmu/schedula/internal/curriculum"
	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

const (
	draft     = scheduleenum.EventStatus_EVENT_STATUS_DRAFT
	published = scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED
	cancelled = scheduleenum.EventStatus_EVENT_STATUS_CANCELLED
)

type Actor struct {
	AssignmentDepartments []int32
	HeadedDepartments     []int32
	ID                    string
	Name                  string
	Groups                []string
	Departments           []int32
	ReviewFaculties       []int32
	Student               bool
	Teacher               bool
	CanEdit               bool
	CanReadPlanRows       bool
	CanFindSlots          bool
	CanPublish            bool
	CanReviewChanges      bool
	CanReviewTransfers    bool
	CanEditCatalog        bool
	CanReadRoomDirectory  bool
	CanImportRooms        bool
	CanViewReports        bool
	CanViewFeedback       bool
	ChangeReviewOnly      bool
}

func (a Actor) CanSeeDrafts() bool { return a.CanEdit || a.CanPublish || a.CanViewReports }

func (a Actor) CanReadCatalog() bool {
	return a.CanSeeDrafts() || a.CanFindSlots || a.CanReviewChanges || a.CanEditCatalog
}

func (a Actor) personalOnly() bool {
	return (a.Student || a.Teacher) && !a.CanReadCatalog()
}

func (a Actor) CanRequestChange() bool {
	return a.CanReviewChanges || a.Teacher
}

func (a Actor) CanOpenChangeQueue() bool {
	return a.CanRequestChange() || a.CanReviewTransfers || a.CanFindSlots
}

type Service struct {
	publicArchiveTerms []string
	lectureHallIDs     []string
	store              *storage.Storage
	location           *time.Location
	groups             GroupsFetch
}

func New(store *storage.Storage, location *time.Location, groups GroupsFetch, publicArchiveTerms ...string) *Service {
	return &Service{store: store, location: location, groups: groups, publicArchiveTerms: publicArchiveTerms}
}

func (s *Service) Save(ctx context.Context, in *rpc.EventSaveRequest, actor Actor) (result []*pb.Event, err error) {
	var groups []Group
	var groupsErr error
	if in.Id != "" && in.Details.GetDate() != "" && s.groups != nil {
		groups, groupsErr = s.groups(ctx)
	}
	err = s.store.WriteWithRooms(ctx, func(tx *storage.Storage) error {
		c, err := eventCatalog(ctx, tx, in.Details.GetTermId(), in.Details.GetSubjectId(), in.Details.GetRoomId())
		if err != nil {
			return err
		}
		e, err := c.event(in.Details)
		if err != nil {
			return err
		}
		if e.Type == scheduleenum.EventType_EVENT_TYPE_CYCLE || curriculum.IsCycle(e.Type) && in.Series != nil {
			return invalid("разместите цикл из нагрузки")
		}
		e.AttendanceOverride = new(e.ExpectedAttendance)
		e.Status = draft
		e.UpdatedAt = time.Now()
		if in.Id == "" {
			e.ID, e.AuthorID, e.CreatedAt, e.Revision = newID(), actor.ID, e.UpdatedAt, 1
			events, err := expand(e, in.Series, c.terms[e.TermID])
			if err != nil {
				return err
			}
			if err := validateDraftDates(ctx, tx, events); err != nil {
				return err
			}
			if err := tx.InsertEvents(ctx, events); err != nil {
				return err
			}
			for _, item := range events {
				result = append(result, eventProto(item, c))
			}
			return nil
		}
		if in.Series != nil {
			return invalid("серия задаётся при создании черновиков")
		}
		current, err := eventByID(ctx, tx, in.Id)
		if err != nil {
			return err
		}
		if err := requireRevision(current, in.Revision, draft); err != nil {
			return err
		}
		if current.CycleID != nil {
			return invalid("изменяйте размещение во вкладке циклов")
		}
		if current.SeriesID != nil && (curriculum.IsCycle(current.Type) || curriculum.IsCycle(e.Type)) &&
			(e.Type != current.Type || e.Date == nil || current.Date == nil || !e.Date.Equal(*current.Date) ||
				e.TermID != current.TermID || e.SubjectID != current.SubjectID || !slices.Equal(e.Audiences, current.Audiences)) {
			return invalid("изменяйте даты дней клинического цикла через перенос")
		}
		if current.DepartmentID != 0 {
			if current.Timed() || e.SubjectID != current.SubjectID || e.TermID != current.TermID || e.RoomID != nil || e.InstructorID != "" {
				return invalid("изменяйте назначения этой пары в шахматке кафедры")
			}
			e.DepartmentID, e.Recurrence = current.DepartmentID, current.Recurrence
		}
		e.ID, e.AuthorID, e.CreatedAt, e.SeriesID = current.ID, current.AuthorID, current.CreatedAt, current.SeriesID
		if e.Type == current.Type && e.ExpectedAttendance == current.ExpectedAttendance {
			e.AttendanceOverride = current.AttendanceOverride
		}
		workloads, err := tx.WorkloadsForEvent(ctx, e.ID)
		if err != nil {
			return err
		}
		if len(workloads) > 0 {
			if e.DurationMinutes != current.DurationMinutes || !slices.Equal(e.Equipment, current.Equipment) {
				return invalid("длительность и оборудование размещённого занятия заданы в реестре нагрузки")
			}
			if e.InstructorID != current.InstructorID && slices.ContainsFunc(workloads, func(w models.WorkloadItem) bool { return w.InstructorID != "" }) {
				return invalid("преподаватель размещённого занятия задан в прежней нагрузке")
			}
			if e.TermID != current.TermID || e.SubjectID != current.SubjectID || e.Type != current.Type || !slices.Equal(e.Audiences, current.Audiences) {
				return invalid("состав и дисциплина размещённого занятия заданы в реестре нагрузки")
			}
			if !e.Timed() || e.RoomID == nil || !withinWorkloadPeriods(*e.Date, workloads) {
				return invalid("выберите время и аудиторию в периоде нагрузки")
			}
			if current.Date == nil || !current.Date.Equal(*e.Date) {
				if groupsErr != nil {
					return groupsErr
				}
				events := []models.Event{e}
				if err := refreshAttendance(ctx, tx, groups, events); err != nil {
					return err
				}
				e = events[0]
			}
			issues, err := check(ctx, tx, e, withDraftSlots)
			if err != nil {
				return err
			}
			if len(issues) > 0 {
				return connect.NewError(connect.CodeFailedPrecondition, errors.New(issues[0].Message))
			}
		}
		if err := validateDraftDates(ctx, tx, []models.Event{e}); err != nil {
			return err
		}
		previous := eventProto(current, c)
		if proto.Equal(previous.Details, eventProto(e, c).Details) {
			result = []*pb.Event{previous}
			return nil
		}
		e.Revision = current.Revision + 1
		if err := tx.UpdateEvent(ctx, &e); err != nil {
			return err
		}
		result = []*pb.Event{eventProto(e, c)}
		return nil
	})
	return result, err
}

func validateDraftDates(ctx context.Context, tx *storage.Storage, events []models.Event) error {
	var dates []time.Time
	groups := map[string]bool{}
	var instructors, rooms []string
	for _, event := range events {
		if reason := event.Room.Unavailable(event.Date); reason != "" {
			return connect.NewError(connect.CodeFailedPrecondition, errors.New(reason))
		}
		if event.Date != nil {
			dates = append(dates, *event.Date)
			if event.Timed() && event.RoomID != nil && !event.Room.Remote() && !slices.Contains(rooms, *event.RoomID) {
				rooms = append(rooms, *event.RoomID)
			}
			for _, id := range event.InstructorIDs() {
				if !slices.Contains(instructors, id) {
					instructors = append(instructors, id)
				}
			}
			for _, a := range event.Audiences {
				groups[a.Group] = true
			}
		}
	}
	if err := rejectUnavailableDates(ctx, tx, events); err != nil {
		return err
	}
	if len(dates) == 0 {
		return nil
	}
	if len(rooms) > 0 {
		reservations, err := tx.PlannerEvents(ctx, dates, nil, nil, rooms)
		if err != nil {
			return err
		}
		byDay := eventsByDate(reservations)
		for _, event := range events {
			if !event.Timed() || event.RoomID == nil {
				continue
			}
			for _, other := range byDay[*event.Date] {
				if other.LectureHallAssigned && other.ID != event.ID && other.RoomID != nil &&
					*other.RoomID == *event.RoomID && eventsOverlap(event, other) {
					return planConflict(other.Date.Format(time.DateOnly) + " · " + lockedLectureHall)
				}
			}
		}
	}
	var names []string
	for group := range groups {
		names = append(names, group)
	}
	checkOrdinary := len(instructors) > 0 || slices.ContainsFunc(events, func(e models.Event) bool { return curriculum.IsCycle(e.Type) })
	occupied, err := tx.CycleReservations(ctx, dates, names, instructors, checkOrdinary)
	if err != nil {
		return err
	}
	byDay := eventsByDate(occupied)
	for _, e := range events {
		if e.Timed() {
			for _, id := range e.InstructorIDs() {
				if problem := instructorLimit(e, id, byDay[*e.Date]); problem != "" {
					return planConflict(e.Date.Format(time.DateOnly) + " · " + problem)
				}
			}
		}
		if e.Date != nil && slices.ContainsFunc(byDay[*e.Date], func(other models.Event) bool {
			return e.ID != other.ID && cycleDayConflict(e, other)
		}) {
			return planConflict(e.Date.Format(time.DateOnly) + " · " + cycleDayOccupied)
		}
	}
	return nil
}

// Check the expanded dates before writing any member of a draft series.
func rejectUnavailableDates(ctx context.Context, tx *storage.Storage, events []models.Event) error {
	var dates []time.Time
	for _, event := range events {
		if onSunday(event) {
			return connect.NewError(connect.CodeFailedPrecondition, errors.New(sundayMessage))
		}
		if event.Date != nil {
			dates = append(dates, *event.Date)
		}
	}
	if len(dates) == 0 {
		return nil
	}
	day, err := tx.FirstHoliday(ctx, dates)
	if err != nil || day == nil {
		return err
	}
	return connect.NewError(connect.CodeFailedPrecondition, fmt.Errorf("%s — праздничный день: %s", day.Date.Format(time.DateOnly), day.Name))
}

func (s *Service) Check(ctx context.Context, id string) ([]*pb.Issue, error) {
	if err := s.store.RefreshRooms(ctx); err != nil {
		return nil, err
	}
	event, err := eventByID(ctx, s.store, id)
	if err != nil {
		return nil, err
	}
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	events := []models.Event{event}
	if err := refreshAttendance(ctx, s.store, groups, events); err != nil {
		return nil, err
	}
	return check(ctx, s.store, events[0], slotScope{includeDrafts: true, reportConflict: true})
}

func (s *Service) Publish(ctx context.Context, in *rpc.EventPublishRequest) (*rpc.EventPublishResponse, error) {
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	result := &rpc.EventPublishResponse{}
	err = s.store.WriteWithRooms(ctx, func(tx *storage.Storage) error {
		e, err := eventByID(ctx, tx, in.Id)
		if err != nil {
			return err
		}
		if e.CycleID != nil {
			return invalid("цикл публикуется после назначения ресурсов кафедрой")
		}
		if err := requireRevision(e, in.Revision, draft); err != nil {
			return err
		}
		events := []models.Event{e}
		if in.Series && e.SeriesID != nil {
			events, err = tx.Series(ctx, *e.SeriesID)
			if err != nil {
				return err
			}
		}
		if err := refreshAttendance(ctx, tx, groups, events); err != nil {
			return err
		}
		var dates []time.Time
		for _, event := range events {
			if event.Date != nil {
				dates = append(dates, *event.Date)
			}
		}
		dates = slices.Compact(dates)
		rows, err := tx.Availability(ctx, dates)
		if err != nil {
			return err
		}
		c := catalogFromRows(rows)
		occupied, err := tx.OccupiedEvents(ctx, dates, true)
		if err != nil {
			return err
		}
		days := eventsByDate(occupied)
		for _, event := range events {
			var scheduled []models.Event
			if event.Date != nil {
				scheduled = days[*event.Date]
			}
			issues := c.check(event, scheduled)
			result.Issues = append(result.Issues, issues...)
		}
		if len(result.Issues) > 0 {
			return nil
		}
		if err := tx.PublishEvents(ctx, events); err != nil {
			return err
		}
		for _, event := range events {
			event.Status = published
			event.Revision++
			result.Events = append(result.Events, eventProto(event, c))
		}
		return nil
	})
	return result, err
}

func eventByID(ctx context.Context, store *storage.Storage, id string) (models.Event, error) {
	if !validID(id) {
		return models.Event{}, invalid("некорректный идентификатор занятия")
	}
	event, err := store.Event(ctx, id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return event, connect.NewError(connect.CodeNotFound, errors.New("занятие не найдено"))
	}
	return event, err
}

func requireRevision(event models.Event, revision int32, status scheduleenum.EventStatus) error {
	if event.Revision != revision || event.Status != status {
		return connect.NewError(connect.CodeFailedPrecondition, errors.New("занятие изменилось, обновите расписание"))
	}
	return nil
}

func denied() error {
	return connect.NewError(connect.CodePermissionDenied, errors.New("недостаточно прав"))
}

func newID() string {
	return rand.Text()
}

func validID(id string) bool {
	return len(id) == 26 && strings.IndexFunc(id, func(c rune) bool {
		return !(c >= 'A' && c <= 'Z' || c >= '2' && c <= '7')
	}) == -1
}
