package storage

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"

	"dvgmu/api/internal/domain/models"
	pb "fesmu/contract/fesmu/service/v1"
)

type CertificateStorage struct {
	db           *gorm.DB
	inboxEnabled bool
}

func CertificateStorageNew(db *gorm.DB) *CertificateStorage {
	return &CertificateStorage{db: db}
}

func (s *CertificateStorage) WithInbox(enabled bool) *CertificateStorage {
	s.inboxEnabled = enabled
	return s
}

func (s *CertificateStorage) CertificateOrderCreate(ctx context.Context, o *models.CertificateOrder) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return createCertificateOrder(tx, o)
	})
}

func createCertificateOrder(tx *gorm.DB, o *models.CertificateOrder) error {
	var kind models.CertificateKind
	if err := tx.Raw("SELECT * FROM certificate_catalog WHERE type=? AND NOT archived FOR SHARE", o.Type).Scan(&kind).Error; err != nil {
		return err
	}
	if kind.Type == 0 {
		return models.ErrCertificateUnavailable
	}
	o.Destination, o.CatalogRevision = kind.Destination, kind.Revision
	if err := tx.Create(o).Error; err != nil {
		return err
	}
	if o.TaskAuthor == "" {
		return nil
	}
	return tx.Exec("INSERT INTO certificate_tasks(order_id,author,label) VALUES(?,?,?)", o.ID, o.TaskAuthor, kind.Label).Error
}

// CertificateOrderPrint резервирует номер до рендера, но записывает его только вместе с успешно сформированной справкой.
func (s *CertificateStorage) CertificateOrderPrint(ctx context.Context, order *models.CertificateOrder, by string, at time.Time, render func(*models.CertificateOrder) (bool, error)) error {
	o := *order
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if order.ID == 0 {
			if err := createCertificateOrder(tx, &o); err != nil {
				return err
			}
		} else {
			o = models.CertificateOrder{}
			if err := tx.Raw(`SELECT o.*, t.task_number FROM certificate_orders o
LEFT JOIN certificate_tasks t ON t.order_id=o.id WHERE o.id=? FOR UPDATE OF o`, order.ID).Scan(&o).Error; err != nil {
				return err
			}
			if o.ID == 0 {
				return models.ErrCertificateOrderNotFound
			}
			if o.Status == statusCancelled {
				return models.ErrCertificateCancelled
			}
		}
		first := o.RegistryNumber == ""
		if first {
			if err := tx.Raw("SELECT nextval('certificate_registry_number_seq')::text").Scan(&o.RegistryNumber).Error; err != nil {
				return err
			}
			o.RegisteredAt = &at
		}
		registered, err := render(&o)
		if err != nil {
			return err
		}
		if first && registered {
			if err := tx.Exec("UPDATE certificate_orders SET registry_number=?, registered_at=? WHERE id=?", o.RegistryNumber, at, o.ID).Error; err != nil {
				return err
			}
		} else if first {
			o.RegistryNumber, o.RegisteredAt = "", nil
		}
		if o.Status == statusOrdered {
			return CertificateStorageNew(tx).WithInbox(s.inboxEnabled).CertificateOrderMarkReady(ctx, o.ID, by, at)
		}
		return nil
	})
	if err == nil {
		*order = o
	}
	return err
}

// CertificateOrderFetch — журнал, новые сверху; status UNSPECIFIED — все.
func (s *CertificateStorage) CertificateOrderFetch(ctx context.Context, status pb.CertificateOrderStatus, taskNumber string) ([]*models.CertificateOrder, error) {
	q := s.db.WithContext(ctx).Order("certificate_orders.created_at DESC, certificate_orders.id DESC")
	if taskNumber != "" {
		q = q.Select("certificate_orders.*, certificate_tasks.task_number").Joins("JOIN certificate_tasks ON certificate_tasks.order_id=certificate_orders.id").Where("certificate_tasks.task_number=?", taskNumber)
	}
	if status != pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_UNSPECIFIED {
		q = q.Where("certificate_orders.status = ?", status)
	}
	var out []*models.CertificateOrder
	if err := q.Find(&out).Error; err != nil {
		return nil, err
	}
	return out, nil
}

func (s *CertificateStorage) CertificateOrderByID(ctx context.Context, id int64) (*models.CertificateOrder, error) {
	var o models.CertificateOrder
	if err := s.db.WithContext(ctx).Select("certificate_orders.*, certificate_tasks.task_number").
		Joins("LEFT JOIN certificate_tasks ON certificate_tasks.order_id=certificate_orders.id").First(&o, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, models.ErrCertificateOrderNotFound
		}
		return nil, err
	}
	return &o, nil
}

const (
	statusOrdered   = pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_ORDERED
	statusReady     = pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_READY
	statusIssued    = pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_ISSUED
	statusCancelled = pb.CertificateOrderStatus_CERTIFICATE_ORDER_STATUS_CANCELLED
)

// CertificateOrderFetchByStudent — заказы студента, новые сверху.
func (s *CertificateStorage) CertificateOrderFetchByStudent(ctx context.Context, studentID int64) ([]*models.CertificateOrder, error) {
	var out []*models.CertificateOrder
	err := s.db.WithContext(ctx).Select("certificate_orders.*, certificate_tasks.task_number").
		Joins("LEFT JOIN certificate_tasks ON certificate_tasks.order_id = certificate_orders.id").
		Where("certificate_orders.student_mdm_id = ?", studentID).
		Order("certificate_orders.created_at DESC, certificate_orders.id DESC").Find(&out).Error
	return out, err
}

// CertificateOrderSetFaculty — факультет, группа и зачётка заказа (уточнение
// старых заказов, заведённых до учёта факультета).
func (s *CertificateStorage) CertificateOrderSetFaculty(ctx context.Context, id int64, faculty int32, group, recordBook string) error {
	return s.db.WithContext(ctx).Model(&models.CertificateOrder{}).Where("id = ?", id).
		Updates(map[string]any{"faculty_code": faculty, "group": group, "record_book": recordBook}).Error
}

// CertificateOrderMarkReady — напечатана, ждёт студента. Только из «заказана»:
// перепечатка не меняет, кто и когда напечатал впервые.
func (s *CertificateStorage) CertificateOrderMarkReady(ctx context.Context, id int64, by string, at time.Time) error {
	return s.db.WithContext(ctx).Exec(`WITH prepared AS (
 UPDATE certificate_orders SET status=?, prepared_by=?, ready_at=?
 WHERE id=? AND status=? RETURNING id,delivery_method,ready_at),
 alerts AS (
 INSERT INTO inbox_outbox(event_key,target,occurred_at,retry_at)
 SELECT kind||':'||p.id,p.id::text,due,due
 FROM prepared p JOIN certificate_tasks t ON t.order_id=p.id
 CROSS JOIN LATERAL (VALUES ('ready',p.ready_at),
 ('reminder',((p.ready_at AT TIME ZONE 'Asia/Vladivostok')+interval '3 days') AT TIME ZONE 'Asia/Vladivostok')) jobs(kind,due)
 WHERE ? AND p.delivery_method='paper' ON CONFLICT DO NOTHING)
 UPDATE certificate_tasks SET ready_pending=true,retry_at=now()
 FROM prepared WHERE order_id=prepared.id AND prepared.delivery_method='paper'`,
		statusReady, by, at, id, statusOrdered, s.inboxEnabled).Error
}

// The first receipt wins, even if the student and clerk submit concurrently.
func (s *CertificateStorage) CertificateOrderMarkIssued(ctx context.Context, id int64, by, actorID string, at time.Time) error {
	return s.db.WithContext(ctx).Exec(`WITH issued AS (
 UPDATE certificate_orders SET status=?,issued_by=?,issued_at=?
 WHERE id=? AND status IN (?,?) RETURNING id,delivery_method)
 UPDATE certificate_tasks SET pickup_pending=true,pickup_actor=?,retry_at=now()
 FROM issued WHERE order_id=issued.id AND issued.delivery_method='paper'`,
		statusIssued, by, at, id, statusOrdered, statusReady, actorID).Error
}

// CertificateOrderCancel — отклонена с причиной. Выданную отклонить нельзя.
func (s *CertificateStorage) CertificateOrderCancel(ctx context.Context, id int64, reason, by string) error {
	return s.db.WithContext(ctx).Exec(`WITH refused AS (
 UPDATE certificate_orders SET status=?,cancel_reason=?,prepared_by=?
 WHERE id=? AND status IN (?,?) RETURNING id),
 alerts AS (
 INSERT INTO inbox_outbox(event_key,target,occurred_at,retry_at)
 SELECT 'refused:'||r.id,r.id::text,now(),now() FROM refused r
 JOIN certificate_tasks t ON t.order_id=r.id WHERE ?)
 UPDATE certificate_tasks SET refusal_pending_at=now(),ready_pending=false,retry_at=now()
 FROM refused WHERE order_id=refused.id`, statusCancelled, reason, by, id, statusOrdered, statusReady, s.inboxEnabled).Error
}

func (s *CertificateStorage) Kinds(ctx context.Context) ([]models.CertificateKind, error) {
	var list []models.CertificateKind
	err := s.db.WithContext(ctx).Table("certificate_catalog").Order("type DESC").Find(&list).Error
	return list, err
}

func (s *CertificateStorage) SaveKind(ctx context.Context, k models.CertificateKind) (bool, error) {
	res := s.db.WithContext(ctx).Exec("UPDATE certificate_catalog SET label=?,archived=?,destination=?,revision=revision+1 WHERE type=? AND revision=?", k.Label, k.Archived, k.Destination, k.Type, k.Revision)
	return res.RowsAffected == 1, res.Error
}

// ConfirmPaperPickup writes the receipt and schedules delivery to Tasks atomically.
// Orders predating the Tasks integration have no matching certificate_tasks row.
func (s *CertificateStorage) ConfirmPaperPickup(ctx context.Context, id, studentID int64, by string, at time.Time) error {
	return s.db.WithContext(ctx).Exec(`WITH received AS (
 UPDATE certificate_orders SET status=?, issued_by=?, issued_at=?
 WHERE id=? AND student_mdm_id=? AND delivery_method='paper' AND status=?
 RETURNING id)
 UPDATE certificate_tasks SET pickup_pending=true,retry_at=now()
 FROM received WHERE order_id=received.id`, statusIssued, by, at, id, studentID, statusReady).Error
}
