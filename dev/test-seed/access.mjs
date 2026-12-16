import assert from "node:assert/strict";

export const dispatchers = "Заявки: диспетчеры ИТ-поддержки";
export const executors = "Заявки: исполнители ИТ-поддержки";

const group = (name, rights, description) => ({ name, permissions: rights.split(" ").filter(Boolean), description });

export const permissionGroups = [
    // Эти группы уже созданы миграциями MDM. Проверяем их состав без изменения прав.
    group("Расписание: отдел расписания", "schedule_drafts.post schedule_publication.post schedule_changes.post schedule_reports.fetch schedule_catalog.post"),
    group("Расписание: отдел тестирования", "schedule_testing.fetch"),
    group("Расписание: отзывы о занятиях", "schedule_feedback.fetch"),
    group("Расписание: заведующий кафедрой", "schedule_assignments.post"),
    group("Преподаватель текущего контроля", "test.current_manage"),
    group("Отдел тестирования", "test.exam_manage test.results_approve"),

    group("Расписание: редакторы учебного расписания", "schedule.post", "Редактирование расписания групп и сбор пожеланий"),
    group("Расписание: согласование переносов", "schedule_transfer_review.post", "Рассмотрение заявок на перенос на своей кафедре или в деканате"),
    group("Деканат: студенты и справки", "deanery.post certificate.post", "Выдача кодов входа и справок студентам факультета или колледжа"),
    group("Тестирование: редакторы банков", "tests.post exam_tests.post", "Управление тестами и экзаменационным банком портала"),
    group("Тестирование: утверждение результатов", "test.results_approve", "Утверждение результатов без управления банками тестов"),
    group("Общежитие: запись на дежурство", "dormitory.register", "Самостоятельная запись студентов на дежурство"),
    group("Общежитие: коменданты", "dormitory.view dormitory.manage dormitory.edit dormitory.generate_docs", "Заселение, назначение, перенос и печать графика дежурств"),
    group("Клиника: редакторы", "clinic.content_manage", "Подготовка и публикация материалов клиники"),
    group("Вакцинация: регистраторы", "vaccination.post", "Ведение дней вакцинации и записей пациентов"),
    group("Библиотека: редакторы", "library.post manuals.post", "Ведение каталога изданий и публикация методичек"),
    group("Опросы: организаторы", "analytics.post", "Создание опросов и просмотр результатов"),
    group("Помещения: администраторы", "infrastructure.post halls.post computer_classes.post", "Ведение помещений, бронирований залов и расписания компьютерных классов"),
    group("Инвентарь: ответственные за учёт", "inventory.post", "Ведение инвентаря университета"),

    group("Закупки: заявители", "purchase_request.post purchase.request_create", "Подача и доработка заявок своего отдела"),
    group("Закупки: руководители отделов", "purchase_head.post purchase.request_head_review purchase.view_department purchase.lot_manage",
        "Согласование заявок и ведение закупок отдела"),
    group("Закупки: кураторы направлений", "purchase_vice_rector.post purchase.request_curator_review purchase.lot_curator_review purchase.view_direction",
        "Просмотр и согласование заявок и закупок курируемых отделов"),
    group("Закупки: исполнители", "purchase.lot_prepare", "Подготовка характеристик и технического задания"),
    group("Закупки: экономисты", "purchase_economist.post purchase.lot_economist", "Экономическая экспертиза закупок"),
    group("Закупки: бюджетная комиссия", "purchase_commission.post purchase.lot_commission", "Принятие решений по закупкам и финансовому плану"),
    group("Закупки: контрактная служба", "purchase.lot_contract_service purchase.lot_procurement", "Выбор способа закупки, проведение процедуры и исполнение контракта"),
    group("Закупки: приёмка", "purchase.lot_acceptance purchase.lot_inventory", "Приёмка поставок и постановка на учёт"),
    group("Закупки: ректорат", "purchase.view_all purchase.view_plan purchase.view_activity", "Просмотр закупок университета, финансового плана и статистики работы"),
    group(dispatchers, "", "Просмотр очереди «Поддержка портала», регистрация и назначение заявок, изменение приоритета и срока"),
    group(executors, "", "Просмотр очереди «Поддержка портала» и выполнение назначенных заявок в направлении «ИТ-поддержка»"),
];

export async function setupAccess(rpc, users) {
    const mdm = "contract.service.UserService/";
    const { groups } = await rpc(mdm + "UserPermissionGroupFetch");
    const byName = new Map(groups.map(g => [g.name, g]));
    for (const { name, permissions } of permissionGroups) {
        const actual = byName.get(name);
        assert.ok(actual?.description, name);
        assert.deepEqual(actual.permissions ?? [], permissions.toSorted(), name);
    }

    const { users: profiles } = await rpc(mdm + "UserFetch");
    const { assignments } = await rpc(mdm + "UserPermissionGroupAssignmentsFetch");
    const byUUID = new Map(profiles.map(u => [u.uuid, u]));
    const expected = users.flatMap(user => {
        const profile = byUUID.get(user.uuid);
        assert.ok(profile, user.login);
        assert.equal(profile.permissionIds?.length ?? 0, user.permissions.length, user.login);
        return user.permissionGroups.map(name => [profile.id, byName.get(name).id]);
    });
    assert.deepEqual(assignments.map(a => [a.userId, a.groupId]).sort(), expected.sort());

    const { directions } = await rpc("tasks.service.DirectionService/ListDirections");
    const support = directions.find(d => d.code === "it");
    assert.ok(support, "Нет направления ИТ-поддержки");
    for (const [name, roles] of [
        [dispatchers, ["assigner", "registrar", "priority_editor", "deadline_editor"]],
        [executors, ["executor"]],
    ]) {
        const { id: groupId, description: reason } = byName.get(name);
        await rpc("task-group-access", { groupId, scope: "it", role: "view", reason }, 204);
        for (const role of roles) await rpc("task-group-access", { groupId, scope: support.id, role, reason }, 204);
    }
}
