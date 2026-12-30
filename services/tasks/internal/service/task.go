package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"dvgmu/tasks/internal/domain/models"
	"dvgmu/tasks/internal/storage"
	rooms "fesmu/contract/facilities/service"
	entity "fesmu/contract/tasks/entity"
	api "fesmu/contract/tasks/service"
	"github.com/google/uuid"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/structpb"
)

var (
	ErrInvalidTask           = errors.New("invalid task")
	ErrTaskApplicantRequired = errors.New("applicant identity is required")
)

type TaskRegistration struct {
	ExpectedQueueCode         *string
	ExpectedConfidential      *bool
	CertificateRoute          string
	CertificateVersionID      int64
	CertificateDeliveryMethod string
	RoomID                    string
	ServiceID                 int64
	FormVersion               int64
	Title                     string
	Description               string
	ExtraFields               *structpb.Struct
	IdempotencyKey            string
	Intake                    *models.TaskIntake
}

type TaskService struct {
	storage        *storage.TaskStorage
	numberLocation *time.Location
	rooms          RoomDirectory
}

func NewTaskService(storage *storage.TaskStorage, numberLocation *time.Location, rooms RoomDirectory) *TaskService {
	return &TaskService{storage: storage, numberLocation: numberLocation, rooms: rooms}
}

func (s *TaskService) GetMine(ctx context.Context, applicantID, taskUUID string) (models.TaskDetails, error) {
	id, err := validateTaskLookup(applicantID, taskUUID)
	if err != nil {
		return models.TaskDetails{}, err
	}
	details, err := s.storage.GetMine(ctx, applicantID, id)
	if err == nil && details.CompletedAt != nil {
		details.ResultPDFBytes, err = s.storage.ResultPDFSize(ctx, applicantID, id)
		details.HasResultPDF = details.ResultPDFBytes > 0
	}
	return details, err
}

func (s *TaskService) MyResultPDF(ctx context.Context, applicantID, taskUUID string) ([]byte, error) {
	id, err := validateTaskLookup(applicantID, taskUUID)
	if err != nil {
		return nil, err
	}
	return s.storage.MyResultPDF(ctx, applicantID, id)
}

func (s *TaskService) GetInQueue(ctx context.Context, viewerID, queueCode, taskUUID string) (models.TaskDetails, error) {
	id, err := validateTaskLookup(viewerID, taskUUID)
	if err != nil {
		return models.TaskDetails{}, err
	}
	queueCode = strings.TrimSpace(queueCode)
	if !validQueueLookupCode(queueCode) {
		return models.TaskDetails{}, fmt.Errorf("%w: provide a valid queue_code", ErrInvalidTask)
	}
	return s.storage.GetInQueue(ctx, viewerID, queueCode, id)
}

func (s *TaskService) GetHistoryMine(ctx context.Context, applicantID, taskUUID string) ([]models.MyTaskHistoryEvent, error) {
	id, err := validateTaskLookup(applicantID, taskUUID)
	if err != nil {
		return nil, err
	}
	return s.storage.GetHistoryMine(ctx, applicantID, id)
}

func validateTaskLookup(userID, taskUUID string) (string, error) {
	if strings.TrimSpace(userID) == "" {
		return "", ErrTaskApplicantRequired
	}
	id, err := uuid.Parse(taskUUID)
	if err != nil || id == uuid.Nil {
		return "", fmt.Errorf("%w: uuid must be a valid task UUID", ErrInvalidTask)
	}
	return id.String(), nil
}

func (s *TaskService) ListMine(ctx context.Context, applicantID string, filter models.TaskListFilter, after *models.TaskListCursor, pageSize int32) ([]models.TaskListItem, *models.TaskListCursor, error) {
	if strings.TrimSpace(applicantID) == "" {
		return nil, nil, ErrTaskApplicantRequired
	}
	limit, err := taskListPageSize(filter, pageSize)
	if err != nil {
		return nil, nil, err
	}
	tasks, err := s.storage.ListMine(ctx, applicantID, filter, after, limit+1)
	if err != nil {
		return nil, nil, fmt.Errorf("list tasks by author: %w", err)
	}
	page, next := taskListPage(tasks, limit)
	return page, next, nil
}

func (s *TaskService) GetAssigned(ctx context.Context, assigneeID, taskUUID string) (models.TaskDetails, error) {
	id, err := validateTaskLookup(assigneeID, taskUUID)
	if err != nil {
		return models.TaskDetails{}, err
	}
	return s.storage.GetAssigned(ctx, assigneeID, id)
}

func (s *TaskService) WorkGroups(ctx context.Context, actor string, f models.TaskListFilter) (map[string]uint32, error) {
	return s.storage.WorkGroups(ctx, actor, f)
}

func (s *TaskService) ListAssigned(ctx context.Context, assigneeID string, filter models.TaskListFilter, after *models.TaskListCursor, pageSize int32) ([]models.TaskListItem, *models.TaskListCursor, error) {
	if strings.TrimSpace(assigneeID) == "" {
		return nil, nil, ErrTaskApplicantRequired
	}
	limit, err := taskListPageSize(filter, pageSize)
	if err != nil {
		return nil, nil, err
	}
	tasks, err := s.storage.ListAssigned(ctx, assigneeID, filter, after, limit+1)
	if err != nil {
		return nil, nil, fmt.Errorf("list tasks by assignee: %w", err)
	}
	page, next := taskListPage(tasks, limit)
	return page, next, nil
}

func (s *TaskService) ListQueue(ctx context.Context, viewerID, queueCode string, filter models.TaskListFilter, after *models.TaskListCursor, pageSize int32) ([]models.TaskListItem, *models.TaskListCursor, error) {
	if strings.TrimSpace(viewerID) == "" {
		return nil, nil, ErrTaskApplicantRequired
	}
	queueCode = strings.TrimSpace(queueCode)
	if (filter.AllQueues && queueCode != "") || (!filter.AllQueues && (!validQueueLookupCode(queueCode) || filter.QueueActive != nil)) {
		return nil, nil, fmt.Errorf("%w: specify either queue_code or all_queues; queue_active requires all_queues", ErrInvalidTask)
	}
	if after != nil && (after.PriorityOrder != nil) != filter.PriorityFirst {
		return nil, nil, fmt.Errorf("%w: cursor does not match the queue ordering", ErrInvalidTask)
	}
	limit, err := taskListPageSize(filter, pageSize)
	if err != nil {
		return nil, nil, err
	}
	tasks, err := s.storage.ListQueue(ctx, viewerID, queueCode, filter, after, limit+1)
	if err != nil {
		return nil, nil, err
	}
	page, next := taskListPage(tasks, limit)
	if next != nil && filter.PriorityFirst {
		next.PriorityOrder = &page[len(page)-1].PriorityOrder
	}
	return page, next, nil
}

func taskListPageSize(filter models.TaskListFilter, pageSize int32) (int, error) {
	if pageSize < 0 || pageSize > 100 {
		return 0, fmt.Errorf("%w: page_size must be between 0 and 100", ErrInvalidTask)
	}
	if (filter.DirectionID != nil && *filter.DirectionID <= 0) ||
		(filter.ServiceID != nil && *filter.ServiceID <= 0) ||
		(filter.StatusID != nil && *filter.StatusID <= 0) ||
		(filter.PriorityID != nil && *filter.PriorityID <= 0) {
		return 0, fmt.Errorf("%w: filter IDs must be positive", ErrInvalidTask)
	}
	if filter.CreatedFrom != nil && filter.CreatedBefore != nil && !filter.CreatedFrom.Before(*filter.CreatedBefore) {
		return 0, fmt.Errorf("%w: created_from must be before created_before", ErrInvalidTask)
	}
	if pageSize == 0 {
		return 50, nil
	}
	return int(pageSize), nil
}

func taskListPage(tasks []models.TaskListItem, limit int) ([]models.TaskListItem, *models.TaskListCursor) {
	if len(tasks) <= limit {
		return tasks, nil
	}
	last := tasks[limit-1]
	return tasks[:limit], &models.TaskListCursor{CreatedAt: last.CreatedAt, UUID: last.UUID, ListUpdatedAt: last.ListUpdatedAt, Attention: last.Attention}
}

func (s *TaskService) Create(ctx context.Context, input TaskRegistration, applicantID, departmentID string) (models.Task, error) {
	return s.create(ctx, input, applicantID, departmentID, &input.FormVersion)
}

// CreateFromOrder is for trusted internal orders. They have no applicant form
// snapshot and provide their own delivery details even if the input is hidden.
func (s *TaskService) CreateFromOrder(ctx context.Context, input TaskRegistration, applicantID string) (models.Task, error) {
	return s.create(ctx, input, applicantID, "", nil)
}

func (s *TaskService) create(ctx context.Context, input TaskRegistration, applicantID, departmentID string, expectedVersion *int64) (models.Task, error) {
	if strings.TrimSpace(applicantID) == "" {
		return models.Task{}, ErrTaskApplicantRequired
	}
	title := strings.TrimSpace(input.Title)
	if input.ServiceID <= 0 || input.FormVersion < 0 {
		return models.Task{}, fmt.Errorf("%w: provide a positive service_id and a valid form_version", ErrInvalidTask)
	}
	if !validRoomID(input.RoomID) {
		return models.Task{}, fmt.Errorf("%w: invalid room_id", ErrInvalidTask)
	}
	if title != "" && !validCatalogName(title) {
		return models.Task{}, fmt.Errorf("%w: title must contain 1 to 150 characters", ErrInvalidTask)
	}
	key := strings.TrimSpace(input.IdempotencyKey)
	if key == "" || len(key) > 128 || strings.ContainsRune(key, 0) {
		return models.Task{}, fmt.Errorf("%w: idempotency_key must contain 1 to 128 bytes", ErrInvalidTask)
	}
	if strings.HasPrefix(key, "fesmu-certificate:") != (expectedVersion == nil) {
		return models.Task{}, fmt.Errorf("%w: invalid registration key", ErrInvalidTask)
	}
	if strings.ContainsRune(input.Description, 0) {
		return models.Task{}, fmt.Errorf("%w: invalid description", ErrInvalidTask)
	}
	extra := input.ExtraFields
	if extra == nil {
		extra = &structpb.Struct{}
	}
	now := time.Now().UTC()
	if intake := input.Intake; intake != nil {
		channel := strings.TrimSpace(intake.Channel)
		if channel == "" || strings.ContainsRune(channel, 0) || len([]rune(channel)) > 64 || intake.ReceivedAt.IsZero() || intake.ReceivedAt.After(now) {
			return models.Task{}, fmt.Errorf("%w: provide an intake channel of 1–64 characters and a receipt time no later than registration", ErrInvalidTask)
		}
		input.Intake = &models.TaskIntake{RegisteredBy: intake.RegisteredBy, Channel: channel, ReceivedAt: intake.ReceivedAt.UTC()}
	}
	task := models.Task{
		ExpectedConfidential: input.ExpectedConfidential, ExpectedQueueCode: input.ExpectedQueueCode,
		RoomID:                       input.RoomID,
		Title:                        title,
		Description:                  strings.TrimSpace(input.Description),
		AuthorID:                     applicantID,
		AuthorDepartmentIDAtCreation: departmentID,
		CertificateRoute:             input.CertificateRoute,
		CreatedAt:                    now,
		UpdatedAt:                    now,
	}
	// Validation and persistence use the same form snapshot under the storage transaction.
	validate := func(schema *entity.ServiceFormSchema, service models.Service, resolved models.Task) (string, error) {
		if err := validateTaskFields(schema, extra.Fields); err != nil {
			return "", err
		}
		if expectedVersion != nil && schema.GetBasic().GetDescriptionHidden() && task.Description != "" {
			return "", fmt.Errorf("%w: description is hidden", ErrInvalidTask)
		}
		return registrationTitle(resolved, service, schema)
	}
	encoded, err := protojson.Marshal(extra)
	if err != nil {
		return models.Task{}, fmt.Errorf("%w: invalid extra fields", ErrInvalidTask)
	}
	task.ExtraFields = string(encoded)
	fingerprint, err := taskFingerprint(input.ServiceID, input.FormVersion, task.Title, task.Description, extra)
	if err != nil {
		return models.Task{}, fmt.Errorf("encode task fingerprint: %w", err)
	}
	if expectedVersion == nil {
		task.CertificateVersionID = &input.CertificateVersionID
		task.CertificateDeliveryMethod = &input.CertificateDeliveryMethod
		digest := sha256.Sum256(fmt.Appendf(nil, "%s:%d:%s:%s", fingerprint, input.CertificateVersionID, input.CertificateDeliveryMethod, input.CertificateRoute))
		fingerprint = hex.EncodeToString(digest[:])
	}
	if input.Intake != nil {
		encoded, err := json.Marshal(struct {
			Fingerprint string
			Intake      *models.TaskIntake
		}{fingerprint, input.Intake})
		if err != nil {
			return models.Task{}, fmt.Errorf("encode intake fingerprint: %w", err)
		}
		digest := sha256.Sum256(encoded)
		fingerprint = hex.EncodeToString(digest[:])
	}
	if input.RoomID != "" {
		// Keep the fingerprint for roomless requests compatible with existing retries.
		digest := sha256.Sum256([]byte(fingerprint + ":" + input.RoomID))
		fingerprint = hex.EncodeToString(digest[:])
	}
	registration := models.TaskRegistrationKey{AuthorID: applicantID, Key: key, Fingerprint: fingerprint}
	return s.storage.Create(ctx, task, registration, input.ServiceID, expectedVersion, now.In(s.numberLocation).Year(), input.Intake, validate, func(ctx context.Context, roomID string) (*rooms.Room, error) {
		return findActiveRoom(ctx, s.rooms, roomID)
	})
}

func (s *TaskService) RoomCalendar(ctx context.Context, id, day string) (*api.GetRoomCalendarResponse, error) {
	if !validRoomID(id) || id == "" {
		return nil, storage.ErrBookingInvalid
	}
	r, err := findActiveRoom(ctx, s.rooms, id)
	if err != nil {
		return nil, err
	}
	return s.storage.RoomCalendar(ctx, r, day)
}

func taskFingerprint(serviceID, formVersion int64, title, description string, fields *structpb.Struct) (string, error) {
	// Deterministic encoding preserves value types and ignores the order of object keys.
	extra, err := (proto.MarshalOptions{Deterministic: true}).Marshal(fields)
	if err != nil {
		return "", err
	}
	input := struct {
		ServiceID   int64
		FormVersion int64
		Title       string
		Description string
		ExtraFields []byte
	}{serviceID, formVersion, title, description, extra}
	encoded, err := json.Marshal(input)
	if err != nil {
		return "", err
	}
	digest := sha256.Sum256(encoded)
	return hex.EncodeToString(digest[:]), nil
}

func (s *TaskService) CheckIntakeGrant(ctx context.Context, actor string, serviceID int64) error {
	if serviceID <= 0 {
		return fmt.Errorf("%w: service_id must be positive", ErrInvalidTask)
	}
	return s.storage.CheckIntakeGrant(ctx, actor, serviceID)
}

func (s *TaskService) Access(ctx context.Context, actor string) (storage.TaskAccess, error) {
	return s.storage.Access(ctx, actor)
}

func (s *TaskService) PreviewRecipient(ctx context.Context, id int64, department string, choices map[string]string) (models.Queue, error) {
	if id <= 0 {
		return models.Queue{}, ErrInvalidTask
	}
	return s.storage.PreviewRecipient(ctx, id, department, choices)
}

func (s *TaskService) WorkspaceCounts(ctx context.Context, actor string, include, executor, dispatch bool) (storage.WorkspaceCounts, error) {
	return s.storage.WorkspaceCounts(ctx, actor, include, executor, dispatch)
}

func (s *TaskService) Workspace(ctx context.Context, actor string, f storage.WorkspaceFilter, size int32, resolve func([]string) []string) (storage.WorkspacePage, error) {
	limit, err := taskListPageSize(f.TaskListFilter, size)
	if err != nil {
		return storage.WorkspacePage{}, err
	}
	if len(f.Search) > 1024 || strings.ContainsRune(f.Search, 0) || (f.Queue != "" && !validQueueLookupCode(f.Queue)) {
		return storage.WorkspacePage{}, ErrInvalidTask
	}
	return s.storage.Workspace(ctx, actor, f, limit, resolve)
}
