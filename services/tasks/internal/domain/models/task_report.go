package models

import "time"

type TaskReport struct {
	ID           int64     `gorm:"primaryKey;index:task_reports_task_stage_idx,priority:3,sort:desc"`
	TaskID       int64     `gorm:"not null;index:task_reports_task_stage_idx,priority:1"`
	Task         Task      `gorm:"constraint:task_reports_task_id_fkey,OnDelete:CASCADE"`
	StageCode    string    `gorm:"type:varchar(64);not null;index:task_reports_task_stage_idx,priority:2"`
	AuthorID     string    `gorm:"type:uuid;not null"`
	AuthorName   string    `gorm:"not null"`
	CreatedAt    time.Time `gorm:"not null"`
	ReturnReason string    `gorm:"not null;default:''"`
	AcceptedAt   *time.Time
	Files        []TaskReportFile `gorm:"foreignKey:ReportID;constraint:task_report_files_report_id_fkey,OnDelete:CASCADE"`
}

func (r TaskReport) PendingReview() bool {
	return r.ID != 0 && r.ReturnReason == "" && r.AcceptedAt == nil
}

type TaskReportFile struct {
	ID         int64  `gorm:"primaryKey;index:task_report_files_report_idx,priority:2"`
	ReportID   int64  `gorm:"not null;index:task_report_files_report_idx,priority:1"`
	Name       string `gorm:"not null"`
	MainReport bool   `gorm:"not null"`
	Content    []byte `gorm:"not null;check:task_report_files_content_check,octet_length(content) BETWEEN 1 AND 5242880"`
}
