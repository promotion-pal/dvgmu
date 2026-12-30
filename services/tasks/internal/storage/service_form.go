package storage

import (
	"context"
	"errors"

	"dvgmu/tasks/internal/domain/models"
	api "fesmu/contract/tasks/service"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrServiceFormVersionConflict = errors.New("service form version changed")

type ServiceFormStorage struct {
	db *gorm.DB
}

func NewServiceFormStorage(db *gorm.DB) *ServiceFormStorage {
	return &ServiceFormStorage{db: db}
}

func (s *ServiceFormStorage) Get(ctx context.Context, serviceID int64) (models.ServiceFormVersion, error) {
	return loadFormVersion(visibleServices(ctx, s.db.WithContext(ctx), false), serviceID, true)
}

// Only expose the IDs for a visible service. The picker reads current
// names and locations from the active facilities directory.
func (s *ServiceFormStorage) RoomPolicy(ctx context.Context, id int64) (models.ServiceRoomMode, []models.ServiceRoom, error) {
	var entry models.Service
	var rooms []models.ServiceRoom
	db := s.db.WithContext(ctx)
	if err := visibleServices(ctx, db, false).Select("room_mode").Take(&entry, id).Error; err != nil {
		return "", nil, err
	}
	if entry.RoomMode == models.ServiceRoomSelected {
		if err := db.Select("room_id").Where("service_id = ?", id).Order("room_id").Find(&rooms).Error; err != nil {
			return "", nil, err
		}
	}
	return entry.RoomMode, rooms, nil
}

func readServiceForm(db *gorm.DB, serviceID int64) (models.ServiceFormVersion, error) {
	return loadFormVersion(db, serviceID, false)
}

func loadFormVersion(db *gorm.DB, serviceID int64, withRoute bool) (models.ServiceFormVersion, error) {
	var form models.ServiceFormVersion
	columns := "services.id AS service_id, COALESCE(forms.version, 0) AS version, COALESCE(forms.schema, '{}'::jsonb) AS schema"
	if withRoute {
		columns += ", EXISTS(SELECT 1 FROM service_workflows w WHERE w.service_id=services.id AND jsonb_path_exists(w.stages, '$[*].actions[*].confirm_booking')) AS has_booking"
	}
	err := db.Table("services").
		Select(columns).
		Joins("LEFT JOIN LATERAL (SELECT version, schema FROM service_form_versions WHERE service_id = services.id ORDER BY version DESC LIMIT 1) AS forms ON true").
		Where("services.id = ?", serviceID).Take(&form).Error
	return form, err
}

func (s *ServiceFormStorage) Replace(ctx context.Context, serviceID, expectedVersion int64, schema string, descriptionHidden bool, checkPDF FormPDFCheck) (int64, error) {
	nextVersion := expectedVersion + 1
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var service models.Service
		if err := tx.Select("id", "description_required", "certificate_journal").Clauses(clause.Locking{Strength: "UPDATE"}).Take(&service, serviceID).Error; err != nil {
			return err
		}
		if service.CertificateJournal {
			var hasFields bool
			if err := tx.Raw("SELECT COALESCE(jsonb_array_length(?::jsonb->'fields'),0)>0", schema).Scan(&hasFields).Error; err != nil {
				return err
			}
			if hasFields {
				return ErrJournalOptions
			}
		}
		if descriptionHidden && service.DescriptionRequired {
			return ErrDescriptionRequired
		}
		var current int64
		if err := tx.Model(&models.ServiceFormVersion{}).
			Select("COALESCE(MAX(version), 0)").Where("service_id = ?", serviceID).Scan(&current).Error; err != nil {
			return err
		}
		if current != expectedVersion {
			return ErrServiceFormVersionConflict
		}
		if err := tx.Create(&models.ServiceFormVersion{ServiceID: serviceID, Version: nextVersion, Schema: schema}).Error; err != nil {
			return err
		}
		return checkFormChange(tx, serviceID, checkPDF)
	})
	return nextVersion, err
}

type FormPDFCheck func(int64, *api.DocumentDraft) error

func checkFormChange(tx *gorm.DB, id int64, checkPDF FormPDFCheck) error {
	if err := checkEntryAfterFormChange(tx, id); err != nil {
		return err
	}
	templates := DocumentTemplates{DB: tx}
	ctx := tx.Statement.Context
	version, err := templates.PublishedVersionForService(ctx, id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	draft, err := templates.PublishedSnapshot(ctx, version)
	if err != nil {
		return err
	}
	return checkPDF(id, draft)
}
