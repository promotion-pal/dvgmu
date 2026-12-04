package storage

import (
	"context"
	"slices"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"dvgmu/schedula/internal/curriculum"
	"dvgmu/schedula/internal/domain/models"
	scheduleenum "fesmu/contract/schedula/enum"
)

type Storage struct {
	db        *gorm.DB
	directory *roomDirectory
}

func New(db *gorm.DB) *Storage {
	return &Storage{db: db}
}

func (s *Storage) Write(ctx context.Context, fn func(*Storage) error) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec("SELECT pg_advisory_xact_lock(731445253)").Error; err != nil {
			return err
		}
		return fn(&Storage{db: tx, directory: s.directory})
	})
}

func (s *Storage) Event(ctx context.Context, id string) (models.Event, error) {
	var event models.Event
	err := s.events(ctx).Take(&event, "events.id = ?", id).Error
	return event, err
}

type PersonalCalendar struct {
	InstructorID string
	Groups       []string
}

func (p *PersonalCalendar) filter(query *gorm.DB) *gorm.DB {
	if p == nil {
		return query
	}
	return query.Where(`(events.instructor_id = NULLIF(?, '') OR jsonb_exists(events.other_instructors, ?) OR EXISTS (
		SELECT 1 FROM jsonb_array_elements(events.audiences) a WHERE a->>'Group' IN ?
	))`, p.InstructorID, p.InstructorID, p.Groups)
}

func (s *Storage) Events(ctx context.Context, from, to time.Time, drafts bool, personal *PersonalCalendar) ([]models.Event, error) {
	return findCalendarEvents(personal.filter(s.events(ctx)), from, to, drafts)
}

func (s *Storage) UpcomingMoves(ctx context.Context, from time.Time, includeCancelled bool, personal *PersonalCalendar) ([]models.Event, error) {
	var events []models.Event
	err := personal.filter(s.events(ctx)).
		Where("events.date >= ?", from).
		Where(`((? AND events.status = ?) OR (events.status = ?
			AND NOT EXISTS (SELECT 1 FROM holidays WHERE holidays.date = events.date)
			AND EXISTS (SELECT 1 FROM changes WHERE changes.event_id = events.id AND changes.type IN ? AND changes.status = ?)))`,
			includeCancelled, scheduleenum.EventStatus_EVENT_STATUS_CANCELLED, scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED,
			[]scheduleenum.ChangeType{scheduleenum.ChangeType_CHANGE_TYPE_MOVE, scheduleenum.ChangeType_CHANGE_TYPE_ROOM, scheduleenum.ChangeType_CHANGE_TYPE_REMOTE}, scheduleenum.ChangeStatus_CHANGE_STATUS_APPROVED).
		Find(&events).Error
	return events, err
}

func findCalendarEvents(query *gorm.DB, from, to time.Time, drafts bool) ([]models.Event, error) {
	var events []models.Event
	query = query.Where(`(events.status = ? OR NOT EXISTS (SELECT 1 FROM holidays WHERE holidays.date = events.date))`,
		scheduleenum.EventStatus_EVENT_STATUS_CANCELLED)
	if drafts {
		query = query.Where("(events.date BETWEEN ? AND ? OR (events.date IS NULL AND events.status = ?))", from, to, scheduleenum.EventStatus_EVENT_STATUS_DRAFT)
	} else {
		query = query.Where("events.date BETWEEN ? AND ? AND events.status IN ?", from, to, []scheduleenum.EventStatus{
			scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED, scheduleenum.EventStatus_EVENT_STATUS_CANCELLED,
		})
	}
	err := query.Find(&events).Error
	return events, err
}

func (s *Storage) Transfers(ctx context.Context, from, to time.Time, drafts bool, personal *PersonalCalendar) ([]models.Event, error) {
	var events []models.Event
	statuses := []scheduleenum.EventStatus{scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED}
	if drafts {
		statuses = append(statuses, scheduleenum.EventStatus_EVENT_STATUS_DRAFT)
	}
	err := personal.filter(s.events(ctx)).
		Joins("JOIN holidays ON holidays.date = events.date").
		Joins("JOIN terms ON terms.id = events.term_id").
		Where("terms.date_from <= ? AND terms.date_to >= ? AND events.status IN ?", to, from, statuses).
		Find(&events).Error
	return events, err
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
	err := s.occupied(ctx, dates, true).Where(`(events.instructor_id IN ? OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(events.other_instructors) i WHERE i IN ?) OR events.room_id IN ? OR EXISTS (SELECT 1 FROM event_rooms er WHERE er.event_id=events.id AND er.room_id IN ?) OR
        EXISTS (SELECT 1 FROM jsonb_array_elements(events.audiences) a WHERE a->>'Group' IN ?))`, instructors, instructors, rooms, rooms, groups).Find(&events).Error
	return events, err
}

func (s *Storage) TermEvents(ctx context.Context, term models.Term) ([]models.Event, error) {
	var events []models.Event
	err := s.events(ctx).Where("(events.date BETWEEN ? AND ? OR events.date IS NULL)", term.DateFrom, term.DateTo).
		Where("events.term_id = ? AND events.status IN ?", term.ID, []scheduleenum.EventStatus{
			scheduleenum.EventStatus_EVENT_STATUS_DRAFT, scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED,
		}).Find(&events).Error
	return events, err
}

func (s *Storage) events(ctx context.Context) *gorm.DB {
	return s.db.WithContext(ctx).Model(&models.Event{}).Joins("Subject").Joins("Room.Site").Preload("Allocations", func(q *gorm.DB) *gorm.DB { return q.Order("room_id") }).Preload("Allocations.Room.Site").Order("events.date, events.start_minute, events.id")
}

func (s *Storage) InsertEvents(ctx context.Context, events []models.Event) error {
	return s.db.WithContext(ctx).Omit("Subject", "Room", "Allocations").CreateInBatches(&events, 100).Error
}

func (s *Storage) UpdateEvent(ctx context.Context, event *models.Event) error {
	db := s.db.WithContext(ctx)
	if err := db.Omit("Subject", "Room", "Allocations").Select("*").Updates(event).Error; err != nil {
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

func (s *Storage) PublishEvents(ctx context.Context, ids []string) error {
	result := s.db.WithContext(ctx).Model(&models.Event{}).
		Where("id IN ? AND status = ?", ids, scheduleenum.EventStatus_EVENT_STATUS_DRAFT).
		Updates(map[string]any{
			"revision":   gorm.Expr("revision + 1"),
			"status":     scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED,
			"updated_at": time.Now(),
		})
	if result.Error == nil && result.RowsAffected != int64(len(ids)) {
		return gorm.ErrRecordNotFound
	}
	return result.Error
}

func (s *Storage) SubgroupMemberships(ctx context.Context, studentID string, groups []string) ([]models.SubgroupMembership, error) {
	var rows []models.SubgroupMembership
	err := s.db.WithContext(ctx).Where(`student_id = ? AND "group" IN ?`, studentID, groups).
		Order("date_from").Find(&rows).Error
	return rows, err
}

func (s *Storage) Subgroups(ctx context.Context, groups []string) ([]models.SubgroupMembership, error) {
	var rows []models.SubgroupMembership
	err := s.db.WithContext(ctx).Distinct("group", "subgroup").
		Where(`"group" IN ?`, groups).Find(&rows).Error
	return rows, err
}

func (s *Storage) SubgroupMembershipsInRange(ctx context.Context, groups []string, from, to time.Time) ([]models.SubgroupMembership, error) {
	var rows []models.SubgroupMembership
	err := s.db.WithContext(ctx).Where(`"group" IN ? AND date_from <= ? AND date_to >= ?`, groups, to, from).Find(&rows).Error
	return rows, err
}

// Called inside Write so concurrent assignments see the previous committed interval.
func (s *Storage) AssignSubgroup(ctx context.Context, row models.SubgroupMembership) (bool, error) {
	db := s.db.WithContext(ctx)
	var count int64
	err := db.Model(&models.SubgroupMembership{}).
		Where(`student_id = ? AND "group" = ? AND date_from <> ? AND date_from <= ? AND date_to >= ?`,
			row.StudentID, row.Group, row.DateFrom, row.DateTo, row.DateFrom).Count(&count).Error
	if err != nil || count != 0 {
		return false, err
	}
	err = db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "student_id"}, {Name: "group"}, {Name: "date_from"}},
		DoUpdates: clause.AssignmentColumns([]string{"subgroup", "date_to"}),
	}).Create(&row).Error
	return err == nil, err
}

func (s *Storage) Term(ctx context.Context, id string) (models.Term, error) {
	var term models.Term
	err := s.db.WithContext(ctx).Take(&term, "id = ?", id).Error
	return term, err
}

func (s *Storage) Terms(ctx context.Context, day time.Time) ([]models.Term, error) {
	query := s.db.WithContext(ctx)
	if !day.IsZero() {
		query = query.Where("date_from <= ? AND date_to >= ?", day, day)
	}
	var terms []models.Term
	err := query.Order("date_from").Find(&terms).Error
	return terms, err
}

func (s *Storage) FirstTermInRange(ctx context.Context, from, to time.Time) (models.Term, error) {
	return firstTermInRange(s.db.WithContext(ctx), from, to)
}

func firstTermInRange(query *gorm.DB, from, to time.Time) (models.Term, error) {
	var term models.Term
	err := query.Where("date_from <= ? AND date_to >= ?", to, from).Order("date_from").Limit(1).Find(&term).Error
	return term, err
}

func (s *Storage) PublicArchive(ctx context.Context, from, to time.Time, termIDs []string) (models.Term, []models.Event, error) {
	term, err := firstTermInRange(s.db.WithContext(ctx).Where("id IN ?", termIDs), from, to)
	if err != nil || term.ID == "" {
		return term, nil, err
	}
	events, err := findCalendarEvents(s.events(ctx).Where("events.term_id IN ?", termIDs), from, to, false)
	return term, events, err
}

func (s *Storage) Periods(ctx context.Context, from, to time.Time) ([]models.AcademicPeriod, error) {
	var periods []models.AcademicPeriod
	err := s.db.WithContext(ctx).Where("date_from <= ? AND date_to >= ?", to, from).Order("date_from, id").Find(&periods).Error
	return periods, err
}

func (s *Storage) FirstHoliday(ctx context.Context, dates []time.Time) (*models.Holiday, error) {
	var row models.Holiday
	result := s.db.WithContext(ctx).Where("date IN ?", dates).Order("date").Limit(1).Find(&row)
	if result.Error != nil || result.RowsAffected == 0 {
		return nil, result.Error
	}
	return &row, nil
}

// HolidaysInTerms uses the current boundaries, before a catalog update changes them.
func (s *Storage) HolidaysInTerms(ctx context.Context, terms []models.Term) ([]models.Holiday, error) {
	if len(terms) == 0 {
		return nil, nil
	}
	ids := make([]string, 0, len(terms))
	for _, term := range terms {
		ids = append(ids, term.ID)
	}
	var holidays []models.Holiday
	err := s.db.WithContext(ctx).Joins("JOIN terms ON holidays.date BETWEEN terms.date_from AND terms.date_to").
		Where("terms.id IN ?", ids).Order("holidays.date").Find(&holidays).Error
	return holidays, err
}

func (s *Storage) Holidays(ctx context.Context, from, to time.Time) ([]models.Holiday, error) {
	var holidays []models.Holiday
	err := s.db.WithContext(ctx).Where("date BETWEEN ? AND ?", from, to).Order("date").Find(&holidays).Error
	return holidays, err
}

func (s *Storage) DeleteHoliday(ctx context.Context, day time.Time) error {
	return s.db.WithContext(ctx).Where("date = ?", day).Delete(&models.Holiday{}).Error
}

func (s *Storage) Availability(ctx context.Context, dates []time.Time) (Catalog, error) {
	var c Catalog
	if len(dates) == 0 {
		return c, nil
	}
	db := s.db.WithContext(ctx)
	if err := db.Where("date IN ?", dates).Find(&c.Holidays).Error; err != nil {
		return c, err
	}
	if err := db.Find(&c.TravelTimes).Error; err != nil {
		return c, err
	}
	periods, err := s.Periods(ctx, slices.MinFunc(dates, time.Time.Compare), slices.MaxFunc(dates, time.Time.Compare))
	if err != nil {
		return c, err
	}
	c.Periods = periods
	err = db.Where("NOT cancelled AND date IN ?", dates).Order("date, start_minute, id").Find(&c.Bookings).Error
	return c, err
}

type Catalog struct {
	Terms       []models.Term
	Subjects    []models.Subject
	Sites       []models.Site
	Rooms       []models.Room
	Periods     []models.AcademicPeriod
	Holidays    []models.Holiday
	TravelTimes []models.TravelTime
	Bookings    []models.Booking
}

func (s *Storage) Room(ctx context.Context, id string) (models.Room, error) {
	var room models.Room
	err := s.db.WithContext(ctx).Joins("Site").Take(&room, "rooms.id = ?", id).Error
	return room, err
}

func (s *Storage) Catalog(ctx context.Context, detailed bool) (Catalog, error) {
	terms, err := s.Terms(ctx, time.Time{})
	if err != nil {
		return Catalog{}, err
	}
	c := Catalog{Terms: terms}
	db := s.db.WithContext(ctx)
	if err := db.Order("name, id").Find(&c.Subjects).Error; err != nil {
		return c, err
	}
	if err := db.Order("name, id").Find(&c.Sites).Error; err != nil {
		return c, err
	}
	c.Rooms, err = s.Rooms(ctx)
	if err != nil {
		return c, err
	}
	if !detailed {
		return c, nil
	}
	if err := db.Order("date_from, id").Find(&c.Periods).Error; err != nil {
		return c, err
	}
	if err := db.Order("date").Find(&c.Holidays).Error; err != nil {
		return c, err
	}
	if err := db.Order("from_site_id, to_site_id").Find(&c.TravelTimes).Error; err != nil {
		return c, err
	}
	err = db.Order("date, start_minute, id").Find(&c.Bookings).Error
	return c, err
}

func (s *Storage) Rooms(ctx context.Context) ([]models.Room, error) {
	var rooms []models.Room
	err := s.db.WithContext(ctx).Joins("Site").Where("NOT rooms.retired").Order("rooms.name, rooms.id").Find(&rooms).Error
	return rooms, err
}

func (s *Storage) SaveCatalog(ctx context.Context, c Catalog) error {
	db := s.db.WithContext(ctx)
	if err := insertCatalog(db, c.Terms); err != nil {
		return err
	}
	if len(c.Subjects) > 0 {
		updates := clause.Assignments(map[string]any{
			"name":          gorm.Expr("excluded.name"),
			"department_id": gorm.Expr("COALESCE(NULLIF(excluded.department_id, 0), subjects.department_id)"),
		})
		if err := db.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "id"}}, DoUpdates: updates}).CreateInBatches(&c.Subjects, 100).Error; err != nil {
			return err
		}
	}
	if len(c.Sites) > 0 {
		updates := clause.AssignmentColumns([]string{"name", "address", "meeting_point", "clinical"})
		updates = append(updates, clause.Assignment{Column: clause.Column{Name: "directory_pending"}, Value: true})
		conflict := clause.OnConflict{Columns: []clause.Column{{Name: "id"}}, DoUpdates: updates, Where: clause.Where{Exprs: []clause.Expression{gorm.Expr(
			"(sites.name,sites.address,sites.meeting_point,sites.clinical) IS DISTINCT FROM (excluded.name,excluded.address,excluded.meeting_point,excluded.clinical)")}}}
		if err := db.Clauses(conflict).CreateInBatches(&c.Sites, 100).Error; err != nil {
			return err
		}
		if err := db.Exec("UPDATE rooms SET site_id = sites.id FROM sites WHERE rooms.site_id IS NULL AND rooms.directory_site_id = sites.id").Error; err != nil {
			return err
		}
	}
	if len(c.Rooms) > 0 {
		updates := clause.AssignmentColumns([]string{"name", "site_id", "capacity", "equipment", "opens_at", "closes_at"})
		updates = append(updates, clause.Assignment{Column: clause.Column{Name: "directory_pending"}, Value: true})
		conflict := clause.OnConflict{Columns: []clause.Column{{Name: "id"}}, DoUpdates: updates, Where: clause.Where{Exprs: []clause.Expression{gorm.Expr(
			"(rooms.name,rooms.site_id,rooms.capacity,rooms.equipment,rooms.opens_at,rooms.closes_at) IS DISTINCT FROM (excluded.name,excluded.site_id,excluded.capacity,excluded.equipment,excluded.opens_at,excluded.closes_at)")}}}
		if err := db.Omit("Site").Clauses(conflict).CreateInBatches(&c.Rooms, 100).Error; err != nil {
			return err
		}
	}
	if err := insertCatalog(db, c.Periods); err != nil {
		return err
	}
	if err := insertCatalog(db, c.Holidays); err != nil {
		return err
	}
	if err := insertCatalog(db, c.TravelTimes); err != nil {
		return err
	}
	return insertCatalog(db, c.Bookings)
}

func insertCatalog[T any](db *gorm.DB, rows []T) error {
	if len(rows) == 0 {
		return nil
	}
	return db.Clauses(clause.OnConflict{UpdateAll: true}).CreateInBatches(&rows, 100).Error
}

func (s *Storage) Change(ctx context.Context, id string) (models.Change, error) {
	var change models.Change
	err := s.db.WithContext(ctx).First(&change, "id = ?", id).Error
	return change, err
}

func (s *Storage) PendingChange(ctx context.Context, eventID string) (bool, error) {
	var exists bool
	err := s.db.WithContext(ctx).Raw("SELECT EXISTS (SELECT 1 FROM changes WHERE event_id = ? AND status = ?)",
		eventID, scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING).Scan(&exists).Error
	return exists, err
}

type ChangeAccess struct {
	UserID      string
	Office      bool
	Review      bool
	Departments []int32
	Faculties   []int32
}

func (s *Storage) visibleChanges(ctx context.Context, access ChangeAccess) *gorm.DB {
	db := s.db.WithContext(ctx)
	conditions := s.db.Where("author_id = ?", access.UserID)
	if access.Review {
		conditions = conditions.Or("reviews @> jsonb_build_array(jsonb_build_object('ReviewerID', CAST(? AS text)))", access.UserID)
	}
	current := "(review_route->review_step)"
	stage := "(" + current + "->>'Stage')::integer"
	scopes := current + "->'Scopes'"
	if access.Office {
		conditions = conditions.Or("jsonb_array_length(review_route) = 0").
			Or("status = ? AND ("+stage+" = ? OR "+scopes+" = '[]'::jsonb)",
				scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING, scheduleenum.ChangeStage_CHANGE_STAGE_SCHEDULING)
	}
	for _, scope := range []struct {
		stage scheduleenum.ChangeStage
		ids   []int32
	}{{scheduleenum.ChangeStage_CHANGE_STAGE_DEPARTMENT, access.Departments}, {scheduleenum.ChangeStage_CHANGE_STAGE_DEANERY, access.Faculties}} {
		if len(scope.ids) > 0 {
			conditions = conditions.Or("status = ? AND "+stage+" = ? AND EXISTS (SELECT 1 FROM jsonb_array_elements_text("+scopes+") AS scope(id) WHERE scope.id::integer IN ?)",
				scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING, scope.stage, scope.ids)
		}
	}
	return db.Where(conditions)
}

func (s *Storage) Changes(ctx context.Context, eventID string, access ChangeAccess) ([]models.Change, error) {
	var changes []models.Change
	query := s.visibleChanges(ctx, access).Where("event_id = ?", eventID)
	if !access.Office {
		query = query.Where("requesting_department_id = 0")
	}
	err := query.Order("submitted_at, id").Find(&changes).Error
	return changes, err
}

func (s *Storage) ChangeQueue(ctx context.Context, access ChangeAccess, department *int32, status *scheduleenum.ChangeStatus, offset, limit int) ([]models.Change, error) {
	var changes []models.Change
	query := s.db.WithContext(ctx)
	if department == nil {
		query = s.visibleChanges(ctx, access).Where("requesting_department_id = 0")
	} else {
		query = query.Where("requesting_department_id <> 0")
		if *department != 0 {
			query = query.Where("requesting_department_id = ?", *department)
		}
	}
	query = query.Where("type IN ? AND (status = ? OR reviewer_id <> '')", []scheduleenum.ChangeType{
		scheduleenum.ChangeType_CHANGE_TYPE_MOVE, scheduleenum.ChangeType_CHANGE_TYPE_ROOM,
	}, scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING)
	if status != nil {
		query = query.Where("status = ?", *status)
	}
	err := query.Order("submitted_at DESC, id DESC").Offset(offset).Limit(limit).Find(&changes).Error
	return changes, err
}

func (s *Storage) ChangeEvents(ctx context.Context, day time.Time, instructorID string) ([]models.Event, error) {
	var events []models.Event
	err := s.events(ctx).Where("events.date = ? AND (events.instructor_id = ? OR jsonb_exists(events.other_instructors, ?)) AND events.status = ?", day, instructorID, instructorID,
		scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED).Find(&events).Error
	return events, err
}

func (s *Storage) CancellationRecorded(ctx context.Context, eventID string, revision int32, authorID, reason string) (bool, error) {
	var count int64
	err := s.db.WithContext(ctx).Model(&models.Change{}).
		Where("event_id = ? AND event_revision = ? AND author_id = ? AND reason = ?", eventID, revision, authorID, reason).
		Where("type = ? AND status = ? AND reviewer_id = ''", scheduleenum.ChangeType_CHANGE_TYPE_CANCEL, scheduleenum.ChangeStatus_CHANGE_STATUS_APPROVED).
		Count(&count).Error
	return count > 0, err
}

func (s *Storage) InsertChange(ctx context.Context, change *models.Change) error {
	return s.db.WithContext(ctx).Create(change).Error
}

func (s *Storage) DecideChange(ctx context.Context, change *models.Change) error {
	fields := []string{"Status", "ReviewerID", "DecidedAt", "Decision", "After"}
	if len(change.ReviewRoute) > 0 {
		fields = append(fields, "ReviewStep", "Reviews")
	}
	return s.db.WithContext(ctx).Select(fields).Updates(change).Error
}

func (s *Storage) ValidateTerm(ctx context.Context, term models.Term) error {
	var count int64
	err := s.db.WithContext(ctx).Model(&models.Event{}).
		Where("term_id = ? AND (date < ? OR date > ?)", term.ID, term.DateFrom, term.DateTo).Count(&count).Error
	if err != nil {
		return err
	}
	if count > 0 {
		return gorm.ErrForeignKeyViolated
	}
	err = s.db.WithContext(ctx).Model(&models.WorkloadItem{}).
		Where("term_id = ? AND (date_from < ? OR date_to > ?)", term.ID, term.DateFrom, term.DateTo).Count(&count).Error
	if err != nil {
		return err
	}
	if count > 0 {
		return gorm.ErrForeignKeyViolated
	}
	err = s.db.WithContext(ctx).Model(&curriculum.CoursePlan{}).
		Where("term_id = ? AND (date_from < ? OR date_to > ?)", term.ID, term.DateFrom, term.DateTo).Count(&count).Error
	if err != nil {
		return err
	}
	if count > 0 {
		return gorm.ErrForeignKeyViolated
	}
	return nil
}

func (s *Storage) workloadBalances(ctx context.Context) *gorm.DB {
	return s.db.WithContext(ctx).Model(&models.WorkloadItem{}).
		Select("workload_items.*, faculty_name, senior_from, COALESCE(balance.draft_hours, 0) AS draft_hours, COALESCE(balance.published_hours, 0) AS published_hours").
		Joins(`LEFT JOIN (SELECT cp.id AS plan_id, f.name AS faculty_name, f.senior_from FROM course_plans cp JOIN faculties f ON cp.faculty_id = f.id) faculty ON faculty.plan_id = workload_items.course_plan_id`).
		Joins(`LEFT JOIN LATERAL (
			SELECT SUM(p.hours) FILTER (WHERE e.status = ?) AS draft_hours,
			       SUM(p.hours) FILTER (WHERE e.status = ?) AS published_hours
			FROM workload_charges ch JOIN workload_placements p ON p.event_id = ch.event_id JOIN events e ON e.id = p.event_id
			WHERE ch.workload_id = workload_items.id AND e.deleted_at IS NULL
		) balance ON true`, scheduleenum.EventStatus_EVENT_STATUS_DRAFT, scheduleenum.EventStatus_EVENT_STATUS_PUBLISHED)
}

func (s *Storage) WorkloadsForEvent(ctx context.Context, eventID string) ([]models.WorkloadItem, error) {
	var rows []models.WorkloadItem
	err := s.workloadBalances(ctx).Joins("JOIN workload_charges ch ON ch.workload_id = workload_items.id").
		Where("ch.event_id = ?", eventID).Order("workload_items.id").Find(&rows).Error
	return rows, err
}

func (s *Storage) WorkloadPlacements(ctx context.Context, ids []string) ([]models.WorkloadPlacement, error) {
	var linked []models.WorkloadPlacement
	err := s.db.WithContext(ctx).Model(&models.WorkloadPlacement{}).
		Where("event_id IN ?", ids).Select("event_id, hours").Order("event_id").Find(&linked).Error
	return linked, err
}

func (s *Storage) PlacedDrafts(ctx context.Context, workloadIDs []string, dates []time.Time) ([]models.Event, error) {
	var drafts []models.Event
	err := s.events(ctx).Where("EXISTS (SELECT 1 FROM workload_charges ch WHERE ch.event_id = events.id AND ch.workload_id IN ?)", workloadIDs).
		Where("events.date IN ? AND events.status = ?", dates, scheduleenum.EventStatus_EVENT_STATUS_DRAFT).
		Find(&drafts).Error
	return drafts, err
}

// Include removed events so retrying the same revision can return its original result.
func (s *Storage) PlacementEvent(ctx context.Context, id string) (models.Event, error) {
	var event models.Event
	err := s.db.WithContext(ctx).Unscoped().Select("events.id, events.revision, events.status, events.deleted_at, events.series_id, events.department_id").
		Joins("JOIN workload_placements p ON p.event_id = events.id").Take(&event, "events.id = ?", id).Error
	return event, err
}

func (s *Storage) RemoveDraft(ctx context.Context, event models.Event) error {
	result := s.db.WithContext(ctx).Where("revision = ? AND status = ?", event.Revision, scheduleenum.EventStatus_EVENT_STATUS_DRAFT).
		Delete(&event)
	if result.Error == nil && result.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	return result.Error
}

func (s *Storage) PlacementByEvent(ctx context.Context, id string) (models.WorkloadPlacement, error) {
	var placement models.WorkloadPlacement
	err := s.db.WithContext(ctx).Take(&placement, "event_id = ?", id).Error
	return placement, err
}

func (s *Storage) PlacementsByRequest(ctx context.Context, key string) ([]models.WorkloadPlacement, error) {
	var rows []models.WorkloadPlacement
	err := s.db.WithContext(ctx).Where("request_id = ?", key).Order("ordinal").Find(&rows).Error
	return rows, err
}

func (s *Storage) InsertPlacements(ctx context.Context, rows []models.WorkloadPlacement, items []models.WorkloadItem) error {
	db := s.db.WithContext(ctx)
	if err := db.CreateInBatches(&rows, 100).Error; err != nil {
		return err
	}
	charges := make([]models.WorkloadCharge, 0, len(rows)*len(items))
	for _, row := range rows {
		for _, item := range items {
			charges = append(charges, models.WorkloadCharge{EventID: row.EventID, WorkloadID: item.ID})
		}
	}
	return db.CreateInBatches(&charges, 100).Error
}

func (s *Storage) Workload(ctx context.Context, termID string) ([]models.WorkloadItem, error) {
	var rows []models.WorkloadItem
	err := s.workloadBalances(ctx).Where("term_id = ?", termID).Order("date_from, subject_id, id").Find(&rows).Error
	return rows, err
}

func (s *Storage) LectureWorkload(ctx context.Context, termID, subjectID, instructorID string, date *time.Time) ([]models.WorkloadItem, error) {
	var rows []models.WorkloadItem
	query := s.workloadBalances(ctx).Where("term_id = ? AND type = ? AND subject_id = ?",
		termID, scheduleenum.EventType_EVENT_TYPE_LECTURE, subjectID)
	if instructorID != "" {
		query = query.Where("instructor_id = ?", instructorID)
	}
	if date != nil {
		query = query.Where("date_from <= ? AND date_to >= ?", *date, *date)
	}
	err := query.Order("id").Find(&rows).Error
	return rows, err
}

func (s *Storage) WorkloadByID(ctx context.Context, id string) (models.WorkloadItem, error) {
	var row models.WorkloadItem
	err := s.workloadBalances(ctx).Take(&row, "workload_items.id = ?", id).Error
	return row, err
}

func (s *Storage) WorkloadByIDs(ctx context.Context, ids []string) ([]models.WorkloadItem, error) {
	var rows []models.WorkloadItem
	err := s.workloadBalances(ctx).Where("workload_items.id IN ?", ids).Find(&rows).Error
	return rows, err
}

func (s *Storage) SaveWorkload(ctx context.Context, row *models.WorkloadItem) (bool, error) {
	db := s.db.WithContext(ctx)
	if row.Revision == 1 {
		result := db.Clauses(clause.OnConflict{DoNothing: true}).Create(row)
		return result.RowsAffected == 1, result.Error
	}
	result := db.Model(row).Where("revision = ? AND term_id = ?", row.Revision-1, row.TermID).
		Select("Revision", "DepartmentID", "InstructorID", "SubjectID", "Type", "Audiences", "DateFrom", "DateTo",
			"PlannedHours", "HoursPerClass", "DurationMinutes", "Equipment").Updates(row)
	return result.RowsAffected == 1, result.Error
}
