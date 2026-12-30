package storage

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"time"

	"dvgmu/tasks/internal/domain/models"
	rooms "fesmu/contract/facilities/service"
	rc "fesmu/contract/roomcalendar"
	"fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"gorm.io/gorm"
)

var ErrBookingTaken = errors.New("Помещение уже занято. Выберите другое время.")
var ErrBookingInvalid = errors.New("Проверьте помещение, дату, часы работы и выбранное оборудование.")
var ErrBookingConfig = errors.New("Проверьте поля и конечные действия маршрута бронирования.")
var ErrBookingSchedule = errors.New("Не удалось проверить расписание помещения. Повторите попытку.")

func (s *TaskStorage) ConfigureCalendar(url, token string) {
	if token != "" {
		s.schedule = &rc.Client{URL: url, Token: token}
	}
}
func (s *TaskStorage) MountCalendar(mux *http.ServeMux) {
	if s.schedule == nil {
		return
	}
	rc.Handle(mux, rc.Bookings, s.schedule.Token, func(ctx context.Context, in rc.Request) (slots []rc.Slot, err error) {
		err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			if in.Guard {
				slices.Sort(in.Rooms)
				for _, id := range in.Rooms {
					if e := lockCalendar(tx, id); e != nil {
						return e
					}
				}
			}
			slots, err = reserved(tx, in)
			return err
		})
		return
	})
}

// Schedula takes its publication lock before calling back for a guarded snapshot.
// Hold our room lock through task commit, including the guarded published-lessons read.
func lockCalendar(tx *gorm.DB, room string) error {
	return tx.Exec("SELECT pg_advisory_xact_lock(hashtextextended(?, 731445254))", room).Error
}

// The task itself is the source of truth for both pending and confirmed slots.
func reserved(tx *gorm.DB, in rc.Request) (out []rc.Slot, err error) {
	q := tx.Table("task_room_bookings b").Joins("JOIN tasks t ON t.id=b.task_id").
		Select(`b.task_id AS booking_id,b.room_id AS room,to_char(b.booking_day,'YYYY-MM-DD') AS date,b.start_minute AS start,b.end_minute AS "end",t.completed_at IS NULL AS pending`).
		Where("(t.completed_at IS NULL OR b.confirmed)")
	if len(in.Rooms) > 0 {
		q = q.Where("b.room_id IN ?", in.Rooms)
	}
	if in.From != "" {
		q = q.Where("b.booking_day >= ?", in.From)
	}
	if in.To != "" {
		q = q.Where("b.booking_day <= ?", in.To)
	}
	err = q.Scan(&out).Error
	return
}

func (s *TaskStorage) RoomCalendar(ctx context.Context, r *rooms.Room, day string) (*api.GetRoomCalendarResponse, error) {
	return s.calendar(s.db.WithContext(ctx), r, day, false)
}
func (s *TaskStorage) calendar(tx *gorm.DB, r *rooms.Room, day string, guard bool) (*api.GetRoomCalendarResponse, error) {
	if _, err := time.Parse(time.DateOnly, day); err != nil || !r.GetProfile().GetBookable() {
		return nil, ErrBookingInvalid
	}
	out := &api.GetRoomCalendarResponse{Equipment: r.Equipment, OpensAt: 480, ClosesAt: 1200}
	if r.OpensAt != nil {
		out.OpensAt = max(out.OpensAt, r.GetOpensAt())
	}
	if r.ClosesAt != nil {
		out.ClosesAt = min(out.ClosesAt, r.GetClosesAt())
	}
	for _, c := range r.Closures {
		if c.DateFrom <= day && day <= c.DateTo {
			out.ClosesAt = 0
		}
	}
	in := rc.Request{Rooms: []string{r.Id}, From: day, To: day, Guard: guard}
	if guard {
		if err := lockCalendar(tx, r.Id); err != nil {
			return nil, err
		}
	}
	busy, err := reserved(tx, in)
	if err != nil {
		return nil, err
	}
	if s.schedule != nil {
		lessons, err := s.schedule.Call(tx.Statement.Context, rc.Published, in)
		if err != nil {
			return nil, ErrBookingSchedule
		}
		busy = append(busy, lessons...)
	}
	for _, b := range busy {
		out.Occupied = append(out.Occupied, &api.GetRoomCalendarResponse_Slot{Start: b.Start, End: b.End, Pending: b.Pending})
	}
	return out, nil
}

func (s *TaskStorage) reserve(tx *gorm.DB, task models.Task, room *rooms.Room, schema *entity.ServiceFormSchema) error {
	b := schema.Booking
	var fields map[string]json.RawMessage
	if err := json.Unmarshal([]byte(task.ExtraFields), &fields); err != nil {
		return err
	}
	value := func(code string) string {
		var v string
		_ = json.Unmarshal(fields[code], &v)
		return v
	}
	day := value(b.Date)
	minute := func(v string) int32 {
		t, err := time.Parse("15:04", v)
		if err != nil {
			return -1
		}
		return int32(t.Hour()*60 + t.Minute())
	}
	start, end := minute(value(b.Start)), minute(value(b.End))
	now := task.CreatedAt.In(time.FixedZone("Vladivostok", 10*3600))
	today := now.Format(time.DateOnly)
	if day < today || (day == today && start <= int32(now.Hour()*60+now.Minute())) || start < 0 || start >= end {
		return ErrBookingInvalid
	}
	calendar, err := s.calendar(tx, room, day, true)
	if err != nil {
		return err
	}
	if start < calendar.OpensAt || end > calendar.ClosesAt {
		return ErrBookingInvalid
	}
	if raw := fields[b.Equipment]; b.Equipment != "" && raw != nil {
		var codes []string
		if json.Unmarshal(raw, &codes) != nil {
			return ErrBookingInvalid
		}
		names := map[string]string{}
		for _, f := range schema.Fields {
			if f.Code == b.Equipment {
				for _, o := range f.GetChoice().GetOptions() {
					names[o.Code] = o.Name
				}
			}
		}
		for _, code := range codes {
			if names[code] == "" || !slices.Contains(calendar.Equipment, names[code]) {
				return ErrBookingInvalid
			}
		}
	}
	for _, b := range calendar.Occupied {
		if start < b.End && b.Start < end {
			return ErrBookingTaken
		}
	}
	return tx.Exec("INSERT INTO task_room_bookings(task_id,room_id,booking_day,start_minute,end_minute) VALUES(?,?,?,?,?)", task.ID, room.Id, day, start, end).Error
}

// Booking is derived from the route. Ordinary forms with the same fields never reserve time.
func bookingRoute(stages []models.WorkflowStage) (bool, error) {
	var confirm, cancel, ordinary bool
	for _, stage := range stages {
		for _, a := range stage.Actions {
			if a.CloseStatusID <= 0 {
				continue
			}
			switch {
			case a.ConfirmBooking == nil:
				ordinary = true
			case *a.ConfirmBooking:
				confirm = true
			default:
				cancel = true
			}
		}
	}
	if (confirm || cancel) && (ordinary || !confirm) {
		return false, ErrBookingConfig
	}
	return confirm, nil
}

func ResolveBooking(schema *entity.ServiceFormSchema, enabled bool) error {
	schema.Booking = nil
	if !enabled {
		return nil
	}
	b := &entity.BookingSettings{}
	var times []*entity.FormField
	var dates int
	for _, f := range schema.Fields {
		switch f.Type {
		case entity.FormFieldType_FORM_FIELD_TYPE_ROOM:
			b.Room = f.Code
		case entity.FormFieldType_FORM_FIELD_TYPE_DATE:
			dates++
			b.Date = f.Code
		case entity.FormFieldType_FORM_FIELD_TYPE_TIME:
			times = append(times, f)
		case entity.FormFieldType_FORM_FIELD_TYPE_MULTIPLE_CHOICE:
			if strings.EqualFold(strings.TrimSpace(f.Name), "Оборудование") {
				b.Equipment = f.Code
			}
		}
	}
	if b.Room == "" || dates != 1 || len(times) != 2 {
		return ErrBookingConfig
	}
	b.Start, b.End = times[0].Code, times[1].Code
	if times[0].AfterTimeField == b.End {
		b.Start, b.End = b.End, b.Start
	}
	schema.Booking = b
	return nil
}
