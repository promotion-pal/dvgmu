package models

import "time"

type TestBank struct {
	ID                      int64         `gorm:"primaryKey"`
	OwnerUserID             int64         `gorm:"not null;index"`
	Revision                int64         `gorm:"not null;default:1"`
	Title                   string        `gorm:"not null"`
	Type                    string        `gorm:"column:test_type;size:16;not null"`
	ExamKind                string        `gorm:"size:20;not null;default:''"`
	Specialty               string        `gorm:"size:255;not null;default:''"`
	Discipline              string        `gorm:"size:32;not null"`
	FacultyCode             int32         `gorm:"not null"`
	Course                  int32         `gorm:"not null"`
	AcademicYear            string        `gorm:"size:16;not null;default:''"`
	Season                  string        `gorm:"size:16;not null;default:''"`
	VariantCount            int32         `gorm:"not null;default:1"`
	DurationMinutes         int32         `gorm:"not null;default:20"`
	ExcellentFromPercent    int32         `gorm:"not null;default:90"`
	GoodFromPercent         int32         `gorm:"not null;default:80"`
	SatisfactoryFromPercent int32         `gorm:"not null;default:70"`
	Sections                []BankSection `gorm:"serializer:json;type:jsonb;not null"`
	CreatedAt               time.Time     `gorm:"not null"`
	UpdatedAt               time.Time     `gorm:"not null"`
}

func (TestBank) TableName() string { return "test_banks" }

type BankSection struct {
	Name         string      `json:"name"`
	Quota        int32       `json:"quota"`
	ReadyVariant bool        `json:"readyVariant"`
	Topics       []BankTopic `json:"topics"`
}

type BankTopic struct {
	Name      string         `json:"name"`
	Questions []BankQuestion `json:"questions"`
}

type BankQuestion struct {
	Prompt  string       `json:"prompt"`
	Options []BankOption `json:"options"`
}

type BankOption struct {
	Text      string `json:"text"`
	IsCorrect bool   `json:"isCorrect"`
}

type BankVariant struct {
	ID              int64     `gorm:"primaryKey"`
	BankID          int64     `gorm:"not null;index"`
	BankRevision    int64     `gorm:"not null"`
	TestID          int64     `gorm:"not null;uniqueIndex"`
	Title           string    `gorm:"not null"`
	DurationMinutes int32     `gorm:"not null"`
	CreatedAt       time.Time `gorm:"not null"`
}

func (BankVariant) TableName() string { return "test_bank_variants" }
