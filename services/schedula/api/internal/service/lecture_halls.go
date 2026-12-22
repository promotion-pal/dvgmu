package service

import (
	"cmp"
	"context"
	"slices"
	"strings"
	"time"

	"dvgmu/schedula/internal/domain/models"
	"dvgmu/schedula/internal/storage"
	scheduleenum "fesmu/contract/schedula/enum"
	rpc "fesmu/contract/schedula/service"
)

const lockedLectureHall = "Лекционный зал закреплён отделом расписания"

func (s *Service) SetLectureHalls(ids []string) {
	s.lectureHallIDs = nil
	for _, id := range ids {
		if id = strings.TrimSpace(id); id != "" {
			s.lectureHallIDs = append(s.lectureHallIDs, id)
		}
	}
}

func (p *placementPeriod) loadLectureHalls(ctx context.Context, tx *storage.Storage, dates []time.Time, ids []string, groups []Group) error {
	if p.base.DepartmentID == 0 || p.base.Type != scheduleenum.EventType_EVENT_TYPE_LECTURE {
		return invalid("лекционный зал можно закрепить только за лекцией кафедры")
	}
	rooms, err := tx.LectureHalls(ctx, ids)
	if err != nil || len(rooms) == 0 {
		return err
	}
	p.base.LectureHallAssigned = true
	return p.loadPlacementRooms(ctx, tx, dates, rooms, groups)
}

func (p *placementPeriod) loadPlacementRooms(ctx context.Context, tx *storage.Storage, dates []time.Time, rooms []models.Room, groups []Group) error {
	rows, err := tx.Availability(ctx, dates)
	if err != nil {
		return err
	}
	slices.SortStableFunc(rooms, func(a, b models.Room) int { return cmp.Compare(a.Capacity, b.Capacity) })
	rows.Rooms = rooms
	p.catalog = catalogFromRows(rows)
	var roomIDs []string
	for _, room := range rooms {
		roomIDs = append(roomIDs, room.ID)
	}
	occupied, err := tx.PlannerEvents(ctx, dates, audienceGroups(p.base.Audiences), nil, roomIDs)
	if err != nil {
		return err
	}
	p.setRoomOccupancy(occupied)
	if p.attendanceByDate == nil {
		p.attendanceByDate, err = loadPlacementAttendance(ctx, tx, dates, p.base.Audiences, groups)
	}
	return err
}

func (s *Service) LectureHalls(ctx context.Context, in *rpc.LectureHallsFetchRequest) (*rpc.LectureHallsFetchResponse, error) {
	if in.GetDay().GetDepartmentId() == 0 {
		return nil, invalid("выберите кафедру лекции")
	}
	groups, err := s.placementGroups(ctx, in.Day, true)
	if err != nil {
		return nil, err
	}
	out := &rpc.LectureHallsFetchResponse{}
	err = s.store.ReadWithRooms(ctx, func(tx *storage.Storage) error {
		p, err := loadPlacementPeriod(ctx, tx, in.Day, groups, hallPlacement)
		if err != nil {
			return err
		}
		dates, err := p.selectedDates(in.Day, in.SelectedDates)
		if err != nil {
			return err
		}
		if slot := p.groupSlot(dates, in.StartMinute, "", false, false); slot.Blocker != "" {
			return planConflict(slot.Blocker)
		}
		if err := p.loadLectureHalls(ctx, tx, dates, s.lectureHallIDs, groups); err != nil {
			return err
		}
		var withWarnings string
		for _, room := range p.catalog.Rooms {
			if err := ctx.Err(); err != nil {
				return err
			}
			option := &rpc.LectureHallOption{Room: roomProto(room)}
			var blocked, warned bool
			for _, date := range dates {
				_, cell := p.cell(date, room, in.StartMinute, true)
				option.Dates = append(option.Dates, &rpc.WorkloadDate{Date: date.Format(time.DateOnly), Blockers: cell.Blockers, Warnings: cell.Warnings})
				blocked = blocked || len(cell.Blockers) > 0
				warned = warned || len(cell.Warnings) > 0
			}
			out.Options = append(out.Options, option)
			if !blocked && warned && withWarnings == "" {
				withWarnings = room.ID
			}
			if !blocked && !warned && out.RecommendedRoomId == "" {
				out.RecommendedRoomId = room.ID
			}
		}
		if out.RecommendedRoomId == "" {
			out.RecommendedRoomId = withWarnings
		}
		return nil
	})
	return out, err
}
