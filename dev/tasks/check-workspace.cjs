// Run against a local Vite preview with VITE_ENABLE_LOCAL_TASKS=true.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const origin = "http://127.0.0.1:" + (Number(process.env.PORT) || 4173);
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    for (const width of [1280, 360, 320]) {
      const page = await browser.newPage({ viewport: { width, height: 840 }, colorScheme: width === 360 ? "dark" : "light" });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      let role, access, assigned = false, reviewWrites = 0, reviewQueueCode;
      await page.route(/\/(contract\.|tasks\.service\.)/, async route => {
        const method = route.request().url().split("/").pop();
        if (method === "AssignTask") {
          const body = route.request().postDataJSON();
          assert.equal(body.expectedVersion, "1");
          assert(!body.replaceExisting);
          assigned = true;
        }
        if (method === "UpdateDirection") {
          reviewQueueCode = route.request().postDataJSON().reviewQueueCode;
          reviewWrites++;
          return route.fulfill({ json: route.request().postDataJSON() });
        }
        if (method === "ListTaskWorkspace" && route.request().postDataJSON().participation === "sent") {
          return route.fulfill({ json: { total: 1, rows: [{ myAction: "transferred", actedAt: "2026-12-27T00:00:00Z" }] } });
        }
        const data = {
          GetServiceConfiguration: {service:{id:"1",directionId:"1",name:"Тестовая услуга",active:true}},
          ListStatuses: {statuses:[
            {id:"1",name:"Новая",active:true},
            {id:"2",name:"Завершена",active:true,terminal:true},
          ]},
          ListPriorities: {priorities:[{id:"1",name:"Обычная",active:true}]},
          ListQueues: { queues: [
            {directionId:"1",code:"common",name:"Общая",active:true},
            {directionId:"1",code:"special",name:"Отдельная",active:true},
            {directionId:"2",code:"finance",name:"Оплата",active:true},
          ]},
          ListAvailableRooms: { rooms: [
            { id: "a1", name: "Аудитория 101", location: "Главный корпус · этаж 1" },
            { id: "a2", name: "Аудитория 101", location: "Второй корпус · этаж 1" },
          ] },
          SaveServiceConfiguration: {serviceId: "2"},
          ListDirections: { directions:[{id:"1",code:"study",name:"Учёба",active:true,reviewQueueCode},{id:"2",code:"accounting",name:"Бухгалтерия",active:true}] },
          ListRequestServices: {services:[{id:"1",directionId:"1",name:"Выписка",description:"Итоги сессии",completionMinutes:120,pdfAvailable:true,active:true}]},
          UserMe: { user: { uuid: "11111111-1111-4111-8111-111111111111", mdmId: "1", roles: [role] }, firstName: "Анна", lastName: "Тестова" },
          GetMyTaskAccess: { ...access, activeCount: 1, completedCount: 0 },
          ListAssignedTasks: { groupCounts: { open: 3, working: 2, returned: 1 } },
          ListEligibleAssignees: { assignees: [{ userUuid: "11111111-1111-4111-8111-111111111113", fullName: "Иван Тестов", openTasks: 4 }] },
          ListTaskWorkspace: assigned ? {} : { total: 1, rows: [{
            task: { uuid: "11111111-1111-4111-8111-111111111112", number: "REQ-2", title: "Заявка на распределение" },
            assignedToMe: true, myAction: "completed", queueCode: "pilot", queueName: "Канцелярия", version: "1",
          }] },
          GetAssignedTask: {
            task: { uuid: "11111111-1111-4111-8111-111111111112", number: "REQ-2", title: "Заявка на распределение", description: "Проверьте проектор", roomId: "1", roomName: "Аудитория 101", version: "2" },
            canComplete: true, statusName: "В работе",
          },
          GetTaskWorkflowActions: { version: "2" },
          PrepareTaskDocument: {
            title: "Документ", templateVersion: "1",
            fields: [{ name: "department", type: "text", label: "Подразделение", mdmKey: "department" },
              {name: "registration", type: "text", label: "Регистрационный номер", executorInput: true, required: true }],
            document: { resolved: { department: "Кафедра" } },
          },
          GetMyTask: {
            task: { uuid: "11111111-1111-4111-8111-111111111112", title: "Тестовая заявка", number: "REQ-1", result: "Готово" },
            hasResultPdf: true, resultPdfBytes: 1200, statusName: "Завершена",
          },
          GetMyTaskPDF: { content: Buffer.from("%PDF-test").toString("base64") },
          ListMyTasks: { tasks: method === "ListMyTasks" && route.request().postDataJSON().completed ? [] : [{
            uuid: "11111111-1111-4111-8111-111111111112", title: "Тестовая заявка", number: "REQ-1",
            action: "APPLICANT_ACTION_REPLY", statusName: "Нужно уточнение",
          }] },
        };
        await route.fulfill({ json: data[method] || {} });
      });
      for (const [user, rights, target, tabs] of [
        [3, {}, "my", []],
        [2, { canExecute: true, assignedCount: 3 }, "assigned", ["В работе", "На проверке", "Архив"]],
        [2, { canDispatch: true, canViewQueues: true, canExecute: true }, "dispatch", ["Распределение", "Очереди", "В работе", "На проверке", "Архив"]],
        [2, { reviewCount: 2 }, "review", ["На проверке"]],
        [1, { canViewRegistry: true, canExportRegistry: true, canViewQueues: true, canViewAnalytics: true, canExecute: true, reviewCount: 1 }, "assigned", ["Очереди", "В работе", "На проверке", "Архив", "Все заявки", "Аналитика", "Настройки"]],
      ]) {
        assigned = false;
        role = user;
        access = rights;
        await page.goto(origin + "/lk/tasks/work");
        await page.waitForURL("**/lk/tasks/" + target);
        const nav = page.getByRole("navigation", { name: "Работа с заявками" });
        if (!tabs.length) await page.getByRole("heading", { name: "Мои заявки" }).first().waitFor();
        else await nav.waitFor();
        assert.deepEqual((await nav.locator("a").allTextContents()).map(s => s.replace(/\d+$/, "").trim()), tabs);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        const sections = page.getByRole("navigation", { name: "Разделы заявок" });
        assert.equal(await sections.count(), tabs.length ? 1 : 0);
        if (target === "assigned" && role === 2) {
          await sections.getByText("Мои заявки").click();
          await page.waitForURL("**/tasks/my");
          await sections.getByText("Работа с заявками").click();
          await page.waitForURL("**/tasks/assigned");
          const groups = page.getByRole("navigation", { name: "Назначенные заявки" });
          await groups.getByText("Возвращены").click();
          await page.waitForURL("**/assigned?group=returned");
          await groups.getByText("Ожидают проверки").waitFor();
          await nav.getByText("На проверке").click();
          await page.getByText("Этапы маршрута", {exact:true}).waitFor();
          await page.getByText("Рассмотренные").click();
          await page.getByText(/Ваши последние решения/).waitFor();
          await nav.getByText("Архив").click();
          await page.getByText("Переданные", { exact: true }).click();
          const hidden = page.getByRole("listitem").filter({ hasText: "Доступ к заявке закрыт" });
          await hidden.getByText("Передал в другую очередь").waitFor();
          assert.equal(await hidden.getByRole("link").count(), 0);
          await page.getByText("Выполненные", { exact: true }).click();
          await page.getByText("Заявка на распределение", { exact: true }).click();
          await page.getByText("Проверьте проектор", { exact: true }).waitFor();
          await page.getByText("Аудитория 101", { exact: true }).waitFor();
          await page.getByRole("button", { name: "Завершить", exact: true }).click();
          const result = page.getByRole("region", { name: "Обработка заявки" });
          await result.getByRole("textbox").fill("Готово");
          await result.getByText("Отмена").click();
          await result.waitFor({ state: "detached" });
          await page.getByRole("button", { name: "Подготовить документ" }).click();
          const doc = page.getByRole("dialog");
          await doc.getByText("Кафедра", { exact: true }).waitFor();
          await doc.getByLabel("Регистрационный номер").fill("A-01");
          await doc.getByText("Сохранить черновик").click();
          await doc.getByText(/Черновик сохранён/).waitFor();
          assert.equal(await doc.getByRole("textbox").count(), 1);
          assert(await doc.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
          await page.keyboard.press("Escape");
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
        if (target === "dispatch") {
          await page.goto(origin + "/lk/tasks/dispatch?q=REQ-2");
          const search = page.getByRole("searchbox", { name: "Поиск заявок" });
          await search.fill("Черновик");
          const reset = page.getByRole("button", { name: "Сбросить всё" });
          assert.equal(await reset.evaluate(button => {
            button.click();
            const value = button.form.elements.namedItem("q").value;
            history.back();
            return value;
          }), "");
          await page.waitForURL(origin + "/lk/tasks/dispatch?q=REQ-2");
          await page.waitForFunction(() => document.querySelector('input[name="q"]')?.value === "REQ-2");
          await reset.click();
          await page.waitForURL(origin + "/lk/tasks/dispatch");
          await page.getByText("Заявка на распределение", { exact: true }).waitFor();
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await page.getByRole("button", { name: "Назначить", exact: true }).click();
          const panel = page.getByRole("dialog");
          await panel.getByRole("searchbox").fill("Тестов");
          await panel.getByText("Иван Тестов").click();
          await panel.getByText("В работе · 4").waitFor();
          await panel.getByText("Назначить и перейти к следующей").click();
          await page.getByText("Все доступные заявки распределены.").waitFor();
        }
        if (role === 3) {
          await page.getByText("Ответить на уточнение").waitFor();
          await page.getByText("Завершённые", { exact: false }).first().click();
          await page.getByText("Завершённых заявок пока нет.").waitFor();
          await page.getByRole("searchbox", { name: "Название или номер заявки" }).fill("REQ");
          await page.getByRole("button", { name: "Найти", exact: true }).click();
          await page.waitForURL("**/my?tab=completed&q=REQ");
          await page.goto(origin + "/lk/tasks/my/11111111-1111-4111-8111-111111111112");
          const button = page.getByRole("button", { name: "Скачать PDF" });
          await button.waitFor();
          assert((await button.boundingBox()).height >= 48);
          const [file] = await Promise.all([page.waitForEvent("download"), button.click()]);
          assert.equal(file.suggestedFilename(), "Результат заявки № REQ-1.pdf");
          assert.equal(await file.failure(), null);
          await page.goto(origin + "/lk/tasks");
          await page.getByRole("searchbox", {name:/названию и описанию/}).fill("сессии");
          await page.getByText(/Срок исполнения · 2 ч/).waitFor();
          await page.getByText("☆ В избранное").click();
          await page.reload();
          await page.getByRole("heading",{name:"Избранное",level:3}).waitFor();
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
        if (role === 1) {
          await nav.getByText("Все заявки").click();
          await page.getByText("REQ-2", { exact: true }).waitFor();
          await page.getByText("Колонки", { exact: true }).click();
          const priority = page.getByRole("checkbox", { name: "Приоритет", exact: true });
          if (!(await priority.isChecked())) await priority.check();
          await page.reload();
          await page.getByRole("columnheader", { name: "Приоритет" }).waitFor();
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          const [excel] = await Promise.all([page.waitForEvent("download"), page.getByText("Скачать Excel").click()]);
          assert.equal(excel.suggestedFilename(), "Заявки.xlsx");
          assert.equal(await excel.failure(), null);
          const XLSX = require("../../apps/fesmu/web/node_modules/xlsx");
          const workbook = XLSX.readFile(await excel.path());
          const matrix = XLSX.utils.sheet_to_json(workbook.Sheets["Заявки"], { header: 1 });
          assert(matrix[0].includes("Приоритет"));
          assert.equal(matrix[1][0], "REQ-2");
          await nav.getByText("В работе").click();
          await page.waitForURL("**/lk/tasks/assigned");
          await page.goto(origin+"/lk/tasks/admin?tab=queues");
          const modal = page.getByRole("dialog");
          for (const [tab, title] of [["Очереди","Создать очередь"],["Статусы","Создать статус"],["Приоритеты","Создать приоритет"],["Направления","Создать направление"]]) {
            await page.getByRole("tab",{name:tab,exact:true}).click();
            await page.getByRole("button",{name:title,exact:true}).click();
            await modal.getByRole("heading",{name:title}).waitFor();
            assert(await modal.locator("input[name=code]").inputValue());
            assert(await modal.evaluate(e=>e.scrollWidth<=e.clientWidth));
            await page.keyboard.press("Escape");
            await modal.waitFor({state:"hidden"});
          }
          const dictionarySearch = page.getByPlaceholder("По названию",{exact:true});
          await dictionarySearch.fill("несуществующее");
          await page.getByText("Ничего не найдено.",{exact:true}).waitFor();
          await dictionarySearch.fill("учё");
          for(const [code,label] of [["special","Отдельная"],["common","Общая"],["","Не назначена"]]){
            await page.getByRole("button",{name:"Изменить направление"}).click();
            assert.equal(await modal.locator('option[value="finance"]').count(),0);
            await modal.getByRole("combobox").selectOption(code);
            await modal.getByRole("button",{name:"Сохранить",exact:true}).click();
            await page.getByRole("row").filter({hasText:label}).waitFor();
          }
          assert.equal(reviewWrites,3);
          const userUuid = "11111111-1111-4111-8111-111111111113";
          await page.route("**/UserFetch", r => r.fulfill({ json: {
            users: [{ uuid:userUuid, firstName:"Иван", lastName:"Тестов", status:1 }]
          }}));
          await page.route("**/UserPermissionGroupFetch", r => r.fulfill({ json: {
            groups: [{id:"7",name:"Тестовая группа"}]
          }}));
          let grants = [];
          await page.route("**/task-group-access*", r => {
            if (r.request().method() === "POST") {
              grants = r.request().postDataJSON().changes;
              return r.fulfill({status:204});
            }
            return r.fulfill({json:{
              groups:[{groupId:"7",role:"registrar",scope:"1",synced:true}, ...grants], exceptions:[],
              effective:[{userUuid,groupId:"7",role:"registrar",scope:"1"}]
            }});
          });
          await page.getByRole("link",{name:"Управление доступом"}).click();
          assert.equal(await page.getByRole("button",{name:"Добавить сотрудника"}).count(),0);
          await page.getByRole("button",{name:"Добавить группу"}).click();
          await modal.getByPlaceholder("Название группы").fill("Тестовая");
          await modal.getByRole("button",{name:/Тестовая группа/}).click();
          assert(await modal.getByLabel("Регистратор",{exact:true}).isChecked());
          await modal.getByLabel("Исполнитель",{exact:true}).check();
          assert.equal(await modal.getByLabel("Оплата",{exact:true}).count(),0);
          await modal.getByLabel("Общая",{exact:true}).check();
          const saveAccess = modal.getByRole("button",{name:"Сохранить",exact:true});
          assert(await saveAccess.isEnabled());
          await modal.getByPlaceholder("Почему нужен доступ").fill("Тест");
          assert(await modal.evaluate(e=>e.scrollWidth<=e.clientWidth));
          await saveAccess.click();
          await modal.waitFor({state:"hidden"});
          assert.deepEqual(grants.map(g=>[g.role,g.scope,g.groupId,g.userUuid]), [
            ["executor","1","7",undefined],["view","common","7",undefined]
          ]);
          const pencil = page.getByRole("button",{name:/Изменить доступ — Тестовая группа/});
          const inline = page.getByRole("region",{name:/Права — Тестовая группа/});
          await page.getByText("Исполнитель",{exact:true}).first().waitFor();
          await pencil.click();
          assert.equal(await modal.count(),0);
          assert(await inline.getByLabel("Исполнитель",{exact:true}).isChecked());
          await inline.getByLabel("Диспетчер",{exact:true}).check();
          await inline.getByText("Отмена",{exact:true}).click();
          await pencil.click();
          assert(!(await inline.getByLabel("Диспетчер",{exact:true}).isChecked()));
          await inline.getByLabel("Диспетчер",{exact:true}).check();
          await inline.getByPlaceholder("Почему нужен доступ").fill("Назначение");
          assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
          await inline.getByText("Сохранить изменения",{exact:true}).click();
          await inline.waitFor({state:"hidden"});
          assert.deepEqual(grants.map(g=>g.role),["assigner"]);
          await page.getByRole("button",{name:/Изменить доступ — Тестовая группа/}).click();
          assert.equal(await modal.count(),0);
          const groupPanel = page.getByRole("region",{name:"Права — Тестовая группа"});
          assert(await groupPanel.getByLabel("Регистратор",{exact:true}).isChecked());
          await groupPanel.getByText("Отмена",{exact:true}).click();
          await page.getByRole("link",{name:"К направлениям"}).click();
          await page.goto(origin+"/lk/tasks/admin/services/1");
          const settings = page.getByRole("navigation", {name: "Настройки услуги"});
          await page.getByText("Задайте начальный статус и приоритет", {exact:true}).waitFor();
          await settings.getByText("Форма заявки", {exact:true}).click();
          const basics = page.getByLabel("Основные поля", { exact: true });
          const titleMode = basics.getByRole("combobox", { name: "Тема заявки" });
          const description = basics.getByRole("combobox", { name: "Описание заявки" });
          const preview = page.locator("#task-service-check");
          await basics.getByLabel("Название поля темы").fill("Тема обращения");
          await basics.getByLabel("Подсказка для описания").fill("Расскажите подробнее");
          await description.selectOption("required");
          const showPreview = page.getByRole("button", {name: "Показать предпросмотр"});
          const hidePreview = page.getByRole("button", {name: "Скрыть предпросмотр"});
          if (width < 1024) await showPreview.click();
          const sampleTitle = preview.getByLabel("Тема обращения *");
          await sampleTitle.fill("Установить принтер");
          await hidePreview.click();
          await showPreview.click();
          assert.equal(await sampleTitle.inputValue(), "Установить принтер");
          assert(await preview.getByPlaceholder("Расскажите подробнее").evaluate(el => el.required));
          await titleMode.selectOption({ label: "Название услуги" });
          await description.selectOption("hidden");
          assert.equal(await preview.locator("[name=title],[name=description]").count(), 0);
          await titleMode.selectOption({ label: "По шаблону из полей формы" });
          assert(await basics.getByText("Вставить поле").isDisabled());
          await page.getByRole("button", { name: "Добавить поле", exact: true }).click();
          await page.getByRole("group", { name: "Поле 1", exact: true }).getByLabel("Название поля", { exact: true }).fill("Аудитория");
          const roomField = page.getByRole("group", { name: "Поле 1", exact: true });
          await roomField.getByLabel("Тип поля").selectOption({ label: "Помещение из справочника" });
          await roomField.getByLabel("Обязательное поле").check();
          await preview.getByRole("button", { name: "Аудитория *" }).click();
          const picker = page.getByRole("dialog", { name: "Выберите помещение" });
          const search = picker.getByRole("searchbox", { name: "Поиск помещения" });
          assert(await search.evaluate(el => getComputedStyle(el).backgroundImage !== "none" &&
            !el.parentElement.querySelector("svg")), "one search icon from the portal stylesheet");
          await search.fill("второй 101");
          assert.equal(await picker.locator("[data-option]").count(), 1);
          await search.press("Enter");
          await preview.getByText("Второй корпус · этаж 1", {exact:true}).waitFor();
          assert(await preview.getByRole("button", {name: "Скрыть предпросмотр"}).isVisible());
          const panelBox = await preview.boundingBox();
          const hideBox = await hidePreview.boundingBox();
          assert(panelBox.x + panelBox.width - hideBox.x - hideBox.width < 24 && hideBox.y - panelBox.y < 24);
          const formWidth = (await basics.boundingBox()).width;
          await hidePreview.click();
          assert(await preview.isHidden());
          assert(await basics.getByRole("button", {name: "Показать предпросмотр"}).isVisible());
          const showBox = await showPreview.boundingBox();
          assert(Math.abs(showBox.x + showBox.width - hideBox.x - hideBox.width) < 2);
          if (width === 1280) assert((await basics.boundingBox()).width > formWidth);
          await showPreview.click();
          await preview.getByText("Второй корпус · этаж 1", {exact:true}).waitFor();
          await basics.getByText("Добавить текст").click();
          await basics.getByLabel("Текст темы 1").fill("Ремонт в");
          await basics.getByText("Вставить поле").click();
          await basics.getByText("Ремонт в {Аудитория}", { exact: true }).waitFor();
          await preview.getByText(/Тема у исполнителя\s*Ремонт в Аудитория 101/).waitFor();
          await page.getByRole("link", { name: "Отмена" }).click();
          await settings.getByText("Кто обрабатывает заявки").click();
          await page.getByRole("link", { name: "Настроить исполнителей и права" }).click();
          await page.getByRole("heading", { name: "Исполнители и права направления" }).waitFor();
          await page.getByRole("link", { name: "К услуге" }).click();
          await settings.getByText("Срок и уведомления").click();
          await page.locator("#task-service-alerts").waitFor();
          await page.getByRole("switch", {name: "Использовать общие настройки портала"}).click();
          await page.getByLabel(/Предупредить за сколько часов/).fill("12");
          await page.getByRole("switch", {name: "Уведомить о просрочке"}).click();
          await page.getByRole("link", { name: "Отмена" }).click();
          await page.getByRole("link", {name:"Создать похожую"}).click();
          await page.getByLabel("Название услуги").fill("Копия услуги");
          const next = page.getByRole("button", {name:"Далее"});
          await next.click();
          await page.getByLabel("Название поля темы").fill("Кратко о проблеме");
          if (width < 1024) await showPreview.click();
          await preview.getByLabel("Кратко о проблеме *").waitFor();
          await hidePreview.click();
          assert(await preview.isHidden());
          await next.click();
          await page.getByRole("button", {name:"Назад"}).click();
          assert.equal(await page.getByLabel("Название поля темы").inputValue(), "Кратко о проблеме");
          await next.click();
          await page.getByRole("radio", {name:/Один этап/}).waitFor();
          assert.equal(await page.getByLabel("Кто получит заявку").count(),0);
          await next.click();
          const advanced = page.getByText("Дополнительные настройки", {exact:true});
          const fallback = page.getByText(/Если (основная )?очередь недоступна/);
          const departments = page.getByRole("button", {name:"Выберите подразделение"});
          assert(await fallback.isHidden() && await departments.isHidden());
          await page.getByLabel("Кто получит заявку").selectOption("common");
          assert(await fallback.isHidden() && await departments.isHidden());
          await advanced.click();
          await fallback.waitFor();
          await departments.click();
          await page.getByLabel("Поиск подразделения").fill("ИТ-отдел");
          await page.getByRole("button", {name:"ИТ-отдел", exact:true}).click();
          await page.getByLabel("Направлять в очередь").selectOption("special");
          const useDefault = page.getByRole("switch", {name:/Использовать общую очередь/});
          await useDefault.click();
          await page.getByText(/Общая очередь выключена/).waitFor();
          await useDefault.click();
          assert.equal(await page.getByRole("radio",{name:/Не принимать заявку/}).count(),0);
          const exception = page.getByRole("switch", {name:"Применять это исключение"});
          await exception.click();
          await advanced.click();
          assert(await fallback.isHidden());
          await advanced.click();
          assert(await fallback.isVisible());
          assert(!(await exception.isChecked()));
          await exception.click();
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          for (let i=0; i<2; i++) await next.click();
          await page.getByRole("button", {name:"Создать отключённой"}).waitFor();
          await page.getByRole("button", {name:"Как видит заявитель"}).click();
          await page.getByRole("dialog").getByLabel("Кратко о проблеме *").waitFor();
          await page.keyboard.press("Escape");
          const request = page.waitForRequest(r => r.url().endsWith("/SaveServiceConfiguration") && r.method() === "POST");
          await page.getByRole("button", {name:"Создать отключённой"}).click();
          const copy = (await request).postDataJSON();
          assert.equal(BigInt(copy.service.id || 0), 0n);
          assert(!copy.expectedVersion);
          assert.equal(copy.service.active, false);
          assert.equal(copy.service.name, "Копия услуги");
          assert.equal(copy.form.basic.titleLabel, "Кратко о проблеме");
          assert.equal(copy.processing.warningHours, -1);
          assert(!copy.service.requiredRoute);
          assert.equal(copy.routes.length, 2);
          assert.equal(copy.routes[0].queueId, "common");
          assert(!copy.routes[0].applicantDepartmentId);
          assert.equal(copy.routes[1].applicantDepartmentId, "USER_EMPLOYEE_DEPARTMENT_IT");
          assert.equal(copy.routes[1].queueId, "special");
          await page.waitForURL("**/lk/tasks/admin/services/2");
          await settings.waitFor();
          const template = {id:"5", revision:"7", draft:{title:"Справка об обучении"}};
          await page.route("**/ListDocumentTemplates", route => route.fulfill({ json:{templates:[template]} }));
          await page.route("**/GetDocumentTemplate", route => route.fulfill({ json:{
            ...template, revision:"8", services:{serviceIds:["2"]},
            draft:{...template.draft,autoPdfServiceIds:["2"]},
          }}));
          await page.getByRole("link", {name:"Создать похожую"}).click();
          await page.getByLabel("Название услуги").fill("Справка");
          for (let i=0;i<3;i++) await next.click();
          await page.getByLabel("Кто получит заявку").selectOption("common");
          await next.click();
          await page.getByRole("radio",{name:/Документ PDF/}).check();
          const pickerPDF = page.getByRole("combobox",{name:"Шаблон документа"});
          await pickerPDF.selectOption("5");
          await next.click();
          await page.reload();
          await page.getByText(/PDF · Справка об обучении/).waitFor();
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          const pdfRequest = page.waitForRequest(r => r.url().endsWith("/SaveServiceConfiguration") && r.method() === "POST");
          await page.getByRole("button",{name:"Создать и открыть шаблон"}).click();
          const pdfInput = (await pdfRequest).postDataJSON();
          assert.deepEqual(pdfInput.initialPdfTemplate,{id:"5",revision:"7"});
          assert.equal(pdfInput.service.active,false);
          await page.getByRole("heading",{name:"Черновик шаблона"}).waitFor();
          await page.getByRole("button",{name:"К шаблонам"}).click();
          await page.getByText("Выбрать другой шаблон").waitFor();
          await page.route("**/GetDocumentTemplate", route => route.fulfill({ json:{
            ...template, services:{serviceIds:["9"]}, draft:{...template.draft,autoPdfServiceIds:["9"]},
          }}), {times:1});
          await page.route("**/SaveDocumentTemplate", route => route.fulfill({json:route.request().postDataJSON()}));
          await page.goto(origin+"/lk/tasks/admin/services/1?edit=result");
          await pickerPDF.selectOption("5");
          const saveTemplate = page.waitForRequest(r => r.url().endsWith("/SaveDocumentTemplate"));
          await page.getByRole("button",{name:"Подключить и открыть шаблон"}).click();
          const linked = (await saveTemplate).postDataJSON();
          assert.deepEqual(linked.services.serviceIds,["9","1"]);
          assert.deepEqual(linked.draft.autoPdfServiceIds,["9","1"]);
          await page.getByRole("heading",{name:"Черновик шаблона"}).waitFor();
          await page.goto(origin+"/lk/tasks/admin/services/new");
          await page.route("**/task-group-access*", route => route.fulfill({ json: {
            groups: [{groupId:"7",role:"executor",scope:"1"}], exceptions: [],
            effective: [{userUuid,role:"executor",scope:"1"}]
          }}));
          await page.getByLabel("Название услуги").fill("Два этапа");
          await page.locator("select[name=directionId]").selectOption("1");
          await next.click();
          await next.click();
          await page.getByRole("radio",{name:/Несколько этапов/}).check();
          await page.getByLabel("Приоритет по умолчанию").selectOption("1");
          await next.click();
          assert.equal(await page.getByLabel("Кто получит заявку").count(),0);
          const stageQueues = page.getByRole("combobox",{name:"Очередь",exact:true});
          assert.equal(await stageQueues.first().locator('option[value="finance"]').count(),0);
          await page.getByLabel("Направление этапа").nth(1).selectOption("2");
          assert.equal(await stageQueues.nth(1).locator('option[value="common"]').count(),0);
          for (const [index, code] of ["common","finance"].entries()) {
            await page.getByLabel("Название этапа").nth(index).fill(index?"Решение":"Проверка");
            await page.getByRole("combobox",{name:"Очередь",exact:true}).nth(index).selectOption(code);
            await page.getByLabel("Статус этапа").nth(index).selectOption("1");
          }
          const stageOne = stageQueues.first().locator("xpath=ancestor::section[1]");
          await stageOne.getByRole("button",{name:"Выбрать",exact:true}).click();
          await modal.getByRole("checkbox",{name:/Тестов Иван/}).check();
          await modal.getByRole("checkbox",{name:/Тестовая группа/}).check();
          await modal.getByText("Применить").click();
          const panels = page.locator("details[data-stage]");
          await page.getByRole("button",{name:"Свернуть все",exact:true}).click();
          assert.equal(await stageQueues.count(),0);
          await panels.first().locator("summary").getByText(/Тестов Иван/).waitFor();
          await next.click();
          await page.getByLabel("Итоговый статус").selectOption("2");
          await page.getByRole("button",{name:"Развернуть все",exact:true}).click();
          assert.equal(await stageQueues.first().inputValue(),"common");
          await panels.first().locator("summary").click();
          assert.equal(await stageQueues.count(),1);
          assert.equal(await stageQueues.first().inputValue(),"finance");
          await page.reload();
          await page.getByLabel("Название этапа").nth(1).waitFor();
          assert.equal(await page.getByText(/Черновик восстановлен|Начать заново/).count(), 0);
          assert.equal(await page.getByLabel("Название этапа").nth(1).inputValue(), "Решение");
          assert.equal(await stageQueues.nth(1).inputValue(), "finance");
          const backToServices = page.getByRole("link", { name: "К услугам", exact: true });
          const newService = page.getByRole("link", { name: "Создать услугу", exact: true });
          const draftRow = name => page.getByRole("row").filter({hasText:name}).filter({hasText:"Черновик"});
          await backToServices.click();
          await draftRow("Два этапа").waitFor();
          await newService.click();
          const serviceName = page.getByLabel("Название услуги");
          assert.equal(await serviceName.inputValue(), "");
          await serviceName.fill("Другой черновик");
          await backToServices.click();
          await draftRow("Другой черновик").waitFor();
          await page.getByRole("combobox", {name:"Состояние"}).selectOption("draft");
          await draftRow("Два этапа").getByRole("link", {name:"Продолжить"}).click();
          assert.equal(await stageQueues.nth(1).inputValue(), "finance");
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          await next.click();
          await next.click();
          const multiRequest = page.waitForRequest(r => r.url().endsWith("/SaveServiceConfiguration") && r.method() === "POST");
          await page.getByRole("button",{name:"Создать и включить"}).click();
          const multi = (await multiRequest).postDataJSON();
          assert.deepEqual(multi.initialStages[0].executorUuids,[userUuid]);
          assert.deepEqual(multi.initialStages[0].executorGroupIds,["7"]);
          assert.deepEqual(multi.initialStages.map(s=>s.queueCode),["common","finance"]);
          assert.equal(multi.initialStages[0].actions[0].nextStageCode,multi.initialStages[1].code);
          assert(!multi.routes?.length);
          await settings.waitFor();
          await page.goto(origin+"/lk/tasks/admin?tab=services");
          await draftRow("Другой черновик").waitFor();
          assert.equal(await draftRow("Два этапа").count(), 0);
          await draftRow("Другой черновик").getByRole("button", {name:/Удалить/}).click();
          await page.getByRole("dialog").getByRole("button", {name:"Удалить", exact:true}).click();
          await draftRow("Другой черновик").waitFor({state:"detached"});
          await page.reload();
          await newService.waitFor();
          await page.getByText("Услуг пока нет.", {exact:true}).waitFor();
          assert.equal(await draftRow("Другой черновик").count(), 0);
          await page.route("**/ListServices", route => route.fulfill({ json: { services: [
            {id:"1",directionId:"1",name:"Ремонт"},
            {id:"2",directionId:"1",name:"Командировка"},
          ] }}));
          await page.route("**/GetServiceRoutes", route => route.fulfill({ json: {
            rules: route.request().postDataJSON().serviceId === "1" ? [{queueId:"common",active:true}] : [],
          }}));
          await page.route("**/GetServiceWorkflow", route => route.fulfill({ json: {
            stages: ["common","special","common"].map(queueCode => ({queueCode})),
          }}));
          await page.reload();
          await page.getByText("Общая", {exact:true}).waitFor();
          await page.getByText("Общая → Отдельная → Общая", {exact:true}).waitFor();
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
      }
      assert.deepEqual(errors, []);
      console.log(width, "OK");
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
