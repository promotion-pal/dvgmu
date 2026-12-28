package storage

import (
	"context"
	"time"

	"gorm.io/gorm"

	"dvgmu/schedula/internal/domain/models"
	scheduleenum "fesmu/contract/schedula/enum"
)

func (s *Storage) Change(ctx context.Context, id string) (models.Change, error) {
	var change models.Change
	err := s.db.WithContext(ctx).First(&change, "id = ?", id).Error
	return change, err
}

func (s *Storage) PendingChange(ctx context.Context, eventID string) (*models.Change, error) {
	var change models.Change
	result := s.db.WithContext(ctx).Select("id", "event_revision").
		Where("event_id = ? AND status = ?", eventID, scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING).Limit(1).Find(&change)
	if result.Error != nil || result.RowsAffected == 0 {
		return nil, result.Error
	}
	return &change, nil
}

func (s *Storage) PendingSlotChanges(ctx context.Context, author string, event models.Event) ([]models.Change, error) {
	var changes []models.Change
	err := s.db.WithContext(ctx).
		Where("author_id = ? AND type = ? AND status = ?", author, scheduleenum.ChangeType_CHANGE_TYPE_SLOT, scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING).
		Where("after->>'Date' = ? AND (after->>'StartMinute')::integer = ? AND after->>'RoomID' = ?",
			event.Date.Format(time.RFC3339), *event.StartMinute, event.Room.ID).
		Find(&changes).Error
	return changes, err
}

func (s *Storage) PendingCycleChanges(ctx context.Context, cycleID string) ([]models.Change, error) {
	var changes []models.Change
	err := s.db.WithContext(ctx).Where("status = ? AND before->>'CycleID' = ?",
		scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING, cycleID).Find(&changes).Error
	return changes, err
}

func (s *Storage) RejectStaleChange(ctx context.Context, changeID string) error {
	return rejectStaleChanges(s.db.WithContext(ctx).Where("id = ?", changeID))
}

func (s *Storage) RejectChangesForUpdatedEvent(ctx context.Context, before models.Event) error {
	query := s.db.WithContext(ctx)
	if before.CycleID != nil {
		return rejectStaleChanges(query.Where("event_id = ? OR cycle_events @> jsonb_build_array(jsonb_build_object('ID', ?::text))", before.ID, before.ID))
	}
	return rejectStaleChanges(query.Where("event_id = ?", before.ID))
}

func rejectStaleChanges(query *gorm.DB) error {
	return query.Model(&models.Change{}).Where("status = ?", scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING).
		Updates(map[string]any{
			"status":      scheduleenum.ChangeStatus_CHANGE_STATUS_REJECTED,
			"reviewer_id": "schedula",
			"decided_at":  time.Now(),
			"decision":    "Заявка закрыта, потому что занятие изменилось",
		}).Error
}

func (s *Storage) RejectChangesForRemovedEvents(ctx context.Context, eventIDs, cycleIDs []string, reason string) error {
	query := s.db.WithContext(ctx).Model(&models.Change{}).Where("status = ?", scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING)
	if len(cycleIDs) == 0 {
		query = query.Where("event_id IN ?", eventIDs)
	} else {
		query = query.Where("event_id IN ? OR before->>'CycleID' IN ?", eventIDs, cycleIDs)
	}
	return query.Updates(map[string]any{
		"status":      scheduleenum.ChangeStatus_CHANGE_STATUS_REJECTED,
		"reviewer_id": "schedula",
		"decided_at":  time.Now(),
		"decision":    "Заявка закрыта. " + reason,
	}).Error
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
	query := s.visibleChanges(ctx, access).Where("event_id = ? OR cycle_events @> jsonb_build_array(jsonb_build_object('ID', ?::text))", eventID, eventID)
	if !access.Office {
		query = query.Where("requesting_department_id = 0 OR jsonb_array_length(review_route) > 0")
	}
	err := query.Order("submitted_at, id").Find(&changes).Error
	return changes, err
}

type CalendarRoomChange struct {
	EventID       string
	EventRevision int32
	RoomID        string
	Previous      models.Room `gorm:"serializer:json"`
}

func (s *Storage) CalendarRoomChanges(ctx context.Context, ids []string) ([]CalendarRoomChange, error) {
	var changes []CalendarRoomChange
	err := s.db.WithContext(ctx).Table("changes").
		Select("event_id, event_revision, after->>'RoomID' AS room_id, before->'Room' AS previous").
		Where("event_id IN ? AND status = ? AND type IN ?", ids, scheduleenum.ChangeStatus_CHANGE_STATUS_APPROVED,
			[]scheduleenum.ChangeType{scheduleenum.ChangeType_CHANGE_TYPE_ROOM, scheduleenum.ChangeType_CHANGE_TYPE_MOVE}).
		Where("before->>'RoomID' <> after->>'RoomID' AND before->>'Date' = after->>'Date' AND before->>'StartMinute' = after->>'StartMinute'").
		Find(&changes).Error
	return changes, err
}

func (s *Storage) ChangeQueue(ctx context.Context, access ChangeAccess, department *int32, status *scheduleenum.ChangeStatus, offset, limit int) ([]models.Change, error) {
	var changes []models.Change
	query := s.db.WithContext(ctx)
	if department == nil {
		query = s.visibleChanges(ctx, access)
		if access.Office {
			query = query.Where("requesting_department_id = 0")
		} else {
			query = query.Where("requesting_department_id = 0 OR jsonb_array_length(review_route) > 0")
		}
	} else if *department == 0 {
		query = s.visibleChanges(ctx, access).Where("requesting_department_id <> 0")
	} else {
		query = query.Where("requesting_department_id = ?", *department)
	}
	query = query.Where("status = ? OR reviewer_id <> ''", scheduleenum.ChangeStatus_CHANGE_STATUS_PENDING)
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
	fields := []string{"Status", "ReviewerID", "DecidedAt", "Decision", "After", "EventID"}
	if len(change.CycleEvents) > 0 {
		fields = append(fields, "CycleEvents")
	}
	if len(change.ReviewRoute) > 0 {
		fields = append(fields, "ReviewStep", "Reviews")
	}
	return s.db.WithContext(ctx).Select(fields).Updates(change).Error
}
