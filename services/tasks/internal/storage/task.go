package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"

	"dvgmu/tasks/internal/access"
	"dvgmu/tasks/internal/domain/models"
	rooms "fesmu/contract/facilities/service"
	rc "fesmu/contract/roomcalendar"
	entity "fesmu/contract/tasks/entity"
	"google.golang.org/protobuf/encoding/protojson"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrApplicantRole               = errors.New("услуга недоступна для роли заявителя")
	ErrRecipientChanged            = errors.New("task recipient changed")
	ErrDescriptionRequired         = errors.New("task description required")
	ErrRequiredRouteUnavailable    = errors.New("required route unavailable")
	ErrTaskServiceUnavailable      = errors.New("service or its direction is inactive")
	ErrTaskDefaultsMissing         = errors.New("initial status and default priority are not configured for the service")
	ErrTaskRoomRequired            = errors.New("для этой услуги необходимо выбрать помещение")
	ErrTaskRoomNotAllowed          = errors.New("услуга недоступна в выбранном помещении")
	ErrConfidentialityChanged      = errors.New("service confidentiality changed")
	ErrTaskFormChanged             = errors.New("service form version changed")
	ErrTaskRegistrationKeyConflict = errors.New("idempotency key was already used with different task data")
	ErrQueueViewAccessDenied       = errors.New("queue view access required")
)

type TaskStorage struct {
	schedule       *rc.Client
	db             *gorm.DB
	resultRenderer func(context.Context, *gorm.DB, models.Task) (int64, []byte, error)
}

func NewTaskStorage(db *gorm.DB) *TaskStorage {
	return &TaskStorage{db: db}
}

const taskSummaryColumns = `tasks.confidential, tasks.uuid, tasks.number, tasks.title, tasks.created_at, tasks.sla_due_at, tasks.certificate_ready_at, tasks.result_submitted_at, tasks.first_response_at, tasks.completed_at, tasks.assignee_uuid,
	COALESCE(tasks.service_id, 0) AS service_id, COALESCE(services.name, '') AS service_name,
	COALESCE(tasks.status_id, 0) AS status_id, COALESCE(statuses.name, '') AS status_name, COALESCE(statuses.color, '') AS status_color,
	COALESCE(tasks.priority_id, 0) AS priority_id, COALESCE(priorities.name, '') AS priority_name`

func (s *TaskStorage) myTasksQuery(ctx context.Context, authorID string) *gorm.DB {
	return s.db.WithContext(ctx).Model(&models.Task{}).
		Where("tasks.author_id = ?", authorID)
}

func (s *TaskStorage) assignedTasksQuery(ctx context.Context, assigneeID string) *gorm.DB {
	return s.db.WithContext(ctx).Model(&models.Task{}).
		Where(assignedExecutor, assigneeID)
}

func (s *TaskStorage) GetAssigned(ctx context.Context, assigneeID, taskUUID string) (models.TaskDetails, error) {
	var task models.TaskDetails
	err := taskDetailsQuery(s.assignedTasksQuery(ctx, assigneeID), taskUUID).
		Select(taskDetailsColumns+`, tasks.certificate_version_id IS NOT NULL AS certificate_order, `+
			assignedTransitionAvailable("service_start_transitions", "to_status_id")+` AS can_start, `+
			"tasks.certificate_version_id IS NULL AND "+assignedTransitionAvailable("service_complete_transitions", "to_status_id")+` AS can_complete, `+
			"tasks.certificate_version_id IS NULL AND "+assignedTransitionAvailable("service_clarification_transitions", "waiting_status_id")+` AS can_request_clarification,
			COALESCE((
				SELECT CASE WHEN event.kind IN ('result_returned', 'result_disputed') THEN event.data->>'reason' END
				FROM task_events event
				WHERE event.task_id = tasks.id AND event.kind IN ('result_returned', 'result_disputed', 'result_submitted', 'completed')
				ORDER BY event.id DESC LIMIT 1
			), '') AS result_return_reason`, false, true, false).
		Take(&task).Error
	return task, err
}

func (s *TaskStorage) ListAssigned(ctx context.Context, assigneeID string, filter models.TaskListFilter, after *models.TaskListCursor, limit int) ([]models.TaskListItem, error) {
	return listTasks(s.assignedTasksQuery(ctx, assigneeID), filter, after, limit)
}

func tasksWithCatalog(query *gorm.DB) *gorm.DB {
	return query.
		Joins("LEFT JOIN services ON services.id = tasks.service_id").
		Joins("LEFT JOIN statuses ON statuses.id = tasks.status_id").
		Joins("LEFT JOIN priorities ON priorities.id = tasks.priority_id")
}

func (s *TaskStorage) GetMine(ctx context.Context, authorID, taskUUID string) (models.TaskDetails, error) {
	var task models.TaskDetails
	err := taskDetailsQuery(s.myTasksQuery(ctx, authorID), taskUUID).
		Select(taskDetailsColumns + `, tasks.result_rating, ` + resultCanBeRated + ` AS can_rate_result`).
		Take(&task).Error
	return task, err
}

func (s *TaskStorage) GetInQueue(ctx context.Context, viewerID, queueCode, taskUUID string) (models.TaskDetails, error) {
	var task models.TaskDetails
	err := s.withQueueView(ctx, viewerID, queueCode, func(query *gorm.DB) error {
		// Never fetch confidential bodies or attachments into the queue handler.
		normal := query.Session(&gorm.Session{}).Where("NOT tasks.confidential")
		err := taskDetailsQuery(normal, taskUUID).Select(taskDetailsColumns+`,
			tasks.completed_at IS NULL AND EXISTS (
				SELECT 1 FROM effective_direction_access grants
				WHERE grants.direction_id = COALESCE(tasks.stage_direction_id,tasks.direction_id) AND grants.user_uuid = ? AND grants.role = ?
			) AS can_update_priority,
			tasks.completed_at IS NULL AND EXISTS (
				SELECT 1 FROM effective_direction_access grants
				WHERE grants.direction_id = COALESCE(tasks.stage_direction_id,tasks.direction_id) AND grants.user_uuid = ? AND grants.role = ?
			) AS can_update_deadline`, viewerID, models.DirectionPriorityEditor, viewerID, models.DirectionDeadlineEditor).
			Take(&task).Error
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		var stub models.Task
		if err := dispatchable(query, viewerID).Where("tasks.confidential AND tasks.uuid = ?", taskUUID).
			Select("uuid", "number", "created_at", "version", "assignee_uuid").Take(&stub).Error; err != nil {
			return err
		}
		task = models.TaskDetails{
			TaskListItem: dispatchSummary(models.TaskListItem{UUID: stub.UUID, Number: stub.Number, CreatedAt: stub.CreatedAt}),
			HasAssignee:  stub.AssigneeUUID != nil, Version: stub.Version, UpdatedAt: stub.CreatedAt, ExtraFields: "{}",
		}
		return nil
	})
	return task, err
}

func getTaskDetails(query *gorm.DB, taskUUID string) (models.TaskDetails, error) {
	var task models.TaskDetails
	err := taskDetailsQuery(query, taskUUID).Select(taskDetailsColumns).Take(&task).Error
	return task, err
}

const taskDetailsColumns = taskSummaryColumns + `, tasks.description, COALESCE(tasks.direction_id, 0) AS direction_id,
			tasks.updated_at, tasks.version, COALESCE(tasks.form_version, 0) AS form_version,
			tasks.room_id, tasks.room_name, tasks.room_location, tasks.extra_fields, tasks.result, tasks.dispute_due_at, tasks.routing_outcome, forms.schema AS form_schema`

func taskDetailsQuery(query *gorm.DB, taskUUID string) *gorm.DB {
	return tasksWithCatalog(query).
		Joins("LEFT JOIN service_form_versions AS forms ON forms.service_id = tasks.service_id AND forms.version = tasks.form_version").
		Where("tasks.uuid = CAST(? AS uuid)", taskUUID)
}

func assignedTransitionAvailable(table, destinationColumn string) string {
	return `(tasks.completed_at IS NULL AND statuses.active AND NOT statuses.terminal AND ` + noTaskWorkflow + ` AND ` + noPendingClarification + ` AND ` + noPendingResultReview + ` AND EXISTS (
		SELECT 1 FROM ` + table + ` AS transition
		JOIN statuses AS destination ON destination.id = transition.` + destinationColumn + `
		WHERE transition.service_id = tasks.service_id AND transition.from_status_id = tasks.status_id
		  AND destination.id <> tasks.status_id AND destination.active AND destination.terminal = ?
	)) IS TRUE`
}

func (s *TaskStorage) GetHistoryMine(ctx context.Context, authorID, taskUUID string) ([]models.MyTaskHistoryEvent, error) {
	var rows []struct {
		models.MyTaskHistoryEvent `gorm:"embedded"`
		EventID                   *int64
	}
	// The left join keeps the owned task visible even when it has no public events.
	err := s.myTasksQuery(ctx, authorID).
		Select(`events.id AS event_id, events.kind, events.created_at,
			CASE WHEN events.kind IN ('result_returned', 'result_disputed') THEN events.data->>'reason' END AS reason,
			CASE WHEN events.kind = 'registered' THEN events.data->>'registered_by' END AS registered_by,
			CASE WHEN events.kind = 'registered' THEN events.data->>'channel' END AS intake_channel,
			CASE WHEN events.kind = 'registered' THEN (events.data->>'received_at')::timestamptz END AS received_at`).
		Joins("LEFT JOIN task_events AS events ON events.task_id = tasks.id AND events.internal = FALSE").
		Where("tasks.uuid = CAST(? AS uuid)", taskUUID).
		Order("events.created_at ASC, events.id ASC").
		Find(&rows).Error
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, gorm.ErrRecordNotFound
	}
	if rows[0].EventID == nil {
		return nil, nil
	}
	events := make([]models.MyTaskHistoryEvent, 0, len(rows))
	for _, row := range rows {
		events = append(events, row.MyTaskHistoryEvent)
	}
	return events, nil
}

func (s *TaskStorage) ListMine(ctx context.Context, authorID string, filter models.TaskListFilter, after *models.TaskListCursor, limit int) ([]models.TaskListItem, error) {
	return listTasks(s.myTasksQuery(ctx, authorID), filter, after, limit)
}

func (s *TaskStorage) ListQueue(ctx context.Context, viewerID, queueCode string, filter models.TaskListFilter, after *models.TaskListCursor, limit int) ([]models.TaskListItem, error) {
	var tasks []models.TaskListItem
	read := func(query *gorm.DB) error {
		var err error
		if filter.QueueScope != "" {
			query = query.Where("tasks.completed_at IS NULL")
		}
		switch filter.QueueScope {
		case models.QueueTaskUnassigned:
			query = query.Where("tasks.assignee_uuid IS NULL")
		case models.QueueTaskOverdue:
			query = query.Where("CASE WHEN tasks.certificate_ready_at IS NULL THEN tasks.sla_due_at <= statement_timestamp() ELSE tasks.sla_due_at < tasks.certificate_ready_at END")
		}
		if filter.ApplicantDepartmentID != nil || filter.AssigneeIDs != nil || filter.PriorityID != nil ||
			filter.DirectionID != nil || filter.ServiceID != nil || filter.StatusID != nil || filter.QueueScope == models.QueueTaskOverdue {
			query = query.Where("NOT tasks.confidential")
		}
		tasks, err = listTasks(dispatchable(query, viewerID), filter, after, limit)
		for i, item := range tasks {
			if item.Confidential {
				tasks[i] = dispatchSummary(item)
				tasks[i].QueueCode = item.QueueCode
			}
		}
		return err
	}
	var err error
	if filter.AllQueues {
		query := s.db.WithContext(ctx).Model(&models.Task{}).
			Where("EXISTS (SELECT 1 FROM effective_queue_view_access v WHERE v.queue_code=tasks.queue_id AND v.user_uuid=?)", viewerID)
		if filter.QueueActive != nil {
			query = query.Where("EXISTS (SELECT 1 FROM queues q WHERE q.code=tasks.queue_id AND q.active=?)", *filter.QueueActive)
		}
		err = read(query)
	} else {
		err = s.withQueueView(ctx, viewerID, queueCode, read)
	}
	return tasks, err
}

func (s *TaskStorage) withQueueView(ctx context.Context, viewerID, queueCode string, read func(*gorm.DB) error) error {
	// Check the grant and read tasks from the same database snapshot.
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var grant models.QueueViewAccess
		err := tx.Table("effective_queue_view_access").Take(&grant, "queue_code = ? AND user_uuid = ?", queueCode, viewerID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrQueueViewAccessDenied
		}
		if err != nil {
			return err
		}
		return read(tx.Model(&models.Task{}).Where("tasks.queue_id = ?", queueCode))
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
}

func listTasks(query *gorm.DB, filter models.TaskListFilter, after *models.TaskListCursor, limit int) ([]models.TaskListItem, error) {
	var tasks []models.TaskListItem
	columns := taskSummaryColumns
	if filter.AllQueues {
		columns += ", tasks.queue_id AS queue_code"
	}
	query = filterTaskRows(tasksWithCatalog(query).Select(columns), filter)
	if filter.WorkGroup != "" {
		query = activeAssigned(query, filter).Select(taskSummaryColumns + ", " + workGroup + " AS work_group")
		if filter.WorkGroup == "workflow" {
			query = query.Where(pendingStageReview)
		} else if filter.WorkGroup != "open" {
			query = query.Where("("+workGroup+") = ?", filter.WorkGroup)
		}
	}
	if filter.Completed != nil {
		return listApplicantWorkspace(query, filter, after, limit)
	}
	const priorityOrder = "CASE WHEN tasks.confidential THEN 0 ELSE COALESCE(priorities.sort_order::bigint, -2147483649) END"
	if filter.PriorityFirst {
		query = query.Select(columns + ", " + priorityOrder + " AS priority_order").
			Order(priorityOrder + " DESC")
	}
	if after != nil {
		if filter.PriorityFirst {
			query = query.Where("("+priorityOrder+", tasks.created_at, tasks.uuid) < (?, ?, CAST(? AS uuid))",
				*after.PriorityOrder, after.CreatedAt, after.UUID)
		} else {
			query = query.Where("(tasks.created_at, tasks.uuid) < (?, CAST(? AS uuid))", after.CreatedAt, after.UUID)
		}
	}
	err := query.Order("tasks.created_at DESC, tasks.uuid DESC").Limit(limit).Find(&tasks).Error
	return tasks, err
}

func (s *TaskStorage) Create(ctx context.Context, task models.Task, key models.TaskRegistrationKey, serviceID int64, expectedVersion *int64, year int, intake *models.TaskIntake, resolveTitle func(*entity.ServiceFormSchema, models.Service, models.Task) (string, error), resolveRoom func(context.Context, string) (*rooms.Room, error)) (models.Task, error) {
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if intake != nil {
			if err := checkIntakeGrant(tx, intake.RegisteredBy, serviceID, true); err != nil {
				return err
			}
		}
		existing, err := claimTaskRegistrationKey(tx, key)
		if err != nil {
			return err
		}
		if existing != nil {
			task = *existing
			return registrationStatus(tx, &task)
		}

		var service models.Service
		if err := tx.Select("id", "name", "direction_id", "active", "certificate_journal", "confidential", "required_route", "description_required", "applicant_role", "sla_completion_minutes", "room_mode", "auto_priority_rules").Clauses(clause.Locking{Strength: "SHARE"}).
			Take(&service, serviceID).Error; err != nil {
			return err
		}
		var direction models.Direction
		if err := tx.Select("id", "active").Clauses(clause.Locking{Strength: "SHARE"}).
			Take(&direction, service.DirectionID).Error; err != nil {
			return err
		}
		if !direction.Active || service.CertificateJournal != (task.CertificateVersionID != nil) {
			return ErrTaskServiceUnavailable
		}
		if service.CertificateJournal {
			// The portal checked availability and delivery before accepting this
			// order. Disabling new orders must not strand its delayed delivery.
			if *task.CertificateVersionID <= 0 || task.CertificateDeliveryMethod == nil ||
				(*task.CertificateDeliveryMethod != "paper" && *task.CertificateDeliveryMethod != "electronic") {
				return ErrTaskServiceUnavailable
			}
			if _, err := (DocumentTemplates{DB: tx}).CertificateVersion(ctx, serviceID, *task.CertificateVersionID); err != nil {
				return err
			}
		} else if !service.Active {
			return ErrTaskServiceUnavailable
		}

		if task.ExpectedConfidential != nil && *task.ExpectedConfidential != service.Confidential {
			return ErrConfidentialityChanged
		}
		if service.DescriptionRequired && task.Description == "" {
			return ErrDescriptionRequired
		}
		if !access.CurrentApplicant(ctx).CanApply(service.ApplicantRole) {
			return ErrApplicantRole
		}
		var settings models.ServiceSettings
		err = tx.Take(&settings, "service_id = ?", serviceID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrTaskDefaultsMissing
		}
		if err != nil {
			return err
		}
		if err := lockActiveTaskDefaults(tx, settings); err != nil {
			return err
		}

		form, err := readServiceForm(tx, serviceID)
		if err != nil {
			return err
		}
		if expectedVersion != nil && form.Version != *expectedVersion {
			return ErrTaskFormChanged
		}
		var schema entity.ServiceFormSchema
		if err := protojson.Unmarshal([]byte(form.Schema), &schema); err != nil {
			return fmt.Errorf("decode stored form schema: %w", err)
		}
		if err := validateRegistrationRoom(tx, service, task.RoomID, &schema); err != nil {
			return err
		}
		var room *rooms.Room
		if task.RoomID != "" {
			room, err = resolveRoom(ctx, task.RoomID)
			if err != nil {
				return err
			}
			for _, f := range schema.Fields {
				if f.Type == entity.FormFieldType_FORM_FIELD_TYPE_ROOM && len(f.RoomTypeCodes) > 0 && !slices.Contains(f.RoomTypeCodes, room.GetTypeCode()) {
					return ErrTaskRoomNotAllowed
				}
			}
			task.RoomName, task.RoomLocation = room.GetName(), room.GetLocation()
		}

		task.Title, err = resolveTitle(&schema, service, task)
		if err != nil {
			return err
		}
		task.Confidential = service.Confidential
		if task.Confidential {
			task.Title = confidentialTitle
		}
		task.ServiceID = &serviceID
		task.DirectionID = &service.DirectionID
		task.StatusID = &settings.InitialStatusID
		priorityID, err := resolveAutoPriority(tx, service.AutoPriorityRules, form.Schema, task.ExtraFields, settings.DefaultPriorityID)
		if err != nil {
			return err
		}
		task.PriorityID = &priorityID
		if form.Version != 0 {
			task.FormVersion = &form.Version
		}
		config, err := readServiceWorkflow(tx, serviceID)
		if err != nil {
			return err
		}
		var routeVersion int64
		var entryCode string
		if len(config.Stages) > 0 {
			if err := snapshotWorkflowClarificationStatuses(tx, &config); err != nil {
				return err
			}
			entry, version, err := resolveWorkflowEntry(tx, &task, service, config.Stages)
			routeVersion = version
			if err != nil {
				return err
			}
			entryCode = entry.Code
			if err := lockWorkflowStageDestination(tx, entry, &task.StageDirectionID); err != nil {
				return err
			}
			task.QueueID, task.StatusID, task.RoutingOutcome = &entry.QueueCode, &entry.StatusID, models.RouteMatched
		} else {
			routeVersion, err = routeNewTask(tx, &task, serviceID, service.DirectionID, service.RequiredRoute || task.Confidential)
			if err != nil {
				return err
			}
		}

		if task.ExpectedQueueCode != nil {
			code := ""
			if task.QueueID != nil {
				code = *task.QueueID
			}
			if code != *task.ExpectedQueueCode {
				return ErrRecipientChanged
			}
		}
		var sequence int64
		if err := tx.Raw(`
			INSERT INTO task_number_counters (year, last_value) VALUES (?, 1)
			ON CONFLICT (year) DO UPDATE SET last_value = task_number_counters.last_value + 1
			RETURNING last_value`, year).Scan(&sequence).Error; err != nil {
			return err
		}
		task.Number = fmt.Sprintf("REQ-%04d-%05d", year, sequence)
		if minutes := service.SLACompletionMinutes; minutes > 0 {
			dueAt := task.CreatedAt.UTC().AddDate(0, 0, int(minutes/1440)).Add(time.Duration(minutes%1440) * time.Minute)
			task.SLADueAt = &dueAt
		}
		if err := tx.Create(&task).Error; err != nil {
			return err
		}
		booking, err := bookingRoute(config.Stages)
		if err != nil {
			return err
		}
		if booking {
			if err := ResolveBooking(&schema, true); err != nil {
				return err
			}
			if err := s.reserve(tx, task, room, &schema); err != nil {
				return err
			}
		}
		if len(config.Stages) > 0 {
			instance := models.TaskWorkflow{TaskID: task.ID, WorkflowVersion: config.Version, StageCode: entryCode, Stages: config.Stages}
			if err := tx.Create(&instance).Error; err != nil {
				return err
			}
		} else if err := snapshotTaskHandoffs(tx, task.ID, serviceID, settings.InitialStatusID); err != nil {
			return err
		}
		if err := recordTaskRegistration(tx, task, routeVersion, intake); err != nil {
			return err
		}
		if err := registrationStatus(tx, &task); err != nil {
			return err
		}
		return tx.Model(&key).Update("task_id", task.ID).Error
	})
	return task, err
}

func routeNewTask(tx *gorm.DB, task *models.Task, serviceID, directionID int64, required bool) (int64, error) {
	routes, err := readServiceRoutes(tx, serviceID)
	if err != nil {
		return 0, err
	}
	routeKey := task.AuthorDepartmentIDAtCreation
	// Certificate orders can specify a faculty instead of a staff department.
	if task.CertificateRoute != "" {
		routeKey = task.CertificateRoute
	}
	resolution := routes.Resolve(routeKey)
	if resolution.Outcome == models.RouteMatched {
		active, err := lockRouteQueues(tx, []string{resolution.QueueID}, directionID)
		if err != nil {
			return 0, err
		}
		if enabled, exists := active[resolution.QueueID]; !exists {
			resolution.Outcome = models.RouteQueueNotFound
		} else if !enabled {
			resolution.Outcome = models.RouteQueueInactive
		}
	}
	task.RoutingOutcome = resolution.Outcome
	if resolution.Outcome == models.RouteMatched {
		task.QueueID = &resolution.QueueID
	} else if required {
		return 0, ErrRequiredRouteUnavailable
	} else {
		task.QueueID, err = activeReviewQueue(tx, directionID)
		if err == nil && task.QueueID == nil {
			return 0, ErrRequiredRouteUnavailable
		}
	}
	return routes.Version, err
}

func claimTaskRegistrationKey(tx *gorm.DB, key models.TaskRegistrationKey) (*models.Task, error) {
	// A concurrent retry waits for the first transaction to commit or roll back.
	claim := tx.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "author_id"}, {Name: "key"}},
		DoNothing: true,
	}).Create(&key)
	if claim.Error != nil || claim.RowsAffected == 1 {
		return nil, claim.Error
	}

	var saved models.TaskRegistrationKey
	if err := tx.Where(&models.TaskRegistrationKey{AuthorID: key.AuthorID, Key: key.Key}).Take(&saved).Error; err != nil {
		return nil, fmt.Errorf("read task registration key: %w", err)
	}
	if saved.Fingerprint != key.Fingerprint {
		return nil, ErrTaskRegistrationKeyConflict
	}
	if saved.TaskID == nil {
		return nil, errors.New("task registration key has no task")
	}
	var task models.Task
	if err := tx.Take(&task, *saved.TaskID).Error; err != nil {
		return nil, fmt.Errorf("read previously registered task: %w", err)
	}
	return &task, nil
}

func recordTaskRegistration(tx *gorm.DB, task models.Task, routeVersion int64, intake *models.TaskIntake) error {
	data, err := json.Marshal(struct {
		Outcome      models.RouteOutcome `json:"outcome"`
		QueueID      *string             `json:"queue_id,omitempty"`
		RouteVersion int64               `json:"route_version"`
	}{task.RoutingOutcome, task.QueueID, routeVersion})
	if err != nil {
		return err
	}
	registration := models.TaskEvent{TaskID: task.ID, Kind: "registered", ActorID: &task.AuthorID, Data: "{}", CreatedAt: task.CreatedAt}
	if intake != nil {
		intakeData, err := json.Marshal(intake)
		if err != nil {
			return err
		}
		registration.ActorID, registration.Data = &intake.RegisteredBy, string(intakeData)
	}
	events := []models.TaskEvent{
		registration,
		{TaskID: task.ID, Kind: "routing_decided", Internal: true, Data: string(data), CreatedAt: task.CreatedAt},
	}
	return tx.Create(&events).Error
}

func validateRegistrationRoom(tx *gorm.DB, service models.Service, roomID string, schema *entity.ServiceFormSchema) error {
	// A room field allows selection within the form. Existing catalog restrictions
	// still require a room and apply the same allowed-room list as before.
	if service.RoomMode == models.ServiceRoomNone {
		for _, field := range schema.Fields {
			if field.Type == entity.FormFieldType_FORM_FIELD_TYPE_ROOM {
				if field.GetRequired() && roomID == "" {
					return ErrTaskRoomRequired
				}
				return nil
			}
		}
		if roomID != "" {
			return ErrTaskRoomNotAllowed
		}
		return nil
	}
	if roomID == "" {
		return ErrTaskRoomRequired
	}
	if service.RoomMode == models.ServiceRoomAny {
		return nil
	}
	var room models.ServiceRoom
	err := tx.Select("room_id").Where("service_id = ? AND room_id = ?", service.ID, roomID).Take(&room).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrTaskRoomNotAllowed
	}
	return err
}

func registrationStatus(tx *gorm.DB, task *models.Task) error {
	return tx.Model(&models.Status{}).Select("name").Where("id=?", task.StatusID).Scan(&task.RegistrationStatusName).Error
}

// Preview uses the same server-side routing rules as registration. Create checks
// the displayed queue again under lock before assigning a registration number.
func (s *TaskStorage) PreviewRecipient(ctx context.Context, id int64, department string, choices map[string]string) (models.Queue, error) {
	var queue models.Queue
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var entry models.Service
		if err := tx.Where("id=? AND active AND EXISTS (SELECT 1 FROM directions WHERE id=services.direction_id AND active)", id).Take(&entry).Error; err != nil {
			return err
		}
		if !access.CurrentApplicant(ctx).CanApply(entry.ApplicantRole) {
			return ErrApplicantRole
		}
		workflow, err := readServiceWorkflow(tx, id)
		if err != nil {
			return err
		}
		task := models.Task{AuthorDepartmentIDAtCreation: department}
		if len(workflow.Stages) > 0 {
			raw, err := json.Marshal(choices)
			if err != nil {
				return err
			}
			task.ExtraFields = string(raw)
			stage, _, err := resolveWorkflowEntry(tx, &task, entry, workflow.Stages)
			if err != nil {
				return err
			}
			task.QueueID = &stage.QueueCode
		} else if _, err := routeNewTask(tx, &task, id, entry.DirectionID, entry.RequiredRoute || entry.Confidential); err != nil {
			return err
		}
		if task.QueueID == nil {
			return nil
		}
		return tx.Where("code=? AND active AND direction_id IN (SELECT id FROM directions WHERE active)", *task.QueueID).Take(&queue).Error
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead})
	return queue, err
}

// Applied only to the owner's query, never to the redacted queue projection.
func listApplicantWorkspace(query *gorm.DB, filter models.TaskListFilter, after *models.TaskListCursor, limit int) ([]models.TaskListItem, error) {
	const rank = `CASE
 WHEN tasks.completed_at IS NOT NULL THEN 0
 WHEN NOT (` + noPendingClarification + `) THEN 4
 WHEN EXISTS (` + currentWorkflowStage + ` AND stage->>'report_required' = 'true'
   AND report.return_reason IS DISTINCT FROM '') THEN 5
 WHEN EXISTS (SELECT 1 FROM task_result_reviews r WHERE r.task_id=tasks.id AND r.waiting_status_id=tasks.status_id AND r.reviewer_uuid::text=tasks.author_id AND r.due_at > statement_timestamp()) THEN 3
 WHEN tasks.certificate_ready_at IS NOT NULL AND tasks.certificate_delivery_method='paper' THEN 2
 WHEN tasks.assignee_uuid IS NOT NULL THEN 1 ELSE 0 END`
	query = query.Where("(tasks.completed_at IS NOT NULL) = ?", *filter.Completed)
	if filter.Search != "" {
		query = query.Where("(strpos(lower(tasks.number),lower(?)) > 0 OR strpos(lower(tasks.title),lower(?)) > 0)", filter.Search, filter.Search)
	}
	query = query.Select(taskSummaryColumns + ", tasks.updated_at AS list_updated_at, left(tasks.result, 200) AS result_excerpt, " + rank + " AS attention")
	if !filter.LatestFirst && !*filter.Completed {
		query = query.Order("attention DESC")
		if after != nil {
			query = query.Where("("+rank+", tasks.updated_at, tasks.uuid) < (?, ?, CAST(? AS uuid))", after.Attention, after.ListUpdatedAt, after.UUID)
		}
	} else if after != nil {
		query = query.Where("(tasks.updated_at,tasks.uuid) < (?, CAST(? AS uuid))", after.ListUpdatedAt, after.UUID)
	}
	var rows []models.TaskListItem
	err := query.Order("tasks.updated_at DESC, tasks.uuid DESC").Limit(limit).Find(&rows).Error
	return rows, err
}

func filterTaskRows(query *gorm.DB, filter models.TaskListFilter) *gorm.DB {
	query = filterTaskDepartments(query, filter.AssigneeIDs, filter.ApplicantDepartmentID)
	if filter.DirectionID != nil {
		query = query.Where("tasks.direction_id = ?", *filter.DirectionID)
	}
	if filter.ServiceID != nil {
		query = query.Where("tasks.service_id = ?", *filter.ServiceID)
	}
	if filter.StatusID != nil {
		query = query.Where("tasks.status_id = ?", *filter.StatusID)
	}
	if filter.PriorityID != nil {
		query = query.Where("tasks.priority_id = ?", *filter.PriorityID)
	}
	if filter.CreatedFrom != nil {
		query = query.Where("tasks.created_at >= ?", *filter.CreatedFrom)
	}
	if filter.CreatedBefore != nil {
		query = query.Where("tasks.created_at < ?", *filter.CreatedBefore)
	}
	return query
}
