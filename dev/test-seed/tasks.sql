DO $$
DECLARE
    dispatcher CONSTANT uuid := '10000000-0000-4000-8000-000000000001';
    executor CONSTANT uuid := '10000000-0000-4000-8000-000000000002';
    admin_id CONSTANT uuid := '00000000-0000-4000-8000-000000000005';
    direction bigint;
    service bigint;
    initial bigint;
    working bigint;
    waiting bigint;
    completed bigint;
    normal bigint;
BEGIN
    INSERT INTO directions (code, name) VALUES ('it', 'ИТ-поддержка') RETURNING id INTO direction;
    INSERT INTO services (direction_id, code, name, description, sla_completion_minutes)
    VALUES (direction, 'portal', 'Помощь с порталом', 'Вопросы по работе личного кабинета', 1440)
    RETURNING id INTO service;

    INSERT INTO statuses (code, name, sort_order) VALUES ('new', 'Новая', 1) RETURNING id INTO initial;
    INSERT INTO statuses (code, name, sort_order) VALUES ('working', 'В работе', 2) RETURNING id INTO working;
    INSERT INTO statuses (code, name, sort_order) VALUES ('waiting', 'На уточнении', 3) RETURNING id INTO waiting;
    INSERT INTO statuses (code, name, sort_order, terminal) VALUES ('done', 'Выполнена', 4, true) RETURNING id INTO completed;
    INSERT INTO priorities (code, name, sort_order) VALUES ('normal', 'Обычный', 1) RETURNING id INTO normal;
    INSERT INTO priorities (code, name, sort_order) VALUES ('high', 'Высокий', 2);
    INSERT INTO service_settings (service_id, initial_status_id, default_priority_id) VALUES (service, initial, normal);
    INSERT INTO service_form_versions (service_id, version, schema)
    VALUES (service, 1, '{"fields":[{"code":"page","name":"Страница портала","type":"FORM_FIELD_TYPE_SHORT_TEXT","required":false}]}');
    INSERT INTO service_start_transitions VALUES (service, initial, working);
    INSERT INTO service_clarification_transitions VALUES (service, working, waiting);
    INSERT INTO service_complete_transitions VALUES (service, working, completed);
    INSERT INTO service_result_dispute_settings VALUES (service, working, 1440);

    INSERT INTO queues (code, name) VALUES ('it', 'Поддержка портала');
    INSERT INTO service_routes (service_id, version, rules) VALUES (service, 1, '[{"queue_id":"it","active":true}]');
    INSERT INTO queue_view_access VALUES ('it', dispatcher), ('it', executor), ('it', admin_id);
    INSERT INTO queue_assign_access VALUES ('it', dispatcher), ('it', admin_id);
    INSERT INTO direction_access (direction_id, role, user_uuid)
    SELECT direction, permission, person
    FROM unnest(ARRAY[dispatcher, admin_id]) AS person
    CROSS JOIN unnest(ARRAY['assigner', 'registrar', 'priority_editor', 'deadline_editor']) AS permission;
    INSERT INTO direction_access VALUES (direction, 'executor', executor), (direction, 'executor', admin_id);
END $$;
