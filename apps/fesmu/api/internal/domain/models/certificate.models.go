package models

import (
	"errors"
	"time"

	"google.golang.org/protobuf/types/known/timestamppb"

	pb "fesmu/contract/fesmu/service/v1"
	fileenum "fesmu/contract/file/enum"
)

var ErrCertificateUnavailable = errors.New("certificate unavailable")

var ErrCertificateCancelled = errors.New("заказ отклонён — печатать нечего")

var ErrCertificateOrderNotFound = errors.New("certificate order not found")

// CertificateOrder — строка журнала справок.
type CertificateKind struct {
	Type        int32  `json:"type"`
	Label       string `json:"label"`
	Archived    bool   `json:"archived"`
	Destination int32  `json:"destination"`
	Revision    int32  `json:"revision"`
}

type CertificateOrder struct {
	TaskNumber      string     `gorm:"->;-:migration"`
	RegistryNumber  string     `gorm:"->;type:bigint"`
	RegisteredAt    *time.Time `gorm:"->"`
	TaskAuthor      string     `gorm:"-"`
	Destination     int32
	CatalogRevision int32
	ID              int64 `gorm:"primaryKey;autoIncrement"`
	StudentMdmID    int64
	StudentName     string
	Type            fileenum.FileGenerateType `gorm:"type:integer"`
	Copies          int32
	DeliveryMethod  string
	Status          pb.CertificateOrderStatus `gorm:"type:smallint"`
	OrderedBy       string
	IssuedBy        string
	IssuedAt        *time.Time
	CreatedAt       time.Time

	// Факультет по зачётке на момент заказа (0 — не определён), снимок группы
	// и зачётки — для журнала деканата.
	FacultyCode  int32
	Group        string
	RecordBook   string
	PreparedBy   string
	ReadyAt      *time.Time
	CancelReason string
}

func (CertificateOrder) TableName() string { return "certificate_orders" }

// ToProto — facultyLabel передаёт пакет certificate (там правило факультетов).
func (o *CertificateOrder) ToProto(facultyLabel func(int32) string) *pb.CertificateOrderEntry {
	e := &pb.CertificateOrderEntry{
		Id:             o.ID,
		TaskNumber:     o.TaskNumber,
		RegistryNumber: o.RegistryNumber,
		StudentMdmId:   o.StudentMdmID,
		StudentName:    o.StudentName,
		Type:           o.Type,
		Copies:         o.Copies,
		DeliveryMethod: o.DeliveryMethod,
		Status:         o.Status,
		OrderedBy:      o.OrderedBy,
		CreatedAt:      timestamppb.New(o.CreatedAt),
		IssuedBy:       o.IssuedBy,
		Faculty:        facultyLabel(o.FacultyCode),
		Group:          o.Group,
		RecordBook:     o.RecordBook,
		PreparedBy:     o.PreparedBy,
		CancelReason:   o.CancelReason,
	}
	if o.RegisteredAt != nil {
		e.RegisteredAt = timestamppb.New(*o.RegisteredAt)
	}
	if o.IssuedAt != nil {
		e.IssuedAt = timestamppb.New(*o.IssuedAt)
	}
	if o.ReadyAt != nil {
		e.ReadyAt = timestamppb.New(*o.ReadyAt)
	}
	return e
}
