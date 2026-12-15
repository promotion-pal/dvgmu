package models

import (
	"time"

	"fesmu/contract/file/entity"
	"fesmu/contract/file/enum"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type File struct {
	ID           int64             `gorm:"primaryKey"`
	UserID       int64             `gorm:"not null;index:idx_files_user_id_created_at,priority:1"`
	FileName     string            `gorm:"not null"`
	RelativePath string            `gorm:"not null"`
	MimeType     string            `gorm:"not null"`
	FileSize     int64             `gorm:"not null"`
	Type         enum.DocumentType `gorm:"not null"`
	CreatedAt    time.Time         `gorm:"not null;index:idx_files_user_id_created_at,priority:2,sort:desc"`
}

func (f File) ToProto() *entity.File {
	return &entity.File{Id: f.ID, UserId: f.UserID, FileName: f.FileName, FileSize: f.FileSize, MimeType: f.MimeType, Type: f.Type, CreatedAt: timestamppb.New(f.CreatedAt)}
}

type DocumentRequest struct {
	ID          int64                      `gorm:"primaryKey"`
	UserID      int64                      `gorm:"not null;index:idx_document_requests_user_id,priority:1"`
	Type        enum.DocumentType          `gorm:"not null"`
	Quantity    int32                      `gorm:"not null"`
	Status      enum.DocumentRequestStatus `gorm:"not null;default:1;index:idx_document_requests_status,priority:1"`
	CreatedAt   time.Time                  `gorm:"not null;index:idx_document_requests_user_id,priority:2,sort:desc"`
	UpdatedAt   time.Time                  `gorm:"not null"`
	CompletedAt *time.Time
}

type DocumentTemplate struct {
	Key       string    `gorm:"primaryKey;size:100"`
	Content   string    `gorm:"not null;type:text"`
	UpdatedAt time.Time `gorm:"not null"`
}

func (r DocumentRequest) ToProto() *entity.DocumentRequest {
	item := &entity.DocumentRequest{Id: r.ID, UserId: r.UserID, Type: r.Type, Quantity: r.Quantity, Status: r.Status, CreatedAt: timestamppb.New(r.CreatedAt), UpdatedAt: timestamppb.New(r.UpdatedAt)}
	if r.CompletedAt != nil {
		item.CompletedAt = timestamppb.New(*r.CompletedAt)
	}
	return item
}
