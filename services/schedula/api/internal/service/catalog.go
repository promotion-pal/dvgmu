package service

import (
	"context"
	"errors"
	"maps"
	"slices"
	"strings"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"gorm.io/gorm"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	pb "fesmu/contract/schedula/entity"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

type catalog struct {
	storage.Catalog
	terms           map[string]models.Term
	subjects        map[string]models.Subject
	rooms           map[string]models.Room
	periods         map[[3]string][]models.AcademicPeriod
	periodSubgroups map[[2]string][]string
	holidays        map[time.Time]string
	travel          map[[2]string]int32
	bookings        map[time.Time][]models.Booking
}

func eventCatalog(ctx context.Context, store *storage.Storage, term, subject string, rooms ...string) (catalog, error) {
	rows, err := store.EventReferences(ctx, []string{term}, []string{subject}, rooms)
	if err != nil {
		return catalog{}, err
	}
	return catalogFromRows(rows), nil
}

func catalogFromRows(rows storage.Catalog) catalog {
	c := catalog{
		Catalog: rows, terms: make(map[string]models.Term), subjects: make(map[string]models.Subject),
		periodSubgroups: make(map[[2]string][]string),
		rooms:           make(map[string]models.Room), periods: make(map[[3]string][]models.AcademicPeriod), holidays: make(map[time.Time]string),
		travel: make(map[[2]string]int32), bookings: make(map[time.Time][]models.Booking),
	}
	for _, term := range rows.Terms {
		c.terms[term.ID] = term
	}
	for _, subject := range rows.Subjects {
		c.subjects[subject.ID] = subject
	}
	for _, room := range rows.Rooms {
		c.rooms[room.ID] = room
	}
	for _, period := range rows.Periods {
		scope := [3]string{period.TermID, period.Group, period.Subgroup}
		if period.Subgroup != "" && len(c.periods[scope]) == 0 {
			group := [2]string{period.TermID, period.Group}
			c.periodSubgroups[group] = append(c.periodSubgroups[group], period.Subgroup)
		}
		c.periods[scope] = append(c.periods[scope], period)
	}
	for _, holiday := range rows.Holidays {
		c.holidays[holiday.Date] = holiday.Name
	}
	for _, travel := range rows.TravelTimes {
		c.travel[[2]string{travel.FromSiteID, travel.ToSiteID}] = travel.Minutes
	}
	for _, booking := range rows.Bookings {
		if !booking.Cancelled {
			c.bookings[booking.Date] = append(c.bookings[booking.Date], booking)
		}
	}
	return c
}

func (c catalog) event(in *pb.EventInput) (models.Event, error) {
	if in == nil {
		return models.Event{}, invalid("укажите параметры занятия")
	}
	term, ok := c.terms[in.TermId]
	if !ok {
		return models.Event{}, invalid("выберите семестр")
	}
	subject, ok := c.subjects[in.SubjectId]
	if !ok {
		return models.Event{}, invalid("выберите дисциплину из справочника")
	}
	if in.Type < scheduleenum.EventType_EVENT_TYPE_LECTURE || in.Type > scheduleenum.EventType_EVENT_TYPE_CYCLE {
		return models.Event{}, invalid("выберите тип события")
	}
	if len(in.Audiences) == 0 || len(in.Audiences) > 50 || in.ExpectedAttendance < 0 || in.DurationMinutes < 0 || in.DurationMinutes > 1440 {
		return models.Event{}, invalid("проверьте группы, длительность и число участников")
	}
	e := models.Event{
		TermID: term.ID, SubjectID: subject.ID, Subject: subject, Type: in.Type,
		InstructorID: strings.TrimSpace(in.InstructorId), Department: strings.TrimSpace(in.Department),
		DurationMinutes: in.DurationMinutes, ExpectedAttendance: in.ExpectedAttendance,
		MeetingPoint: strings.TrimSpace(in.MeetingPoint), Equipment: in.Equipment,
	}
	seen := make(map[[2]string]struct{}, len(in.Audiences))
	courses := make(map[string]int32)
	for _, input := range in.Audiences {
		a := audience(input)
		if !validAudience(a) {
			return models.Event{}, invalid("укажите группу и курс")
		}
		key := [2]string{a.Group, a.Subgroup}
		if _, exists := seen[key]; exists {
			return models.Event{}, invalid("группа или подгруппа указана несколько раз")
		}
		if course := courses[a.Group]; course != 0 && course != a.Course {
			return models.Event{}, invalid("одна группа должна относиться к одному курсу")
		}
		courses[a.Group] = a.Course
		seen[key] = struct{}{}
		e.Audiences = append(e.Audiences, a)
	}
	return c.withSlot(e, in, term)
}

func (c catalog) withSlot(e models.Event, in *pb.EventInput, term models.Term) (models.Event, error) {
	if in.Date != "" {
		d, err := date(in.Date)
		if err != nil {
			return models.Event{}, err
		}
		if d.Before(term.DateFrom) || d.After(term.DateTo) {
			return models.Event{}, invalid("дата занятия выходит за границы семестра")
		}
		e.Date = &d
	}
	if in.StartMinute != nil {
		if e.Date == nil || !validTime(*in.StartMinute, in.DurationMinutes) {
			return models.Event{}, invalid("время и длительность должны укладываться в один день")
		}
		e.StartMinute = in.StartMinute
	}
	if in.RoomId != "" {
		room, ok := c.rooms[in.RoomId]
		if !ok {
			return models.Event{}, invalid("выберите площадку из справочника")
		}
		e.RoomID, e.Room = &room.ID, room
	}
	return e, nil
}

func validTime(start, duration int32) bool {
	return start >= 0 && start < 1440 && duration > 0 && duration <= 1440-start
}

func audience(in *pb.Audience) models.Audience {
	return models.Audience{Group: strings.TrimSpace(in.GetGroup()), Subgroup: strings.TrimSpace(in.GetSubgroup()), Course: in.GetCourse()}
}

func validAudience(a models.Audience) bool {
	return a.Group != "" && len(a.Group) <= 128 && len(a.Subgroup) <= 128 && a.Course >= 1 && a.Course <= 6
}

func (s *Service) AssignSubgroup(ctx context.Context, studentID, group string, in *rpc.SubgroupAssignment) error {
	from, err := date(in.GetDateFrom())
	if err != nil {
		return err
	}
	to, err := date(in.GetDateTo())
	if err != nil {
		return err
	}
	if to.Before(from) {
		return invalid("дата окончания раньше даты начала назначения")
	}
	subgroup := strings.TrimSpace(in.GetSubgroup())
	if studentID == "" || group == "" || subgroup == "" || len(group) > 128 || len(subgroup) > 128 {
		return invalid("укажите студента, группу и подгруппу")
	}
	row := models.SubgroupMembership{StudentID: studentID, Group: group, Subgroup: subgroup, DateFrom: from, DateTo: to}
	return s.store.Write(ctx, func(tx *storage.Storage) error {
		saved, err := tx.AssignSubgroup(ctx, row)
		if err != nil {
			return err
		}
		if !saved {
			return invalid("период пересекается с другим назначением студента в этой группе")
		}
		return nil
	})
}

func (s *Service) SaveCatalog(ctx context.Context, input *pb.Catalog) error {
	_, err := s.SaveCatalogWithSync(ctx, input)
	return err
}

func (s *Service) SaveCatalogWithSync(ctx context.Context, input *pb.Catalog) (*rpc.CatalogSaveResponse, error) {
	rows, err := s.saveCatalog(ctx, input)
	if err != nil {
		return nil, err
	}
	result := &rpc.CatalogSaveResponse{}
	if len(rows.Rooms) == 0 && len(rows.Sites) == 0 {
		return result, nil
	}
	switch err := s.store.ConfirmFacilities(ctx, rows.Rooms, rows.Sites); connect.CodeOf(err) {
	case connect.CodeAborted:
		result.FacilitiesWarning = "Справочник сохранён. Помещение или корпус изменились в реестре. Обновите данные."
	case connect.CodeFailedPrecondition:
		result.FacilitiesWarning = "Помещение не сохранено в реестре. Корпус или клиническая база находится в архиве."
	default:
		if err != nil {
			result.FacilitiesWarning = "Справочник сохранён. Синхронизация помещений и корпусов пока не подтверждена."
		}
	}
	return result, nil
}

func (s *Service) saveCatalog(ctx context.Context, input *pb.Catalog) (storage.Catalog, error) {
	if input == nil {
		return storage.Catalog{}, invalid("передайте справочники")
	}
	var rows storage.Catalog
	for _, in := range input.Terms {
		from, to, err := dateRange(in.GetDateFrom(), in.GetDateTo(), 370)
		if err != nil {
			return storage.Catalog{}, err
		}
		if !named(in.Id, in.Name) {
			return storage.Catalog{}, invalid("укажите код и название семестра")
		}
		if y := in.AcademicYear; y != 0 && (y < 1900 || y > 9998 || int(y) != from.Year() || from.Month() != time.September || from.Day() != 1 || !to.Equal(from.AddDate(1, 0, -1))) {
			return storage.Catalog{}, invalid("учебный год должен начинаться 1 сентября и завершаться 31 августа следующего года")
		}
		rows.Terms = append(rows.Terms, models.Term{ID: in.Id, AcademicYear: in.AcademicYear, Name: in.Name, DateFrom: from, DateTo: to})
	}
	for _, in := range input.Subjects {
		if !named(in.GetId(), in.GetName()) {
			return storage.Catalog{}, invalid("укажите идентификатор и название дисциплины")
		}
		if (in.DepartmentId != 0 || in.ExpectedName != "") && !IsDepartment(in.DepartmentId) {
			return storage.Catalog{}, invalid("выберите кафедру дисциплины")
		}
		rows.Subjects = append(rows.Subjects, models.Subject{ID: in.Id, Name: strings.TrimSpace(in.Name), DepartmentID: in.DepartmentId})
	}
	for _, in := range input.Sites {
		if in.GetId() == models.RemoteRoomID {
			continue
		}
		if !named(in.GetId(), in.GetName()) || strings.TrimSpace(in.Address) == "" {
			return storage.Catalog{}, invalid("укажите код, название и адрес корпуса")
		}
		rows.Sites = append(rows.Sites, models.Site{ID: in.Id, Name: in.Name, Address: in.Address, MeetingPoint: in.MeetingPoint, Clinical: in.Clinical})
	}
	for _, in := range input.Rooms {
		if in.GetId() == models.RemoteRoomID {
			continue
		}
		if !named(in.GetId(), in.GetName()) || in.GetSite().GetId() == "" || in.GetSite().GetId() == models.RemoteRoomID ||
			in.Capacity <= 0 || in.OpensAt < 0 || in.ClosesAt <= in.OpensAt || in.ClosesAt > 1440 {
			return storage.Catalog{}, invalid("укажите корпус, вместимость и часы работы площадки")
		}
		rows.Rooms = append(rows.Rooms, models.Room{ID: in.Id, Name: in.Name, SiteID: in.Site.Id, Capacity: in.Capacity, Equipment: in.Equipment, OpensAt: in.OpensAt, ClosesAt: in.ClosesAt})
	}
	for _, in := range input.Periods {
		from, to, err := dateRange(in.GetDateFrom(), in.GetDateTo(), 370)
		if err != nil {
			return storage.Catalog{}, err
		}
		a := audience(in.Audience)
		if !named(in.Id, in.TermId) || !validAudience(a) || in.Type < scheduleenum.PeriodType_PERIOD_TYPE_CLASSES || in.Type > scheduleenum.PeriodType_PERIOD_TYPE_HOLIDAYS {
			return storage.Catalog{}, invalid("укажите семестр, группу и тип учебного периода")
		}
		rows.Periods = append(rows.Periods, models.AcademicPeriod{
			ID: in.Id, TermID: in.TermId, Group: a.Group, Subgroup: a.Subgroup, Course: a.Course,
			Type: in.Type, DateFrom: from, DateTo: to,
		})
	}
	for _, in := range input.Holidays {
		d, err := date(in.GetDate())
		if err != nil {
			return storage.Catalog{}, err
		}
		if strings.TrimSpace(in.Name) == "" {
			return storage.Catalog{}, invalid("укажите название праздника")
		}
		rows.Holidays = append(rows.Holidays, models.Holiday{Date: d, Name: in.Name})
	}
	for _, in := range input.TravelTimes {
		if !named(in.GetFromSiteId(), in.GetToSiteId()) || in.FromSiteId == in.ToSiteId || in.Minutes < 0 || in.Minutes > 1440 {
			return storage.Catalog{}, invalid("укажите разные корпуса и время перехода")
		}
		rows.TravelTimes = append(rows.TravelTimes, models.TravelTime{FromSiteID: in.FromSiteId, ToSiteID: in.ToSiteId, Minutes: in.Minutes})
	}
	for _, in := range input.Bookings {
		d, err := date(in.GetDate())
		if err != nil {
			return storage.Catalog{}, err
		}
		if !named(in.Id, in.Title) || in.RoomId == "" || !validTime(in.StartMinute, in.DurationMinutes) {
			return storage.Catalog{}, invalid("укажите площадку, название и время брони")
		}
		if in.RoomId == models.RemoteRoomID {
			return storage.Catalog{}, invalid("дистанционная аудитория не требует бронирования")
		}
		rows.Bookings = append(rows.Bookings, models.Booking{
			ID: in.Id, RoomID: in.RoomId, Date: d, StartMinute: in.StartMinute, DurationMinutes: in.DurationMinutes,
			Title: in.Title, Cancelled: in.Cancelled,
		})
	}

	err := s.store.WriteWithRooms(ctx, func(tx *storage.Storage) error {
		for i, subject := range rows.Subjects {
			if subject.DepartmentID == 0 {
				continue
			}
			expected := input.Subjects[i]
			saved, err := tx.ReassignSubject(ctx, subject, expected.ExpectedDepartmentId, expected.ExpectedName)
			if err != nil {
				return err
			}
			if !saved {
				return planConflict("дисциплина изменилась или удалена, обновите справочник")
			}
		}
		if len(rows.Terms) > 0 {
			existing, err := tx.Terms(ctx, time.Time{})
			if err != nil {
				return err
			}
			for _, next := range rows.Terms {
				if next.AcademicYear != 0 {
					if slices.Contains(s.publicArchiveTerms, next.ID) {
						return invalid("публичный архив не может быть учебным годом")
					}
					if err := tx.SeparateArchives(ctx, s.publicArchiveTerms, next); err != nil {
						return err
					}
				}
				for _, prev := range existing {
					if prev.ID == next.ID && prev.AcademicYear != next.AcademicYear {
						return invalid("нельзя менять учебный год сохранённого периода")
					}
				}
			}
		}
		previouslyCovered, err := tx.HolidaysInTerms(ctx, rows.Terms)
		if err != nil {
			return err
		}
		if len(rows.Periods) > 0 {
			ids := make([]string, 0, len(rows.Periods))
			for _, row := range rows.Periods {
				ids = append(ids, row.ID)
			}
			owned, err := tx.InheritedPeriods(ctx, ids)
			if err != nil {
				return err
			}
			byID := make(map[string]models.AcademicPeriod, len(owned))
			for _, row := range owned {
				byID[row.ID] = row
			}
			manual := rows.Periods[:0]
			for _, row := range rows.Periods {
				if original, ok := byID[row.ID]; ok {
					if !proto.Equal(periodProto(original), periodProto(row)) {
						return invalid("измените наследуемый КУГ в учебном плане курса")
					}
				} else {
					manual = append(manual, row)
				}
			}
			rows.Periods = manual
		}
		if err := tx.SaveCatalog(ctx, rows); err != nil {
			return err
		}
		checks, err := tx.CatalogForValidation(ctx, rows)
		if err != nil {
			return err
		}
		c := catalogFromRows(checks)
		for _, holiday := range slices.Concat(rows.Holidays, previouslyCovered) {
			if !slices.ContainsFunc(c.Terms, func(term models.Term) bool {
				return !holiday.Date.Before(term.DateFrom) && !holiday.Date.After(term.DateTo)
			}) {
				return invalid("дата праздника " + holiday.Date.Format(time.DateOnly) + " не входит ни в один семестр")
			}
		}
		for _, period := range c.Periods {
			term := c.terms[period.TermID]
			if period.DateFrom.Before(term.DateFrom) || period.DateTo.After(term.DateTo) {
				return invalid("учебный период выходит за границы семестра")
			}
		}
		for _, period := range rows.Periods {
			if slices.ContainsFunc(c.Periods, func(other models.AcademicPeriod) bool { return periodsOverlap(period, other) }) {
				return invalid("учебные периоды одной группы или подгруппы пересекаются")
			}
		}
		if err := tx.ValidateTerms(ctx, rows.Terms); err != nil {
			return err
		}
		var bookingDates []time.Time
		var bookingRooms []string
		for _, booking := range rows.Bookings {
			if !booking.Cancelled {
				bookingDates = append(bookingDates, booking.Date)
				bookingRooms = append(bookingRooms, booking.RoomID)
			}
		}
		occupied, err := tx.PlannerEvents(ctx, bookingDates, nil, nil, bookingRooms)
		if err != nil {
			return err
		}
		events := eventsByDate(occupied)
		for _, booking := range rows.Bookings {
			if booking.Cancelled {
				continue
			}
			room := c.rooms[booking.RoomID]
			end := booking.StartMinute + booking.DurationMinutes
			if room.ID == "" || room.Unavailable(&booking.Date) != "" || booking.StartMinute < room.OpensAt || end > room.ClosesAt || c.holidays[booking.Date] != "" {
				return invalid("площадка недоступна во время брони")
			}
			for _, other := range c.bookings[booking.Date] {
				if other.ID != booking.ID && other.RoomID == booking.RoomID && intersects(booking.StartMinute, end, other.StartMinute, other.StartMinute+other.DurationMinutes) {
					return alreadyBooked()
				}
			}
			for _, event := range events[booking.Date] {
				if event.Status == draft && !event.LectureHallAssigned {
					continue
				}
				if _, used := event.RoomUse(booking.RoomID); used && intersects(booking.StartMinute, end, *event.StartMinute, event.EndMinute()) {
					return alreadyBooked()
				}
			}
		}
		return nil
	})
	if errors.Is(err, gorm.ErrDuplicatedKey) && len(rows.Subjects) == 1 && proto.Equal(input, &pb.Catalog{Subjects: input.Subjects}) {
		return storage.Catalog{}, planConflict("дисциплина с таким названием уже есть в справочнике")
	}
	return rows, err
}

func (s *Service) Terms(ctx context.Context, value string) ([]*pb.Term, error) {
	var day time.Time
	if value != "" {
		var err error
		day, err = date(value)
		if err != nil {
			return nil, err
		}
	}
	terms, err := s.store.Terms(ctx, day)
	if err != nil {
		return nil, err
	}
	return termsProto(terms), nil
}

func (s *Service) Holidays(ctx context.Context, first, last string) ([]*pb.Holiday, error) {
	from, err := date(first)
	if err != nil {
		return nil, err
	}
	to, err := date(last)
	if err != nil {
		return nil, err
	}
	if to.Before(from) {
		return nil, invalid("дата окончания не может быть раньше даты начала")
	}
	holidays, err := s.store.Holidays(ctx, from, to)
	if err != nil {
		return nil, err
	}
	return holidaysProto(holidays), nil
}

func (s *Service) DeleteHoliday(ctx context.Context, termID, value string) error {
	day, err := date(value)
	if err != nil {
		return err
	}
	return s.store.Write(ctx, func(tx *storage.Storage) error {
		term, err := tx.FirstTermInRange(ctx, day, day)
		if err != nil {
			return err
		}
		if term.ID == "" || term.ID != termID {
			return invalid("дата праздника не входит в указанный семестр")
		}
		return tx.DeleteHoliday(ctx, day)
	})
}

func (s *Service) DeleteSubject(ctx context.Context, in *rpc.SubjectDeleteRequest) error {
	id := in.GetSubjectId()
	if !named(id, in.GetExpectedName()) {
		return invalid("укажите дисциплину для удаления")
	}
	return s.store.Write(ctx, func(tx *storage.Storage) error {
		subject, err := tx.Subject(ctx, id)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if subject.Name != in.ExpectedName || subject.DepartmentID != in.ExpectedDepartmentId {
			return planConflict("дисциплина изменилась, обновите справочник")
		}
		used, err := tx.SubjectPlanOrSlotExists(ctx, id)
		if err != nil {
			return err
		}
		if used {
			return planConflict("дисциплина используется в учебном плане или открытой заявке на новое занятие")
		}
		err = tx.DeleteSubject(ctx, id)
		if errors.Is(err, gorm.ErrForeignKeyViolated) {
			return planConflict("дисциплина связана с нагрузкой или занятиями, включая их историю")
		}
		return err
	})
}

func periodsOverlap(a, b models.AcademicPeriod) bool {
	return a.ID != b.ID && a.TermID == b.TermID && a.Group == b.Group && a.Subgroup == b.Subgroup &&
		!a.DateFrom.After(b.DateTo) && !b.DateFrom.After(a.DateTo)
}

func named(id, name string) bool {
	return id == strings.TrimSpace(id) && id != "" && len(id) <= 128 && strings.TrimSpace(name) != ""
}

func alreadyBooked() error {
	return connect.NewError(connect.CodeFailedPrecondition, errors.New("площадка уже занята"))
}

func (s *Service) StudentGroupOptions(ctx context.Context) ([]*rpc.StudentGroupOption, error) {
	groups, err := s.groups(ctx)
	if err != nil {
		return nil, err
	}
	options := make(map[string]*rpc.StudentGroupOption)
	for _, group := range groups {
		code := strings.TrimSpace(group.Code)
		if code == "" {
			continue
		}
		option := options[code]
		if option == nil {
			option = &rpc.StudentGroupOption{Group: code}
			options[code] = option
		}
		if group.Course >= 1 && group.Course <= 6 && !slices.Contains(option.Courses, group.Course) {
			option.Courses = append(option.Courses, group.Course)
		}
	}
	if len(options) == 0 {
		return nil, nil
	}
	codes := slices.Sorted(maps.Keys(options))
	subgroups, err := s.store.Subgroups(ctx, codes)
	if err != nil {
		return nil, err
	}
	for _, subgroup := range subgroups {
		option := options[subgroup.Group]
		option.Subgroups = append(option.Subgroups, subgroup.Subgroup)
	}
	result := make([]*rpc.StudentGroupOption, 0, len(codes))
	for _, code := range codes {
		option := options[code]
		slices.Sort(option.Courses)
		slices.Sort(option.Subgroups)
		result = append(result, option)
	}
	return result, nil
}

func (s *Service) CatalogOptions(ctx context.Context, actor Actor, summaryOnly bool) (*rpc.CatalogFetchResponse, error) {
	c, err := s.Catalog(ctx, actor.CanEditCatalog && !summaryOnly)
	if err != nil {
		return nil, err
	}
	out := &rpc.CatalogFetchResponse{Catalog: c, AcademicDurations: AcademicDurations()}
	if actor.CanEdit || actor.CanEditCatalog {
		out.DepartmentRooms, err = s.departmentRoomLinks(ctx)
		if err != nil {
			return nil, err
		}
	}
	if actor.CanEdit || actor.CanEditCatalog || actor.CanFindSlots {
		out.StudentGroups, err = s.StudentGroupOptions(ctx)
	}
	return out, err
}

func (s *Service) ProjectCatalog(ctx context.Context, actor Actor, in *rpc.CatalogFetchRequest) (*rpc.CatalogFetchResponse, error) {
	projection := in.Projection
	switch projection {
	case rpc.CatalogProjection_CATALOG_PROJECTION_SUBJECTS, rpc.CatalogProjection_CATALOG_PROJECTION_WORKLOAD, rpc.CatalogProjection_CATALOG_PROJECTION_PLANNER:
	default:
		return nil, invalid("неизвестный состав справочника")
	}
	if in.DepartmentId != 0 && !IsDepartment(in.DepartmentId) {
		return nil, invalid("выберите кафедру")
	}
	plan := in.CoursePlan
	if plan != nil {
		if err := validateCoursePlanFilter(plan); err != nil {
			return nil, err
		}
	}
	subjects, err := s.store.Subjects(ctx, storage.SubjectFilter{
		DepartmentID: in.DepartmentId, TermID: plan.GetTermId(), FacultyID: plan.GetFacultyId(), Course: plan.GetCourse(),
	})
	if err != nil {
		return nil, err
	}
	out := &rpc.CatalogFetchResponse{Catalog: &pb.Catalog{Subjects: catalogSubjects(subjects)}}
	if projection == rpc.CatalogProjection_CATALOG_PROJECTION_SUBJECTS {
		return out, nil
	}
	out.Catalog.Terms, err = s.Terms(ctx, "")
	if err != nil {
		return nil, err
	}
	if projection == rpc.CatalogProjection_CATALOG_PROJECTION_WORKLOAD {
		out.AcademicDurations = AcademicDurations()
		if actor.CanEdit || actor.CanEditCatalog {
			out.StudentGroups, err = s.StudentGroupOptions(ctx)
		}
	}
	return out, err
}

func (s *Service) Catalog(ctx context.Context, canEdit bool) (*pb.Catalog, error) {
	if err := s.store.RefreshRooms(ctx); err != nil {
		return nil, err
	}
	c, err := s.store.Catalog(ctx, canEdit)
	if err != nil {
		return nil, err
	}
	result := &pb.Catalog{Terms: termsProto(c.Terms), Subjects: catalogSubjects(c.Subjects)}
	if canEdit {
		for _, t := range result.Terms {
			t.PublicArchive = slices.Contains(s.publicArchiveTerms, t.Id)
		}
	}
	for _, site := range c.Sites {
		result.Sites = append(result.Sites, siteProto(site))
	}
	for _, room := range c.Rooms {
		result.Rooms = append(result.Rooms, roomProto(room))
	}
	if !canEdit {
		return result, nil
	}
	for _, period := range c.Periods {
		result.Periods = append(result.Periods, periodProto(period))
	}
	result.Holidays = holidaysProto(c.Holidays)
	for _, travel := range c.TravelTimes {
		result.TravelTimes = append(result.TravelTimes, &pb.TravelTime{FromSiteId: travel.FromSiteID, ToSiteId: travel.ToSiteID, Minutes: travel.Minutes})
	}
	for _, booking := range c.Bookings {
		result.Bookings = append(result.Bookings, &pb.Booking{
			Id: booking.ID, RoomId: booking.RoomID, Date: booking.Date.Format(time.DateOnly),
			StartMinute: booking.StartMinute, DurationMinutes: booking.DurationMinutes, Title: booking.Title, Cancelled: booking.Cancelled,
		})
	}
	return result, nil
}

func catalogSubjects(subjects []models.Subject) []*pb.Subject {
	var result []*pb.Subject
	for _, subject := range subjects {
		result = append(result, &pb.Subject{Id: subject.ID, Name: subject.Name, DepartmentId: subject.DepartmentID})
	}
	return result
}

func termsProto(terms []models.Term) []*pb.Term {
	var result []*pb.Term
	for _, term := range terms {
		result = append(result, &pb.Term{
			Id: term.ID, AcademicYear: term.AcademicYear, Name: term.Name, DateFrom: term.DateFrom.Format(time.DateOnly), DateTo: term.DateTo.Format(time.DateOnly),
		})
	}
	return result
}

func holidaysProto(holidays []models.Holiday) []*pb.Holiday {
	var result []*pb.Holiday
	for _, holiday := range holidays {
		result = append(result, &pb.Holiday{Date: holiday.Date.Format(time.DateOnly), Name: holiday.Name})
	}
	return result
}
