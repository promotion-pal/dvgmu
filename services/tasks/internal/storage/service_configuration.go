package storage

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"slices"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrServiceConfigurationVersionConflict = errors.New("service configuration version changed")

type Processing struct {
	StartFrom, StartTo, CompleteFrom, CompleteTo int64
	CompletionMinutes, WarningHours              int32
	NotifyOverdue                                bool
}

type ServiceConfiguration struct {
	PublishedCertificate *InitialPDFTemplate
	Rooms                []models.ServiceRoom
	Processing           Processing
	ExecutorCount        int32
	PDFTemplate          string
	ReviewEnabled        bool
	Warnings, StageNames []string
	Entry                models.Service
	Form                 models.ServiceFormVersion
	Settings             models.ServiceSettings
	Routes               models.ServiceRoutes
}

func (c ServiceConfiguration) Version() string {
	entry := c.Entry
	// The independent form and routing APIs already maintain versions. Include the
	// catalog and defaults values so edits through their APIs are detected as well.
	data := fmt.Sprintf("%d/%d/%q/%q/%q/%d/%t/%t/%t/%t/%q/%d/%d/%d/%d",
		entry.ID, entry.DirectionID, entry.Code, entry.Name, entry.Description, entry.SortOrder, entry.Active, entry.Confidential, entry.RequiredRoute, entry.DescriptionRequired, entry.ApplicantRole,
		c.Form.Version, c.Routes.Version, c.Settings.InitialStatusID, c.Settings.DefaultPriorityID)
	data += fmt.Sprintf("/%v/%t/%t/%t/%d", c.Processing, entry.CertificateJournal, entry.Paper, entry.Electronic, entry.PublishedVersionID)
	return fmt.Sprintf("%x", sha256.Sum256([]byte(data)))
}

func (s *ServiceStorage) GetConfiguration(ctx context.Context, id int64) (ServiceConfiguration, error) {
	var config ServiceConfiguration
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		config, err = readServiceConfiguration(tx, id, "SHARE")
		if err == nil {
			err = config.checkReadiness(tx)
		}
		return err
	})
	return config, err
}

func readServiceConfiguration(tx *gorm.DB, id int64, lock string) (ServiceConfiguration, error) {
	var config ServiceConfiguration
	if err := tx.Clauses(clause.Locking{Strength: lock}).Take(&config.Entry, id).Error; err != nil {
		return config, err
	}
	var err error
	if config.Form, err = loadFormVersion(tx, id, true); err != nil {
		return config, err
	}
	if config.Settings, err = readServiceSettings(tx, id); err != nil {
		return config, err
	}
	if err := tx.Raw(`SELECT a.from_status_id AS start_from,a.to_status_id AS start_to,
 c.from_status_id AS complete_from,c.to_status_id AS complete_to,
 s.sla_completion_minutes AS completion_minutes,s.warning_hours,s.notify_overdue
 FROM services s LEFT JOIN service_start_transitions a ON a.service_id=s.id
 LEFT JOIN service_complete_transitions c ON c.service_id=s.id WHERE s.id=?`, id).Scan(&config.Processing).Error; err != nil {
		return config, err
	}
	if config.Entry.CertificateJournal {
		var binding InitialPDFTemplate
		if err := tx.Raw(`SELECT t.id,t.revision,v.id AS published_version_id
 FROM service_document_templates b JOIN document_templates t ON t.id=b.template_id
 JOIN document_versions v ON v.template_id=t.id
 WHERE b.service_id=? AND b.published ORDER BY v.version DESC LIMIT 1`, id).Scan(&binding).Error; err != nil {
			return config, err
		}
		if binding.ID != 0 {
			config.PublishedCertificate = &binding
			config.Entry.PublishedVersionID = binding.PublishedVersionID
		}
	}
	config.Routes, err = readServiceRoutes(tx, id)
	return config, err
}

func (s *ServiceStorage) SaveConfiguration(ctx context.Context, entry models.Service, expectedVersion, schema string,
	settings models.ServiceSettings, rules []models.ServiceRouteRule, checkPDF FormPDFCheck, processing *Processing, stages []models.WorkflowStage, template *InitialPDFTemplate,
) (int64, error) {
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		current := ServiceConfiguration{Processing: Processing{WarningHours: -1}, Form: models.ServiceFormVersion{Schema: "{}"}}
		creating := entry.ID == 0
		if !creating && template != nil && entry.CertificateJournal {
			// PublishChecked also locks the template before locking the service.
			if err := tx.Exec("SELECT id FROM document_templates WHERE id=? FOR UPDATE", template.ID).Error; err != nil {
				return err
			}
		}
		if creating {
			if entry.ApplicantRole == "" {
				entry.ApplicantRole = "all"
			}
			// GORM treats false as unset for a field with a true default on insert.
			created := entry
			if err := tx.Create(&created).Error; err != nil {
				return err
			}
			entry.ID = created.ID
			current.Entry = created
		} else {
			var err error
			current, err = readServiceConfiguration(tx, entry.ID, "NO KEY UPDATE")
			if err != nil {
				return err
			}
			if entry.ApplicantRole == "" {
				entry.ApplicantRole = current.Entry.ApplicantRole
			}
			if current.Version() != expectedVersion {
				return ErrServiceConfigurationVersionConflict
			}
			if current.Entry.CertificateJournal {
				if !entry.CertificateJournal {
					return ErrJournalBinding
				}
				if template != nil {
					existing := current.PublishedCertificate
					if existing == nil || existing.ID != template.ID || existing.Revision != template.Revision || existing.PublishedVersionID != template.PublishedVersionID {
						return ErrTemplateConflict
					}
				}
			} else if entry.CertificateJournal && (current.Entry.Active || current.Entry.RoomMode != models.ServiceRoomNone) {
				return ErrJournalUnavailable
			}
		}

		// Existing tasks retain the access mode captured on submission.
		if entry != current.Entry {
			if err := tx.Model(&entry).Select("direction_id", "code", "name", "description", "sort_order", "active", "applicant_role", "confidential", "required_route", "description_required", "certificate_journal", "paper", "electronic").
				Updates(&entry).Error; err != nil {
				return err
			}
		}
		if settings.InitialStatusID != 0 &&
			(settings.InitialStatusID != current.Settings.InitialStatusID || settings.DefaultPriorityID != current.Settings.DefaultPriorityID) {
			settings.ServiceID = entry.ID
			if err := writeServiceSettings(tx, settings); err != nil {
				return err
			}
		}
		var sameForm bool
		if err := tx.Raw("SELECT ?::jsonb = ?::jsonb", current.Form.Schema, schema).Scan(&sameForm).Error; err != nil {
			return err
		}
		if !sameForm {
			form := models.ServiceFormVersion{ServiceID: entry.ID, Version: current.Form.Version + 1, Schema: schema}
			if err := tx.Create(&form).Error; err != nil {
				return err
			}
			if err := checkFormChange(tx, entry.ID, checkPDF); err != nil {
				return err
			}
		}
		if processing != nil {
			if err := processing.save(tx, entry.ID, current.Processing); err != nil {
				return err
			}
		}
		if !slices.Equal(current.Routes.Rules, rules) || (entry.DirectionID != current.Entry.DirectionID && len(rules) > 0) {
			routes := models.ServiceRoutes{ServiceID: entry.ID, Version: current.Routes.Version + 1, Rules: rules}
			if err := writeServiceRoutes(tx, routes); err != nil {
				return err
			}
		}
		if entry.CertificateJournal {
			if creating || !current.Entry.CertificateJournal {
				if err := connectJournal(tx, entry.ID, template); err != nil {
					return err
				}
			}
		} else if template != nil {
			if err := template.linkDraft(tx, entry.ID); err != nil {
				return err
			}
		}
		if len(stages) > 0 {
			workflow := models.ServiceWorkflow{ServiceID: entry.ID, Version: 1, Stages: stages}
			if err := checkWorkflowFormReferences(tx, workflow); err != nil {
				return err
			}
			if err := checkWorkflowReferences(tx, workflow); err != nil {
				return err
			}
			return tx.Create(&workflow).Error
		}
		if entry.Active && (creating || !current.Entry.Active || entry.CertificateJournal) {
			return checkActivationRoute(tx, entry.ID, entry.CertificateJournal)
		}
		return nil
	})
	return entry.ID, err
}

var ErrActivationRoute = errors.New("Для включения услуги выберите одну активную очередь по умолчанию или настройте этапы.")

func checkActivationRoute(tx *gorm.DB, id int64, journal bool) error {
	if journal {
		if err := checkJournalSettings(tx, id); err != nil {
			return err
		}
	}
	workflow, err := readServiceWorkflow(tx, id)
	if err != nil {
		return err
	}
	if len(workflow.Stages) > 0 {
		return checkWorkflowReferences(tx, workflow)
	}
	routes, err := readServiceRoutes(tx, id)
	if err != nil {
		return err
	}
	primary := routes.Resolve("")
	if primary.Outcome != models.RouteMatched {
		return ErrActivationRoute
	}
	active, err := serviceQueues(tx, id, []string{primary.QueueID})
	if err != nil {
		return err
	}
	if !active[primary.QueueID] {
		return ErrActivationRoute
	}
	return nil
}

func (c *ServiceConfiguration) checkReadiness(tx *gorm.DB) error {
	if c.Entry.RoomMode == models.ServiceRoomSelected {
		if err := tx.Where("service_id = ?", c.Entry.ID).Order("room_id").Find(&c.Rooms).Error; err != nil {
			return err
		}
	}
	var rows []struct {
		Name                             string
		HasExecutor, HasQueue, HasAction bool
	}
	if err := tx.Raw(`SELECT stage->>'name' AS name,
 EXISTS (SELECT FROM task_access_sources a WHERE a.scope=(SELECT direction_id::text FROM queues WHERE code=destination.queue_code) AND a.role='executor' AND
 ((stage->'executor_uuids' IS NULL AND stage->'executor_group_ids' IS NULL)
 OR (stage->'executor_uuids') @> jsonb_build_array(a.user_uuid::text)
 OR (a.group_id IS NOT NULL AND stage->'executor_group_ids' @> to_jsonb(a.group_id)))) AS has_executor,
 EXISTS(SELECT FROM queues WHERE code=destination.queue_code AND active AND direction_id IN (SELECT id FROM directions WHERE active)) AS has_queue,
 jsonb_array_length(stage->'actions')>0 AS has_action
 FROM services s JOIN service_workflows w ON w.service_id=s.id CROSS JOIN LATERAL jsonb_array_elements(w.stages) WITH ORDINALITY AS stages(stage,n)
 CROSS JOIN LATERAL (SELECT CASE WHEN stage->>'route_by_department'='true' THEN ?::text ELSE stage->>'queue_code' END AS queue_code) destination
 WHERE s.id=? ORDER BY n`, c.Routes.Resolve("").QueueID, c.Entry.ID).Scan(&rows).Error; err != nil {
		return err
	}
	for _, r := range rows {
		c.StageNames = append(c.StageNames, r.Name)
		if !r.HasExecutor {
			c.Warnings = append(c.Warnings, r.Name+" — нет доступных исполнителей")
		}
		if !r.HasQueue {
			c.Warnings = append(c.Warnings, r.Name+" — очередь недоступна")
		}
		if !r.HasAction {
			c.Warnings = append(c.Warnings, r.Name+" — нет действий")
		}
	}
	var state struct {
		ExecutorCount           int32
		PDFTemplate             string
		ReviewEnabled, NeedsPDF bool
	}
	if err := tx.Raw(`SELECT
 (SELECT count(DISTINCT user_uuid) FROM effective_direction_access WHERE direction_id=? AND role='executor') AS executor_count,
 EXISTS(SELECT FROM service_result_review_settings WHERE service_id=?) AS review_enabled,
 EXISTS(SELECT FROM service_workflows w,jsonb_array_elements(w.stages) st,jsonb_array_elements(st->'actions') act
 WHERE w.service_id=? AND act->>'issue_result_pdf'='true') AS needs_pdf,
 (SELECT CASE WHEN (v.snapshot->'autoPdfServiceIds') @> jsonb_build_array(b.service_id::text)
 THEN v.snapshot->>'title' END FROM service_document_templates b JOIN document_versions v ON v.template_id=b.template_id
 WHERE b.service_id=? AND b.published ORDER BY v.version DESC LIMIT 1) AS pdf_template`, c.Entry.DirectionID, c.Entry.ID, c.Entry.ID, c.Entry.ID).Scan(&state).Error; err != nil {
		return err
	}
	c.ExecutorCount, c.PDFTemplate, c.ReviewEnabled = state.ExecutorCount, state.PDFTemplate, state.ReviewEnabled
	if len(rows) == 0 {
		if c.ExecutorCount == 0 {
			c.Warnings = append(c.Warnings, "Нет исполнителей направления")
		}
		if c.Processing.CompleteTo == 0 && !c.Entry.CertificateJournal {
			c.Warnings = append(c.Warnings, "Нет перехода завершения")
		}
	}
	if state.NeedsPDF && c.PDFTemplate == "" {
		c.Warnings = append(c.Warnings, "Для выдачи PDF нужен опубликованный шаблон с включённой выдачей")
	}
	return nil
}

func (p Processing) save(tx *gorm.DB, id int64, old Processing) error {
	settings := NewServiceSettingsStorage(tx)
	ctx := tx.Statement.Context
	if p.StartFrom != old.StartFrom || p.StartTo != old.StartTo {
		var start *models.ServiceStartTransition
		if p.StartTo != 0 {
			start = &models.ServiceStartTransition{ServiceID: id, FromStatusID: p.StartFrom, ToStatusID: p.StartTo}
		}
		if err := settings.UpdateStartTransition(ctx, id, start); err != nil {
			return err
		}
	}
	if p.CompleteFrom != old.CompleteFrom || p.CompleteTo != old.CompleteTo {
		var complete *models.ServiceCompleteTransition
		if p.CompleteTo != 0 {
			complete = &models.ServiceCompleteTransition{ServiceID: id, FromStatusID: p.CompleteFrom, ToStatusID: p.CompleteTo}
		}
		if err := settings.UpdateCompleteTransition(ctx, id, complete); err != nil {
			return err
		}
	}
	if p.CompletionMinutes != old.CompletionMinutes || p.WarningHours != old.WarningHours || p.NotifyOverdue != old.NotifyOverdue {
		return settings.UpdateSLA(ctx, id, p.CompletionMinutes, &p.WarningHours, p.NotifyOverdue)
	}
	return nil
}
