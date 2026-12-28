-- +goose Up
ALTER TABLE services
    ADD COLUMN certificate_journal boolean NOT NULL DEFAULT false,
    ADD COLUMN paper boolean NOT NULL DEFAULT false,
    ADD COLUMN electronic boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT service_certificate_delivery CHECK (
        certificate_journal = (paper OR electronic) AND (NOT certificate_journal OR applicant_role = 'student')
    );

ALTER TABLE tasks
    ADD COLUMN certificate_version_id bigint REFERENCES document_versions(id),
    ADD COLUMN certificate_delivery_method text CHECK (certificate_delivery_method IN ('paper', 'electronic')),
    ADD CONSTRAINT task_certificate_delivery CHECK (
        (certificate_version_id IS NULL) = (certificate_delivery_method IS NULL)
    );

UPDATE services SET certificate_journal = true, paper = true, electronic = true, applicant_role = 'student'
WHERE id IN (SELECT service_id FROM certificate_services);

UPDATE document_templates
SET draft = draft - 'journalType' - 'certificateTypes', revision = revision + 1
WHERE draft ?| ARRAY['journalType', 'certificateTypes'];

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION queue_task_alert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO inbox_outbox(event_key,target,occurred_at,retry_at)
 SELECT 'task:'||NEW.id,NEW.id::text,NEW.created_at,now()
 FROM tasks t WHERE t.id=NEW.task_id AND NOT t.confidential AND t.certificate_version_id IS NULL;
 RETURN NEW;
END $$;
-- +goose StatementEnd

ALTER TABLE certificate_services RENAME TO legacy_certificate_services;

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    RAISE EXCEPTION 'Arbitrary certificate services and pinned versions cannot be represented in the former catalog';
END $$;
-- +goose StatementEnd
