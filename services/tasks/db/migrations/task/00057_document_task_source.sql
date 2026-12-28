-- +goose Up
INSERT INTO document_sources (category, key, label, type, hint)
VALUES ('Заявка', 'task.field', 'Поле заявки', 'any', 'Для каждой услуги выберите вопрос формы или реквизит заявки.');

-- +goose Down
DELETE FROM document_sources WHERE key = 'task.field';
