package storage

import (
	"context"
	rc "fesmu/contract/roomcalendar"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"dvgmu/schedula/internal/domain/models"
	scheduleenum "fesmu/contract/schedula/enum"
)

type Storage struct {
	db        *gorm.DB
	directory *roomDirectory
	portal    *rc.Client
	changed   []string
}

func New(db *gorm.DB) *Storage {
	return &Storage{db: db}
}

func (s *Storage) Write(ctx context.Context, fn func(*Storage) error) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("SELECT pg_advisory_xact_lock(731445253)").Error; err != nil {
			return err
		}
		unit := &Storage{db: tx, directory: s.directory, portal: s.portal}
		if err := fn(unit); err != nil {
			return err
		}
		return unit.guardPublication(ctx)
	})
}

func (s *Storage) Event(ctx context.Context, id string) (models.Event, error) {
	var event models.Event
	err := s.events(ctx).Take(&event, "events.id = ?", id).Error
	return event, err
}

type CalendarScope struct {
	InstructorID string
	Groups       []string
}

const audienceContainsGroup = "events.audiences @> jsonb_build_array(jsonb_build_object('Group', ?::text))"

func matchingResources(db *gorm.DB, groups, instructors, rooms []string) *gorm.DB {
	if len(groups)+len(instructors)+len(rooms) == 0 {
		return db.Where("FALSE")
	}
	match := db.Session(&gorm.Session{NewDB: true})
	if len(groups) == 1 {
		match = match.Or(audienceContainsGroup, groups[0])
	} else if len(groups) > 1 {
		match = match.Or(`events.audiences @> ANY (ARRAY(
			SELECT jsonb_build_array(jsonb_build_object('Group', g)) FROM unnest(?::text[]) g
		))`, &groups)
	}
	if len(instructors) > 0 {
		match = match.Or("events.instructor_id IN ?", instructors)
		if len(instructors) == 1 {
			match = match.Or("events.other_instructors @> jsonb_build_array(?::text)", instructors[0])
		} else {
			match = match.Or(clause.Expr{
				SQL: "jsonb_exists_any(events.other_instructors, ARRAY[?]::text[])", Vars: []any{instructors}, WithoutParentheses: true,
			})
		}
	}
	if len(rooms) > 0 {
		match = match.Or("events.room_id IN ?", rooms).
			Or("events.id IN (SELECT event_id FROM event_rooms WHERE room_id IN ?)", rooms)
	}
	return db.Where(match)
}

func (p *CalendarScope) filter(query *gorm.DB) *gorm.DB {
	if p == nil {
		return query
	}
	var instructors []string
	if p.InstructorID != "" {
		instructors = []string{p.InstructorID}
	}
	return matchingResources(query, p.Groups, instructors, nil)
}

func (s *Storage) Events(ctx context.Context, from, to time.Time, drafts bool, scope *CalendarScope) ([]models.Event, error) {
	query := scope.filter(s.db.WithContext(ctx).Model(&models.Event{}))
	return s.eventsWithRooms(ctx, calendarEventsInRange(query, from, to, drafts))
}

func (s *Storage) UpcomingMoves(ctx context.Context, from time.Time, personal *CalendarScope) ([]models.Event, error) {
	var events []models.Event
	err := personal.filter(s.events(ctx)).
		Where("events.date >= ?", from).
		Where(`(events.status = ? OR (events.status = ?
			AND NOT EXISTS (SELECT 1 FROM holidays WHERE holidays.date = events.date)
			AND EXISTS (SELECT 1 FROM changes WHERE changes.type IN ? AND changes.status = ?
				AND (changes.event_id = events.id OR (events.cycle_id IS NOT NULL AND changes.cycle_events @> jsonb_build_array(jsonb_build_object('ID', events.id)))))))`,
			scheduleenum.EventStatus_EVENT_STATUS_CANCELLED, scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED,
			[]scheduleenum.ChangeType{scheduleenum.ChangeType_CHANGE_TYPE_MOVE, scheduleenum.ChangeType_CHANGE_TYPE_ROOM, scheduleenum.ChangeType_CHANGE_TYPE_REMOTE}, scheduleenum.ChangeStatus_CHANGE_STATUS_APPROVED).
		Find(&events).Error
	return events, err
}

func calendarEventsInRange(query *gorm.DB, from, to time.Time, drafts bool) *gorm.DB {
	query = query.Where(`(events.status = ? OR NOT EXISTS (SELECT 1 FROM holidays WHERE holidays.date = events.date))`,
		scheduleenum.EventStatus_EVENT_STATUS_CANCELLED)
	if drafts {
		return query.Where("(events.date BETWEEN ? AND ? OR (events.date IS NULL AND events.status = ?))", from, to, scheduleenum.EventStatus_EVENT_STATUS_DRAFT)
	}
	return query.Where("events.date BETWEEN ? AND ? AND events.status IN ?", from, to, []scheduleenum.EventStatus{
		scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED, scheduleenum.EventStatus_EVENT_STATUS_CANCELLED,
	})
}

func (s *Storage) Transfers(ctx context.Context, from, to time.Time, drafts bool, scope *CalendarScope, inRange bool) ([]models.Event, error) {
	statuses := []scheduleenum.EventStatus{scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED}
	if drafts {
		statuses = append(statuses, scheduleenum.EventStatus_EVENT_STATUS_DRAFT)
	}
	query := scope.filter(s.db.WithContext(ctx).Model(&models.Event{})).
		Joins("JOIN holidays ON holidays.date = events.date").
		Where("events.status IN ?", statuses)
	if inRange {
		query = query.Where("events.date BETWEEN ? AND ?", from, to)
	} else {
		query = query.Joins("JOIN terms ON terms.id = events.term_id").
			Where("terms.date_from <= ? AND terms.date_to >= ?", to, from)
	}
	return s.eventsWithRooms(ctx, query)
}

func (s *Storage) Series(ctx context.Context, id string) ([]models.Event, error) {
	var events []models.Event
	err := s.events(ctx).Where("events.series_id = ? AND events.status = ?", id, scheduleenum.EventStatus_EVENT_STATUS_DRAFT).
		Find(&events).Error
	return events, err
}

func (s *Storage) occupied(ctx context.Context, dates []time.Time, drafts bool) *gorm.DB {
	statuses := []scheduleenum.EventStatus{scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED}
	if drafts {
		statuses = append(statuses, scheduleenum.EventStatus_EVENT_STATUS_DRAFT)
	}
	return s.events(ctx).Where("events.date IN ? AND events.start_minute IS NOT NULL AND events.status IN ?", dates, statuses)
}

func (s *Storage) OccupiedEvents(ctx context.Context, dates []time.Time, drafts bool) ([]models.Event, error) {
	if len(dates) == 0 {
		return nil, nil
	}
	var events []models.Event
	err := s.occupied(ctx, dates, drafts).Find(&events).Error
	return events, err
}

func (s *Storage) PlannerEvents(ctx context.Context, dates []time.Time, groups, instructors, rooms []string) ([]models.Event, error) {
	if len(dates) == 0 {
		return nil, nil
	}
	var events []models.Event
	query := matchingResources(s.occupied(ctx, dates, true), groups, instructors, rooms)
	err := query.Find(&events).Error
	return events, err
}

func (s *Storage) activeTermEvents(ctx context.Context, term models.Term) *gorm.DB {
	return s.db.WithContext(ctx).Model(&models.Event{}).
		Where("(events.date BETWEEN ? AND ? OR events.date IS NULL)", term.DateFrom, term.DateTo).
		Where("events.term_id = ? AND events.status IN ?", term.ID, []scheduleenum.EventStatus{
			scheduleenum.EventStatus_EVENT_STATUS_DRAFT, scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED,
		})
}

const eventOrder = "events.date, events.start_minute, events.id"

func (s *Storage) PlanCalendarEvents(ctx context.Context, term models.Term, groups []string) ([]models.Event, error) {
	if len(groups) == 0 {
		return nil, nil
	}
	var events []models.Event
	query := matchingResources(s.activeTermEvents(ctx, term), groups, nil, nil)
	err := query.Select("term_id", "type", "date", "audiences").Where("events.date IS NOT NULL").
		Order(eventOrder).Find(&events).Error
	return events, err
}

func (s *Storage) TermEvents(ctx context.Context, term models.Term) ([]models.Event, error) {
	return s.eventsWithRooms(ctx, s.activeTermEvents(ctx, term))
}

func (s *Storage) eventsWithRooms(ctx context.Context, query *gorm.DB) ([]models.Event, error) {
	var events []models.Event
	err := query.Session(&gorm.Session{}).Joins("Subject").Joins("Room.Site").Order(eventOrder).Find(&events).Error
	if err != nil || len(events) == 0 {
		return events, err
	}
	// Preloading allocations by ID can exceed PostgreSQL's parameter limit for a full year.
	var rooms []models.EventRoom
	err = s.db.WithContext(ctx).Joins("Room.Site").Where("event_id IN (?)", query.Select("events.id")).
		Order("event_rooms.room_id").Find(&rooms).Error
	if err != nil {
		return nil, err
	}
	if len(rooms) > 0 {
		byEvent := make(map[string][]models.EventRoom)
		for _, room := range rooms {
			byEvent[room.EventID] = append(byEvent[room.EventID], room)
		}
		for i := range events {
			events[i].Allocations = byEvent[events[i].ID]
		}
	}
	return events, nil
}

func (s *Storage) events(ctx context.Context) *gorm.DB {
	return s.db.WithContext(ctx).Model(&models.Event{}).Joins("Subject").Joins("Room.Site").Preload("Allocations", func(q *gorm.DB) *gorm.DB { return q.Order("room_id") }).Preload("Allocations.Room.Site").Order(eventOrder)
}

func (s *Storage) InsertEvents(ctx context.Context, events []models.Event) error {
	for _, e := range events {
		if s.portal != nil && e.Status == scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED {
			s.changed = append(s.changed, e.ID)
		}
	}
	return s.db.WithContext(ctx).Omit("Subject", "Room", "Allocations").CreateInBatches(&events, 100).Error
}

func (s *Storage) UpdateEvent(ctx context.Context, event *models.Event) error {
	db := s.db.WithContext(ctx)
	if s.portal != nil && event.Status == scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED {
		s.changed = append(s.changed, event.ID)
	}
	omit := []string{"Subject", "Room", "Allocations"}
	if event.IsMakeup() {
		omit = append(omit, "SubjectID")
	}
	if err := db.Omit(omit...).Select("*").Updates(event).Error; err != nil {
		return err
	}
	if err := db.Where("event_id = ?", event.ID).Delete(&models.EventRoom{}).Error; err != nil {
		return err
	}
	if len(event.Allocations) > 0 {
		return db.Omit("Room").Create(&event.Allocations).Error
	}
	return nil
}

func (s *Storage) PublishEvents(ctx context.Context, events []models.Event) error {
	byAttendance := make(map[int32][]string)
	for _, e := range events {
		if s.portal != nil {
			s.changed = append(s.changed, e.ID)
		}
		byAttendance[e.ExpectedAttendance] = append(byAttendance[e.ExpectedAttendance], e.ID)
	}
	now := time.Now()
	for count, ids := range byAttendance {
		result := s.db.WithContext(ctx).Model(&models.Event{}).
			Where("id IN ? AND status = ?", ids, scheduleenum.EventStatus_EVENT_STATUS_DRAFT).
			Updates(map[string]any{
				"revision":            gorm.Expr("revision + 1"),
				"status":              scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED,
				"updated_at":          now,
				"expected_attendance": count,
			})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != int64(len(ids)) {
			return gorm.ErrRecordNotFound
		}
	}
	return nil
}
