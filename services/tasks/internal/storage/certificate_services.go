package storage

import (
	"context"
	"errors"

	"gorm.io/gorm"
)

var (
	ErrJournalUnavailable = errors.New("Выберите опубликованный шаблон и отключённую услугу без заявок, этапов, привязки к помещению и автоматической выдачи PDF.")
	ErrJournalBinding     = errors.New("У услуги с журналом нельзя убрать регистрацию, отвязать шаблон или удалить услугу. Для остановки приёма заказов отключите услугу.")
	ErrJournalOptions     = errors.New("Для услуги с журналом недоступны дополнительные поля, привязка к помещению и многоэтапная обработка.")
	ErrJournalSettings    = errors.New("Для приёма заказов нужны опубликованный шаблон, активный начальный статус без завершения и приоритет.")
)

func (s DocumentTemplates) CertificateServiceIDs(ctx context.Context) ([]int64, error) {
	var ids []int64
	err := s.DB.WithContext(ctx).Table("services").Where("certificate_journal").Order("id").Pluck("id", &ids).Error
	return ids, err
}

func checkJournalSettings(tx *gorm.DB, id int64) error {
	var enabled bool
	if err := tx.Raw(`SELECT EXISTS (SELECT FROM service_settings s
 JOIN statuses st ON st.id=s.initial_status_id AND st.active AND NOT st.terminal
 JOIN priorities p ON p.id=s.default_priority_id AND p.active
 JOIN service_document_templates b ON b.service_id=s.service_id AND b.published
 WHERE s.service_id=?)`, id).Scan(&enabled).Error; err != nil {
		return err
	}
	if !enabled {
		return ErrJournalSettings
	}
	return nil
}

func connectJournal(tx *gorm.DB, id int64, template *InitialPDFTemplate) error {
	if template == nil {
		return ErrJournalUnavailable
	}
	var blocked bool
	if err := tx.Raw(`SELECT EXISTS (SELECT FROM tasks WHERE service_id=?) OR
 EXISTS (SELECT FROM service_workflows WHERE service_id=? AND jsonb_array_length(stages)>0)`, id, id).Scan(&blocked).Error; err != nil {
		return err
	}
	if blocked {
		return ErrJournalUnavailable
	}
	if err := template.linkPublishedCertificate(tx, id); err != nil {
		return err
	}
	return tx.Exec(`INSERT INTO statuses(code,name,terminal) VALUES
 ('certificate-ready','Справка готова к выдаче',false),
 ('certificate-signature','Ожидает подписи',false),
 ('certificate-done','Справка выдана',true),
 ('certificate-refused','В выдаче справки отказано',true)
 ON CONFLICT (code) DO NOTHING`).Error
}
