package storage

import (
	"context"
	"slices"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"dvgmu/schedula/internal/domain/models"
	scheduleenum "fesmu/contract/schedula/enum"
)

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

func (s *Storage) SeparateArchives(ctx context.Context, ids []string, year models.Term) error {
	if len(ids) == 0 {
		return nil
	}
	return s.db.WithContext(ctx).Exec("UPDATE terms SET separate_archive = true WHERE id IN ? AND academic_year = 0 AND date_from >= ? AND date_to <= ?", ids, year.DateFrom, year.DateTo).Error
}

func (s *Storage) Terms(ctx context.Context, day time.Time) ([]models.Term, error) {
	query := s.db.WithContext(ctx).Where("NOT separate_archive")
	if !day.IsZero() {
		query = query.Where("date_from <= ? AND date_to >= ?", day, day)
	}
	var terms []models.Term
	err := query.Order("date_from").Find(&terms).Error
	return terms, err
}

func (s *Storage) FirstTermInRange(ctx context.Context, from, to time.Time) (models.Term, error) {
	return firstTermInRange(s.db.WithContext(ctx).Where("NOT separate_archive"), from, to)
}

func firstTermInRange(query *gorm.DB, from, to time.Time) (models.Term, error) {
	var term models.Term
	err := query.Where("date_from <= ? AND date_to >= ?", to, from).Order("date_from").Limit(1).Find(&term).Error
	return term, err
}

func (s *Storage) PublicArchiveTerm(ctx context.Context, from, to time.Time, termIDs []string) (models.Term, error) {
	return firstTermInRange(s.db.WithContext(ctx).Where("id IN ?", termIDs), from, to)
}

func publicArchiveWindow(query *gorm.DB, from, to time.Time, termIDs []string) *gorm.DB {
	return calendarEventsInRange(query, from, to, false).
		Where("events.subject_id IS NOT NULL AND events.term_id IN ? AND events.start_minute IS NOT NULL AND events.duration_minutes > 0 AND EXTRACT(ISODOW FROM events.date) <> 7", termIDs)
}

func (s *Storage) PublicArchiveEvents(ctx context.Context, from, to time.Time, termIDs []string, group string) ([]models.Event, error) {
	query := publicArchiveWindow(s.events(ctx), from, to, termIDs)
	if group != "" {
		query = query.Where(audienceContainsGroup, group)
	}
	var events []models.Event
	err := query.Find(&events).Error
	return events, err
}

type ArchiveRoomOption struct {
	ID, Name, SiteID, SiteName, RoomNumber, Location string
}

type ArchiveOptions struct {
	Groups   []string
	Subjects []models.Subject
	Rooms    []ArchiveRoomOption
}

func (s *Storage) PublicArchiveOptions(ctx context.Context, from, to time.Time, termIDs []string) (ArchiveOptions, error) {
	var options ArchiveOptions
	window := func() *gorm.DB {
		return publicArchiveWindow(s.db.WithContext(ctx).Table("events").Where("events.deleted_at IS NULL"), from, to, termIDs)
	}
	if err := window().Joins("CROSS JOIN LATERAL jsonb_array_elements(NULLIF(events.audiences, 'null'::jsonb)) AS audience(value)").
		Select("DISTINCT COALESCE(audience.value ->> 'Group', '')").Scan(&options.Groups).Error; err != nil {
		return options, err
	}
	if err := window().Joins("JOIN subjects ON subjects.id = events.subject_id").
		Select("DISTINCT subjects.id, subjects.name, subjects.department_id").Scan(&options.Subjects).Error; err != nil {
		return options, err
	}
	err := window().Joins("LEFT JOIN event_rooms ON event_rooms.event_id = events.id").
		Joins("JOIN rooms ON rooms.id = COALESCE(event_rooms.room_id, events.room_id)").
		Joins("LEFT JOIN sites ON sites.id = rooms.site_id").
		Select(`DISTINCT rooms.id, rooms.name, rooms.site_id, sites.name AS site_name, rooms.room_number,
			CASE WHEN COALESCE(sites.name, '') = '' THEN COALESCE(NULLIF(sites.address, ''), rooms.location) ELSE '' END AS location`).Scan(&options.Rooms).Error
	return options, err
}

func (s *Storage) Periods(ctx context.Context, from, to time.Time, groups ...string) ([]models.AcademicPeriod, error) {
	var periods []models.AcademicPeriod
	query := s.db.WithContext(ctx).Where("date_from <= ? AND date_to >= ?", to, from)
	if len(groups) > 0 {
		query = query.Where(`"group" IN ?`, groups)
	}
	err := query.Order("date_from, id").Find(&periods).Error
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

func (s *Storage) GroupAvailability(ctx context.Context, dates []time.Time) (Catalog, error) {
	var c Catalog
	if len(dates) == 0 {
		return c, nil
	}
	if err := s.db.WithContext(ctx).Where("date IN ?", dates).Find(&c.Holidays).Error; err != nil {
		return c, err
	}
	var err error
	c.Periods, err = s.Periods(ctx, slices.MinFunc(dates, time.Time.Compare), slices.MaxFunc(dates, time.Time.Compare))
	return c, err
}

func (s *Storage) Availability(ctx context.Context, dates []time.Time) (Catalog, error) {
	c, err := s.GroupAvailability(ctx, dates)
	if err != nil || len(dates) == 0 {
		return c, err
	}
	db := s.db.WithContext(ctx)
	if err := db.Find(&c.TravelTimes).Error; err != nil {
		return c, err
	}
	err = db.Where("NOT cancelled AND date IN ?", dates).Order("date, start_minute, id").Find(&c.Bookings).Error
	if err == nil && s.portal != nil {
		err = s.appendHalls(ctx, dates, &c)
	}
	return c, err
}

func (s *Storage) Subject(ctx context.Context, id string) (models.Subject, error) {
	var subject models.Subject
	err := s.db.WithContext(ctx).Take(&subject, "id = ?", id).Error
	return subject, err
}

func (s *Storage) SubjectPlanOrSlotExists(ctx context.Context, id string) (bool, error) {
	var exists bool
	err := s.db.WithContext(ctx).Raw(`SELECT
		EXISTS (SELECT 1 FROM course_plans WHERE deleted_at IS NULL AND disciplines @> jsonb_build_array(jsonb_build_object('SubjectID', ?::text)))
		OR EXISTS (SELECT 1 FROM changes WHERE event_id IS NULL AND type = ? AND status = ? AND "after"->>'SubjectID' = ?)`,
		id, scheduleenum.ChangeType_CHANGE_TYPE_SLOT, scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING, id).Scan(&exists).Error
	return exists, err
}

func (s *Storage) DeleteSubject(ctx context.Context, id string) error {
	return s.db.WithContext(ctx).Delete(&models.Subject{ID: id}).Error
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
	c.Subjects, err = s.Subjects(ctx, SubjectFilter{})
	if err != nil {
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

type SubjectFilter struct {
	DepartmentID int32
	TermID       string
	FacultyID    string
	Course       int32
}

func (s *Storage) Subjects(ctx context.Context, filter SubjectFilter) ([]models.Subject, error) {
	query := s.db.WithContext(ctx)
	if filter.DepartmentID != 0 {
		query = query.Where("department_id = ?", filter.DepartmentID)
	}
	if filter.TermID != "" {
		ids := s.coursePlansQuery(ctx, filter.TermID, filter.FacultyID, filter.Course).
			Select("jsonb_array_elements(disciplines)->>'SubjectID'")
		query = query.Where("id IN (?)", ids)
	}
	var subjects []models.Subject
	err := query.Order("name, id").Find(&subjects).Error
	return subjects, err
}

func (s *Storage) EventReferences(ctx context.Context, termIDs, subjectIDs, roomIDs []string) (Catalog, error) {
	var c Catalog
	db := s.db.WithContext(ctx)
	if err := db.Where("id IN ?", termIDs).Find(&c.Terms).Error; err != nil {
		return c, err
	}
	if err := db.Where("id IN ?", subjectIDs).Find(&c.Subjects).Error; err != nil {
		return c, err
	}
	if len(roomIDs) == 0 {
		return c, nil
	}
	err := s.activeRooms(ctx).Where("rooms.id IN ?", roomIDs).Find(&c.Rooms).Error
	return c, err
}

func (s *Storage) Rooms(ctx context.Context) ([]models.Room, error) {
	var rooms []models.Room
	err := s.activeRooms(ctx).Find(&rooms).Error
	return rooms, err
}

func (s *Storage) LectureHalls(ctx context.Context, ids []string) ([]models.Room, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	var rooms []models.Room
	err := s.activeRooms(ctx).Where("rooms.id IN ? AND rooms.id <> ?", ids, models.RemoteRoomID).
		Where(`NOT COALESCE("Site".archived, false)`).
		Where("NOT EXISTS (SELECT 1 FROM department_rooms WHERE room_id = rooms.id)").
		Find(&rooms).Error
	return rooms, err
}

func (s *Storage) activeRooms(ctx context.Context) *gorm.DB {
	return s.db.WithContext(ctx).Model(&models.Room{}).Joins("Site").Where("NOT rooms.retired").Order("rooms.name, rooms.id")
}

func (s *Storage) CatalogForValidation(ctx context.Context, changes Catalog) (Catalog, error) {
	var c Catalog
	db := s.db.WithContext(ctx)
	var terms []string
	for _, term := range changes.Terms {
		terms = append(terms, term.ID)
	}
	for _, period := range changes.Periods {
		terms = append(terms, period.TermID)
	}
	if len(terms) > 0 || len(changes.Holidays) > 0 {
		var err error
		c.Terms, err = s.Terms(ctx, time.Time{})
		if err != nil {
			return c, err
		}
	}
	if len(terms) > 0 {
		if err := db.Where("term_id IN ?", terms).Find(&c.Periods).Error; err != nil {
			return c, err
		}
	}
	var rooms []string
	var dates []time.Time
	for _, booking := range changes.Bookings {
		if !booking.Cancelled {
			rooms = append(rooms, booking.RoomID)
			dates = append(dates, booking.Date)
		}
	}
	if len(dates) == 0 {
		return c, nil
	}
	if err := db.Where("id IN ? AND NOT retired", rooms).Find(&c.Rooms).Error; err != nil {
		return c, err
	}
	if err := db.Where("date IN ?", dates).Find(&c.Holidays).Error; err != nil {
		return c, err
	}
	err := db.Where("room_id IN ? AND date IN ? AND NOT cancelled", rooms, dates).Find(&c.Bookings).Error
	return c, err
}

func (s *Storage) SaveCatalog(ctx context.Context, c Catalog) error {
	db := s.db.WithContext(ctx)
	for rooms := range slices.Chunk(c.Rooms, 1000) {
		if err := checkCatalogRoomSites(db, rooms); err != nil {
			return err
		}
	}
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
			`(rooms.name,rooms.site_id,rooms.capacity,rooms.equipment,rooms.opens_at,rooms.closes_at) IS DISTINCT FROM (excluded.name,excluded.site_id,excluded.capacity,excluded.equipment,excluded.opens_at,excluded.closes_at)
			OR (rooms.retired AND rooms.directory_revision = 0 AND NOT rooms.directory_pending)`)}}}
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

func checkCatalogRoomSites(db *gorm.DB, rooms []models.Room) error {
	pairs := make([][]any, len(rooms))
	for i, room := range rooms {
		pairs[i] = []any{room.ID, room.SiteID}
	}
	requested := clause.Expr{SQL: "VALUES ?", Vars: []any{pairs}, WithoutParentheses: true}
	var blocked bool
	err := db.Raw(`SELECT EXISTS (
		SELECT 1 FROM (?) AS requested(room_id, site_id)
		JOIN sites s ON s.id = requested.site_id
		WHERE s.archived AND NOT EXISTS (
			SELECT 1 FROM rooms r WHERE r.id = requested.room_id AND r.site_id = s.id AND r.directory_revision > 0
		))`, requested).Scan(&blocked).Error
	if err != nil {
		return err
	}
	if blocked {
		return archivedSiteError()
	}
	return nil
}

func insertCatalog[T any](db *gorm.DB, rows []T) error {
	if len(rows) == 0 {
		return nil
	}
	return db.Clauses(clause.OnConflict{UpdateAll: true}).CreateInBatches(&rows, 100).Error
}

func (s *Storage) ValidateTerms(ctx context.Context, terms []models.Term) error {
	if len(terms) == 0 {
		return nil
	}
	ids := make([]string, 0, len(terms))
	for _, term := range terms {
		ids = append(ids, term.ID)
	}
	var outside bool
	err := s.db.WithContext(ctx).Raw(`SELECT EXISTS (
		SELECT 1 FROM terms t WHERE t.id IN ? AND (
			EXISTS (SELECT 1 FROM events e WHERE e.term_id = t.id AND e.deleted_at IS NULL AND e.date NOT BETWEEN t.date_from AND t.date_to)
			OR EXISTS (SELECT 1 FROM workload_items w WHERE w.term_id = t.id AND w.deleted_at IS NULL AND (w.date_from < t.date_from OR w.date_to > t.date_to))
			OR EXISTS (SELECT 1 FROM course_plans p WHERE p.term_id = t.id AND p.deleted_at IS NULL AND (p.date_from < t.date_from OR p.date_to > t.date_to))
		))`, ids).Scan(&outside).Error
	if err != nil {
		return err
	}
	if outside {
		return gorm.ErrForeignKeyViolated
	}
	return nil
}
