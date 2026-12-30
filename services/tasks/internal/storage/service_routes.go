package storage

import (
	"context"
	"errors"
	"fmt"

	"dvgmu/tasks/internal/domain/models"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrServiceRoutesVersionConflict = errors.New("service routes version changed")
	ErrServiceRouteQueueUnavailable = errors.New("route queue unavailable")
)

type ServiceRoutesStorage struct {
	db *gorm.DB
}

func NewServiceRoutesStorage(db *gorm.DB) *ServiceRoutesStorage {
	return &ServiceRoutesStorage{db: db}
}

func (s *ServiceRoutesStorage) Get(ctx context.Context, serviceID int64) (models.ServiceRoutes, error) {
	return readServiceRoutes(s.db.WithContext(ctx), serviceID)
}

func readServiceRoutes(db *gorm.DB, serviceID int64) (models.ServiceRoutes, error) {
	var routes models.ServiceRoutes
	err := db.Table("services").
		Select("services.id AS service_id, COALESCE(routes.version, 0) AS version, COALESCE(routes.rules, '[]'::jsonb) AS rules").
		Joins("LEFT JOIN service_routes AS routes ON routes.service_id = services.id").
		Where("services.id = ?", serviceID).Take(&routes).Error
	return routes, err
}

func (s *ServiceRoutesStorage) Replace(ctx context.Context, routes models.ServiceRoutes, expectedVersion int64) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var service models.Service
		if err := tx.Select("id", "certificate_journal", "active").Clauses(clause.Locking{Strength: "NO KEY UPDATE"}).Take(&service, routes.ServiceID).Error; err != nil {
			return err
		}
		current, err := readServiceRoutes(tx, routes.ServiceID)
		if err != nil {
			return err
		}
		if current.Version != expectedVersion {
			return ErrServiceRoutesVersionConflict
		}
		if service.CertificateJournal && service.Active && routes.Resolve("").Outcome != models.RouteMatched {
			return ErrActivationRoute
		}
		return writeServiceRoutes(tx, routes)
	})
}

func serviceQueues(tx *gorm.DB, id int64, codes []string) (map[string]bool, error) {
	var service models.Service
	if err := tx.Select("direction_id").Take(&service, id).Error; err != nil {
		return nil, err
	}
	return lockRouteQueues(tx, codes, service.DirectionID)
}

func checkDepartmentRoutes(routes models.ServiceRoutes) error {
	if routes.Resolve("").Outcome != models.RouteMatched {
		return fmt.Errorf("%w: выберите одну очередь по умолчанию для первого этапа", ErrServiceWorkflowReference)
	}
	seen := map[string]string{}
	for _, rule := range routes.Rules {
		if !rule.Active {
			continue
		}
		if q, ok := seen[rule.ApplicantDepartmentID]; ok && q != rule.QueueID {
			return fmt.Errorf("%w: выберите одну очередь для каждого подразделения", ErrServiceWorkflowReference)
		}
		seen[rule.ApplicantDepartmentID] = rule.QueueID
	}
	return nil
}

func writeServiceRoutes(tx *gorm.DB, routes models.ServiceRoutes) error {
	workflow, err := readServiceWorkflow(tx, routes.ServiceID)
	if err != nil {
		return err
	}
	if len(workflow.Stages) > 0 && workflow.Stages[0].RouteByDepartment {
		if err := checkDepartmentRoutes(routes); err != nil {
			return err
		}
	}
	codes := make([]string, 0, len(routes.Rules))
	for _, rule := range routes.Rules {
		codes = append(codes, rule.QueueID)
	}
	if len(codes) > 0 {
		active, err := serviceQueues(tx, routes.ServiceID, codes)
		if err != nil {
			return err
		}
		for _, rule := range routes.Rules {
			code := rule.QueueID
			enabled, exists := active[code]
			if !exists {
				return fmt.Errorf("%w: queue %q does not exist", ErrServiceRouteQueueUnavailable, code)
			}
			if rule.Active && !enabled {
				return fmt.Errorf("%w: queue %q is inactive", ErrServiceRouteQueueUnavailable, code)
			}
		}
	}
	return tx.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "service_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"version", "rules"}),
	}).Create(&routes).Error
}
