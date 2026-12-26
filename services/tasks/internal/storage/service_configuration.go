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

type ServiceConfiguration struct {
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
	if config.Form, err = readServiceForm(tx, id); err != nil {
		return config, err
	}
	if config.Settings, err = readServiceSettings(tx, id); err != nil {
		return config, err
	}
	config.Routes, err = readServiceRoutes(tx, id)
	return config, err
}

func (s *ServiceStorage) SaveConfiguration(ctx context.Context, entry models.Service, expectedVersion, schema string,
	settings models.ServiceSettings, rules []models.ServiceRouteRule, checkPDF FormPDFCheck,
) (int64, error) {
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		current := ServiceConfiguration{Form: models.ServiceFormVersion{Schema: "{}"}}
		if entry.ID == 0 {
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
		}

		// Existing tasks retain the access mode captured on submission.
		if entry != current.Entry {
			if err := tx.Model(&entry).Select("direction_id", "code", "name", "description", "sort_order", "active", "applicant_role", "confidential", "required_route", "description_required").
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
		if !slices.Equal(current.Routes.Rules, rules) {
			routes := models.ServiceRoutes{ServiceID: entry.ID, Version: current.Routes.Version + 1, Rules: rules}
			return writeServiceRoutes(tx, routes)
		}
		return nil
	})
	return entry.ID, err
}

func (c *ServiceConfiguration) checkReadiness(tx *gorm.DB) error {
	var rows []struct {
		Name                             string
		HasExecutor, HasQueue, HasAction bool
	}
	if err := tx.Raw(`SELECT stage->>'name' AS name,
 EXISTS (SELECT FROM task_access_sources a WHERE a.scope=s.direction_id::text AND a.role='executor' AND
 ((stage->'executor_uuids' IS NULL AND stage->'executor_group_ids' IS NULL)
 OR (stage->'executor_uuids') @> jsonb_build_array(a.user_uuid::text)
 OR (a.group_id IS NOT NULL AND stage->'executor_group_ids' @> to_jsonb(a.group_id)))) AS has_executor,
 EXISTS(SELECT FROM queues WHERE code=stage->>'queue_code' AND active) AS has_queue,
 jsonb_array_length(stage->'actions')>0 AS has_action
 FROM services s JOIN service_workflows w ON w.service_id=s.id CROSS JOIN LATERAL jsonb_array_elements(w.stages) WITH ORDINALITY AS stages(stage,n)
 WHERE s.id=? ORDER BY n`, c.Entry.ID).Scan(&rows).Error; err != nil {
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
	var state struct{ HasExecutor, HasCompletion, MissingPDF bool }
	if err := tx.Raw(`SELECT EXISTS(SELECT FROM effective_direction_access WHERE direction_id=? AND role='executor') AS has_executor,
 EXISTS(SELECT FROM service_complete_transitions WHERE service_id=?) AS has_completion,
 EXISTS(SELECT FROM service_workflows w,jsonb_array_elements(w.stages) st,jsonb_array_elements(st->'actions') act
 WHERE w.service_id=? AND act->>'issue_result_pdf'='true') AND NOT COALESCE((
 SELECT (v.snapshot->'autoPdfServiceIds') @> jsonb_build_array(b.service_id::text)
 FROM service_document_templates b JOIN document_versions v ON v.template_id=b.template_id
 WHERE b.service_id=? AND b.published ORDER BY v.version DESC LIMIT 1),false) AS missing_pdf`, c.Entry.DirectionID, c.Entry.ID, c.Entry.ID, c.Entry.ID).Scan(&state).Error; err != nil {
		return err
	}
	if len(rows) == 0 {
		if !state.HasExecutor {
			c.Warnings = append(c.Warnings, "Нет исполнителей направления")
		}
		if !state.HasCompletion {
			c.Warnings = append(c.Warnings, "Нет перехода завершения")
		}
	}
	if state.MissingPDF {
		c.Warnings = append(c.Warnings, "Для выдачи PDF нужен опубликованный шаблон с включённой выдачей")
	}
	return nil
}
