-- +goose Up
CREATE TABLE task_group_sync(group_id bigint PRIMARY KEY, valid_until timestamptz NOT NULL);
INSERT INTO directions(code,name) VALUES ('fesmu-certificates','Справки студентов');
INSERT INTO statuses(code,name) VALUES ('certificate-new','Заказана');
INSERT INTO priorities(code,name) VALUES ('certificate-standard','Обычный (справки)');
INSERT INTO queues(code,name) VALUES
 ('cert-common','Справки — общий журнал'),('cert-10','Справки — лечебный факультет'),
 ('cert-20','Справки — педиатрический факультет'),('cert-30','Справки — стоматологический факультет'),
 ('cert-40','Справки — фармация и биомедицина'),('cert-71','Справки — медико-гуманитарный факультет');
INSERT INTO services(direction_id,code,name,description)
SELECT id,kind.code,kind.name,'Заказ из кабинета студента'
FROM directions CROSS JOIN (VALUES ('certificate-6','Об обучении'),('certificate-7','О зачислении')) kind(code,name)
WHERE directions.code='fesmu-certificates';
CREATE TABLE certificate_services (
    type_id integer PRIMARY KEY,
    service_id bigint UNIQUE NOT NULL REFERENCES services(id) ON DELETE RESTRICT
);
INSERT INTO certificate_services
SELECT CASE s.code WHEN 'certificate-6' THEN 6 ELSE 7 END,s.id
FROM services s JOIN directions d ON s.direction_id=d.id WHERE d.code='fesmu-certificates';
INSERT INTO service_settings(service_id,initial_status_id,default_priority_id)
SELECT service_id,s.id,p.id FROM certificate_services CROSS JOIN statuses s CROSS JOIN priorities p
WHERE s.code='certificate-new' AND p.code='certificate-standard';
INSERT INTO service_routes(service_id,version,rules)
SELECT service_id,1,(SELECT jsonb_agg(jsonb_build_object('applicant_department_id',key,'queue_id',code,'active',true))
FROM (VALUES ('','cert-common'),('faculty:10','cert-10'),('faculty:20','cert-20'),('faculty:30','cert-30'),
('faculty:40','cert-40'),('faculty:71','cert-71')) routes(key,code)) FROM certificate_services;
INSERT INTO statuses(code,name,terminal) VALUES ('certificate-processing','Подготовка справки',false),('certificate-done','Справка обработана',true);
INSERT INTO service_start_transitions(service_id,from_status_id,to_status_id)
SELECT c.service_id,s.initial_status_id,p.id FROM certificate_services c JOIN service_settings s USING(service_id)
CROSS JOIN statuses p WHERE p.code='certificate-processing';
INSERT INTO service_complete_transitions(service_id,from_status_id,to_status_id)
SELECT service_id,p.id,d.id FROM certificate_services CROSS JOIN statuses p CROSS JOIN statuses d
WHERE p.code='certificate-processing' AND d.code='certificate-done';
-- +goose Down
-- Keep catalog entries referenced by historical tasks.
DROP TABLE task_group_sync, certificate_services;
