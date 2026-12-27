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
      let role, access, assigned = false;
      await page.route(/\/(contract\.|tasks\.service\.)/, async route => {
        const method = route.request().url().split("/").pop();
        if (method === "AssignTask") {
          const body = route.request().postDataJSON();
          assert.equal(body.expectedVersion, "1");
          assert(!body.replaceExisting);
          assigned = true;
        }
        const data = {
          GetServiceConfiguration: {service:{id:"1",directionId:"1",name:"Тестовая услуга",active:true}},
          ListDirections: { directions:[{id:"1",name:"Учёба",active:true}] },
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
            task: { uuid: "11111111-1111-4111-8111-111111111112", number: "REQ-2", title: "Заявка на распределение", version: "2" },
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
        [2, { canDispatch: true, canViewQueues: true }, "dispatch", ["Распределение", "Очереди", "На проверке", "Архив"]],
        [2, { reviewCount: 2 }, "review", ["На проверке"]],
        [1, { canViewRegistry: true, canExportRegistry: true, canViewQueues: true, canViewAnalytics: true, canExecute: true, reviewCount: 1 }, "queues", ["Очереди", "В работе", "На проверке", "Архив", "Все заявки", "Аналитика", "Настройки"]],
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
        if (target === "assigned") {
          const groups = page.getByRole("navigation", { name: "Назначенные заявки" });
          await groups.getByText("Возвращены").click();
          await page.waitForURL("**/assigned?group=returned");
          await groups.getByText("Ожидают проверки").waitFor();
          await nav.getByText("На проверке").click();
          await page.getByText("Этапы маршрута", {exact:true}).waitFor();
          await page.getByText("Рассмотренные").click();
          await page.getByText(/Ваши последние решения/).waitFor();
          await nav.getByText("Архив").click();
          await page.getByText("Выполненные", { exact: true }).click();
          await page.getByText("Заявка на распределение", { exact: true }).click();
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
          await page.goto(origin+"/lk/tasks/admin/services/1");
          const steps=page.getByRole("navigation",{name:"Шаги настройки услуги"});
          await steps.getByText("3. Форма заявки").click();
          const basics = page.getByLabel("Основные поля", { exact: true });
          const titleMode = basics.getByRole("combobox", { name: "Тема заявки" });
          const description = basics.getByRole("combobox", { name: "Описание заявки" });
          const preview = page.locator("#task-service-check");
          await basics.getByLabel("Название поля темы").fill("Тема обращения");
          await basics.getByLabel("Подсказка для описания").fill("Расскажите подробнее");
          await description.selectOption("required");
          await preview.getByText("Форма заявителя", { exact: true }).click();
          await preview.getByLabel("Тема обращения *").waitFor();
          assert(await preview.getByPlaceholder("Расскажите подробнее").evaluate(el => el.required));
          await titleMode.selectOption({ label: "Название услуги" });
          await description.selectOption("hidden");
          assert.equal(await preview.locator("[name=title],[name=description]").count(), 0);
          await titleMode.selectOption({ label: "По шаблону из полей формы" });
          assert(await basics.getByText("Вставить поле").isDisabled());
          await page.getByRole("button", { name: "Добавить поле", exact: true }).click();
          await page.getByRole("group", { name: "Поле 1", exact: true }).getByLabel("Название поля", { exact: true }).fill("Аудитория");
          await basics.getByText("Добавить текст").click();
          await basics.getByLabel("Текст темы 1").fill("Ремонт в");
          await basics.getByText("Вставить поле").click();
          await basics.getByText("Ремонт в {Аудитория}", { exact: true }).waitFor();
          await preview.getByText("Форма заявителя", { exact: true }).click();
          await steps.getByText("5. Исполнители").click();
          await page.getByText("Исполнители и права направления").waitFor();
          await steps.getByText("8. Уведомления").click();
          await page.locator("#task-service-alerts").waitFor();
          await page.getByLabel("Использовать общие настройки портала").uncheck();
          await page.getByLabel(/Предупредить за сколько часов/).fill("12");
          await page.getByLabel("Уведомить о просрочке").check();
          await steps.getByText("9. Проверка и сохранение").click();
          await page.getByText("Задайте начальный статус и приоритет",{exact:true}).waitFor();
          await page.getByText("Форма заявителя",{exact:true}).click();
          await page.locator("#task-service-check details h3").first().waitFor();
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        }
      }
      assert.deepEqual(errors, []);
      console.log(width, "OK");
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
