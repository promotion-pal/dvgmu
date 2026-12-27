\if :{?tasks_demo}
\else
  \echo 'Запускайте через make tasks-demo'
  \quit
\endif
-- Только проект fesmu_tasks_demo. При повторном запуске оставляем изменения команды.
BEGIN;
SELECT pg_advisory_xact_lock(19300);
SELECT to_regclass('public.tasks_demo_initialized') IS NULL AS first_run \gset
\if :first_run
-- Миграции создают две системные услуги с отдельными очередями по факультетам.
-- Заменяем только исходный набор, сохраняем шаблоны и историю их публикаций.
DO $$ BEGIN
  IF current_database() <> 'tasks' OR EXISTS (SELECT FROM tasks)
    OR EXISTS (SELECT FROM direction_access) OR EXISTS (SELECT FROM queue_view_access)
    OR (SELECT array_agg(code::text ORDER BY id) FROM services) IS DISTINCT FROM ARRAY['study-certificate','enrollment-certificate']
    OR (SELECT count(*) FROM directions) <> 1
    OR (SELECT count(*) FROM service_document_templates WHERE published AND draft) <> 2
    OR (SELECT count(*) FROM document_versions) <> 6
    OR NOT EXISTS (SELECT FROM document_templates WHERE id=1 AND revision=5)
  THEN RAISE EXCEPTION 'Ожидался исходный каталог после миграций. Демо не загружено.';
  END IF;
END $$;
CREATE TABLE tasks_demo_initialized (created_at timestamptz DEFAULT now());
CREATE TEMP TABLE demo_certificate_templates ON COMMIT DROP AS
SELECT s.code, b.template_id FROM service_document_templates b JOIN services s ON s.id=b.service_id;
DELETE FROM service_document_templates WHERE service_id IN (1,2);
DELETE FROM service_routes WHERE service_id IN (1,2);
DELETE FROM service_start_transitions WHERE service_id IN (1,2);
DELETE FROM service_complete_transitions WHERE service_id IN (1,2);
DELETE FROM service_settings WHERE service_id IN (1,2);
DELETE FROM services WHERE code IN ('study-certificate','enrollment-certificate');
DELETE FROM queues WHERE code IN ('cert-10','cert-20','cert-30','cert-40','cert-71','cert-common');
DELETE FROM directions WHERE code='fesmu-certificates';
DELETE FROM priorities WHERE code='certificate-standard';
DELETE FROM statuses WHERE code IN ('certificate-new','certificate-processing','certificate-done','certificate-ready','certificate-refused','certificate-signature');

INSERT INTO directions (id, code, name, active, sort_order, review_queue_code) VALUES
  (1, 'dir-c693e1e0e3e624220c22a112', 'Административно-хозяйственная часть', true, 1, NULL),
  (2, 'dir-dc146140c4bc543946315c1e', 'Командировки', true, 2, NULL),
  (3, 'dir-e773865102f68e20c8a43fb4', 'Справки студентов', true, 3, NULL);

INSERT INTO queues (code, name, active, direction_id) VALUES
  ('queue-7d49296480b5431e42b1405e', 'АХЧ — ремонт и обслуживание', true, 1),
  ('queue-314d9d35cfb5da5c2b8e6911', 'Командировки — кафедра', true, 2),
  ('queue-f9602c6d9081166dbb2d52e5', 'Командировки — деканат', true, 2),
  ('queue-d293bff2e676ca0abc3a8989', 'Командировки — бухгалтерия', true, 2),
  ('queue-17ea1666096d18f9e5e580a2', 'Справки — деканат', true, 3);

INSERT INTO statuses (id, code, name, color, active, terminal, sort_order) VALUES
  (1, 'status-fe9ee197d0dd3851dc70a78b', 'Новая', '#3B82F6', true, false, 0),
  (2, 'status-d740da653080043f38046bdf', 'В работе', '#8B5CF6', true, false, 0),
  (3, 'status-36e0727684bb8f5e26461bba', 'На согласовании', '#F59E0B', true, false, 0),
  (4, 'status-97a8a9a0bf41df89169bc8db', 'Требуется уточнение', '#EAB308', true, false, 0),
  (5, 'status-3cced4bcd7e3a18e2c8c6b1a', 'На доработке', '#F97316', true, false, 0),
  (6, 'status-97494e17c7b0de4964317117', 'Ожидает подтверждения', '#06B6D4', true, false, 0),
  (7, 'status-1997f61ed6622414144eb9bd', 'Готова к выдаче', '#14B8A6', true, false, 0),
  (8, 'status-92510c38161e0f664b71aff1', 'Выполнена', '#22C55E', true, true, 0),
  (9, 'status-ac97326b8d5e318772540ffa', 'Отклонена', '#EF4444', true, true, 0),
  (10, 'status-22df893c8c0bc262a15aab17', 'Отменена', '#94A3B8', true, true, 0),
  (11, 'certificate-ready', 'Справка готова к выдаче', '', true, false, 0),
  (12, 'certificate-done', 'Справка выдана', '', true, true, 0),
  (13, 'certificate-refused', 'В выдаче справки отказано', '', true, true, 0),
  (14, 'certificate-signature', 'Ожидает подписи', '', true, false, 0);

INSERT INTO priorities (id, code, name, active, sort_order) VALUES
  (1, 'priority-ef5d39c3a93396b0834ab4b7', 'Низкий', true, 1),
  (2, 'priority-e5d4824c15aa5a7bb2b31ccb', 'Обычный', true, 2),
  (3, 'priority-ab2347764a887d17d9a179e2', 'Высокий', true, 3),
  (4, 'priority-588908b05fc20b97c370909e', 'Критический', true, 4);

INSERT INTO services (id, code, name, active, room_mode, sort_order, description, confidential, direction_id, warning_hours, applicant_role, notify_overdue, required_route, auto_priority_rules, description_required, sla_completion_minutes) VALUES
  (1, 'service-341d8a12', 'Ремонт оборудования', true, 'none', 0, 'Если в аудитории или кабинете сломалось оборудование, укажите помещение и опишите неисправность.', false, 1, 12, 'all', true, false, '{}', true, 4320),
  (2, 'service-964fccfe', 'Согласование командировки', true, 'none', 0, 'Подайте заявку на командировку. Её последовательно рассмотрят заведующий кафедрой, деканат и бухгалтерия.', false, 2, -1, 'staff', false, false, '{}', true, 7200),
  (3, 'study-certificate', 'Справка об обучении', true, 'none', 0, 'Справка, подтверждающая обучение в университете, для предъявления по месту требования.', false, 3, -1, 'student', false, false, '{}', false, 4320),
  (4, 'enrollment-certificate', 'Справка о зачислении', true, 'none', 0, 'Справка с номером и датой приказа о зачислении в университет.', false, 3, -1, 'student', false, false, '{}', false, 4320);

UPDATE services SET certificate_journal=true, paper=true, electronic=true WHERE id IN (3,4);

INSERT INTO service_settings (service_id, initial_status_id, default_priority_id) VALUES
  (1, 1, 2),
  (2, 3, 2),
  (3, 1, 2),
  (4, 1, 2);

INSERT INTO service_form_versions (schema, version, service_id) VALUES
  ('{
  "basic": {
    "titleMode": "TASK_TITLE_MODE_SERVICE",
    "descriptionHint": "Например, проектор не включается",
    "descriptionLabel": "Что сломалось?"
  },
  "fields": [
    {
      "code": "field-8dac9c53eae63ce8f0eeb97a",
      "name": "Где находится оборудование?",
      "type": "FORM_FIELD_TYPE_ROOM",
      "required": true
    },
    {
      "code": "field-35fd9bc0382133d095bfb236",
      "name": "Инвентарный номер",
      "type": "FORM_FIELD_TYPE_SHORT_TEXT",
      "required": false,
      "sortOrder": 1
    },
    {
      "code": "field-cffe3df96d42eb5f57607934",
      "name": "Фотография неисправности",
      "type": "FORM_FIELD_TYPE_ATTACHMENT",
      "required": false,
      "sortOrder": 2,
      "attachment": {
        "maxFiles": 3,
        "allowedMimeTypes": [
          "image/*"
        ],
        "maxFileSizeBytes": "5242880"
      }
    }
  ]
}', 1, 1),
  ('{
  "basic": {
    "titleMode": "TASK_TITLE_MODE_SERVICE",
    "descriptionHint": "Например, участие в научной конференции",
    "descriptionLabel": "Цель командировки"
  },
  "fields": [
    {
      "code": "field-4380471b10de6c181ed5d593",
      "name": "Город назначения",
      "type": "FORM_FIELD_TYPE_SHORT_TEXT",
      "required": true
    },
    {
      "code": "field-2b808a70940acb3f6e11ed4e",
      "name": "Принимающая организация",
      "type": "FORM_FIELD_TYPE_SHORT_TEXT",
      "required": true,
      "sortOrder": 1
    },
    {
      "code": "field-27b2fbfa41648dd3365bed92",
      "name": "Дата выезда",
      "type": "FORM_FIELD_TYPE_DATE",
      "required": true,
      "sortOrder": 2
    },
    {
      "code": "field-c95dc496ac05e65b1bd37483",
      "name": "Дата возвращения",
      "type": "FORM_FIELD_TYPE_DATE",
      "required": false,
      "sortOrder": 3
    },
    {
      "code": "field-a5807baf5859f932cbbcf6e4",
      "name": "Предполагаемые расходы, руб.",
      "type": "FORM_FIELD_TYPE_NUMBER",
      "required": false,
      "sortOrder": 4
    },
    {
      "code": "field-6602f7a2240d4289bf49c090",
      "name": "Приглашение или программа мероприятия",
      "type": "FORM_FIELD_TYPE_ATTACHMENT",
      "required": false,
      "sortOrder": 5,
      "attachment": {
        "maxFiles": 3,
        "allowedMimeTypes": [
          "image/*",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "application/pdf"
        ],
        "maxFileSizeBytes": "5242880"
      }
    }
  ]
}', 1, 2),
  ('{
  "basic": {
    "titleMode": "TASK_TITLE_MODE_SERVICE",
    "descriptionHidden": true
  }
}', 1, 3);
INSERT INTO service_form_versions (schema, version, service_id)
SELECT schema, version, 4 FROM service_form_versions WHERE service_id=3;

INSERT INTO service_routes (rules, version, service_id) VALUES
  ('[
  {
    "active": true,
    "queue_id": "queue-7d49296480b5431e42b1405e"
  }
]', 1, 1),
  ('[
  {
    "active": true,
    "queue_id": "queue-17ea1666096d18f9e5e580a2"
  }
]', 1, 3);
INSERT INTO service_routes (rules, version, service_id)
SELECT rules, version, 4 FROM service_routes WHERE service_id=3;

INSERT INTO service_start_transitions (service_id, to_status_id, from_status_id) VALUES
  (1, 2, 1),
  (3, 2, 1),
  (4, 2, 1);

INSERT INTO service_complete_transitions (service_id, to_status_id, from_status_id) VALUES
  (1, 8, 2),
  (3, 8, 2),
  (4, 8, 2);

INSERT INTO service_workflows (stages, version, service_id) VALUES
  ('[
  {
    "code": "stage-1",
    "name": "Согласование на кафедре",
    "actions": [
      {
        "code": "transfer",
        "name": "Согласовать",
        "next_stage_code": "stage-2",
        "requires_comment": false
      },
      {
        "code": "action-eea953c28d19796460faa42f",
        "name": "Отклонить",
        "close_status_id": 9,
        "issue_result_pdf": false,
        "requires_comment": true
      },
      {
        "code": "action-294a60579b0efcf86f26e475",
        "name": "Запросить уточнение",
        "requires_comment": true,
        "clarification_status_id": 4
      }
    ],
    "status_id": 3,
    "queue_code": "queue-314d9d35cfb5da5c2b8e6911",
    "executor_uuids": [
      "00000000-0000-4000-8000-000000000003"
    ]
  },
  {
    "code": "stage-2",
    "name": "Согласование в деканате",
    "actions": [
      {
        "code": "finish",
        "name": "Согласовать",
        "next_stage_code": "stage-aa56681b94419444d1561248",
        "requires_comment": false
      },
      {
        "code": "action-8da552d6432ad4a47e9ffa92",
        "name": "Отклонить",
        "close_status_id": 9,
        "issue_result_pdf": false,
        "requires_comment": true
      },
      {
        "code": "action-9d4100cc68715df4cb5d470e",
        "name": "Запросить уточнение",
        "requires_comment": true,
        "clarification_status_id": 4
      }
    ],
    "status_id": 3,
    "queue_code": "queue-f9602c6d9081166dbb2d52e5",
    "executor_uuids": [
      "00000000-0000-4000-8000-000000000004"
    ]
  },
  {
    "code": "stage-aa56681b94419444d1561248",
    "name": "Оформление в бухгалтерии",
    "actions": [
      {
        "code": "action-8f0ef21dee656225592d103d",
        "name": "Завершить оформление",
        "result_text": "Командировка согласована и оформлена",
        "close_status_id": 8,
        "issue_result_pdf": false,
        "requires_comment": false
      },
      {
        "code": "action-bd2d25d42c623f7773c7dc57",
        "name": "Запросить уточнение",
        "requires_comment": true,
        "clarification_status_id": 4
      }
    ],
    "status_id": 2,
    "queue_code": "queue-d293bff2e676ca0abc3a8989",
    "executor_uuids": [
      "00000000-0000-4000-8000-000000000005"
    ]
  }
]', 1, 2);

INSERT INTO direction_access (role, reason, user_uuid, granted_by, direction_id) VALUES
  ('executor', 'Демонстрационный стенд', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 1),
  ('assigner', 'Демонстрационный стенд', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 1),
  ('executor', 'Демонстрационный стенд', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', 2),
  ('executor', 'Демонстрационный стенд', '00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000001', 2),
  ('executor', 'Демонстрационный стенд', '00000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000001', 2),
  ('assigner', 'Демонстрационный стенд', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 2),
  ('assigner', 'Демонстрационный стенд', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 3),
  ('executor', 'Демонстрационный стенд', '00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000001', 3),
  ('registry_reader', 'Демонстрационный стенд', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 1),
  ('registry_reader', 'Демонстрационный стенд', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 2),
  ('registry_reader', 'Демонстрационный стенд', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 3);

INSERT INTO queue_view_access (reason, user_uuid, granted_by, queue_code) VALUES
  ('Демонстрационный стенд', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 'queue-7d49296480b5431e42b1405e'),
  ('Демонстрационный стенд', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'queue-7d49296480b5431e42b1405e'),
  ('Демонстрационный стенд', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', 'queue-314d9d35cfb5da5c2b8e6911'),
  ('Демонстрационный стенд', '00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000001', 'queue-f9602c6d9081166dbb2d52e5'),
  ('Демонстрационный стенд', '00000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000001', 'queue-d293bff2e676ca0abc3a8989'),
  ('Демонстрационный стенд', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'queue-d293bff2e676ca0abc3a8989'),
  ('Демонстрационный стенд', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'queue-f9602c6d9081166dbb2d52e5'),
  ('Демонстрационный стенд', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'queue-314d9d35cfb5da5c2b8e6911'),
  ('Демонстрационный стенд', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'queue-17ea1666096d18f9e5e580a2'),
  ('Демонстрационный стенд', '00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000001', 'queue-17ea1666096d18f9e5e580a2');

INSERT INTO service_document_templates(service_id,template_id,draft,published)
SELECT s.id, t.template_id, true, true
FROM services s JOIN demo_certificate_templates t ON t.code=s.code;
SELECT setval('directions_id_seq',max(id)) FROM directions;
SELECT setval('priorities_id_seq',max(id)) FROM priorities;
SELECT setval('statuses_id_seq',max(id)) FROM statuses;
SELECT setval('services_id_seq',max(id)) FROM services;
INSERT INTO tasks_demo_initialized DEFAULT VALUES;
\endif
COMMIT;
