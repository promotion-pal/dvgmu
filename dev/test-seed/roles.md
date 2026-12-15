# Переключение тестовых профилей

Только для изолированного стенда `fesmu_test_seed` с синтетическими аккаунтами. Нужен его локальный шлюз на `127.0.0.1:28371`, который обслуживает портал, `/login` и `/api/v1/auth/` под одним HTTPS-адресом. В обычной сборке портала модуль не подключён.

1. Из корня рабочей копии dev запустите обработчик на Node.js 22 или новее. Укажите точный origin основного шлюза без завершающего слеша. Зеркала должны проверять свой Origin и передавать основной.

   ```sh
   export TEST_ROLE_ORIGIN=https://test.example.org
   NODE_ENV=test TEST_ROLE_SWITCH=1 node dev/test-seed/roles.mjs
   ```

2. Только в тестовом Nginx (Docker Desktop) добавьте внутри `server` два маршрута. Сохраните действующие ограничения входа, запрет кеширования и обработку cookie.

   ```nginx
   location = /test-roles.js {
       proxy_set_header Cookie "";
       proxy_set_header Authorization "";
       proxy_pass http://host.docker.internal:28374;
   }
   location = /api/v1/auth/test-roles {
       limit_req zone=dev_login burst=20 nodelay;
       proxy_pass http://host.docker.internal:28374;
   }
   ```

   В существующий `location /` с несжатым HTML и фильтрами адресов добавьте строку и перечитайте конфигурацию после `nginx -t`.

   ```nginx
   sub_filter '<div id="root"></div>' '<div id="root"></div><script type="module" src="/test-roles.js"></script>';
   ```

3. Войдите под тестовым `admin`. Вверху кабинета откройте «ТЕСТ» и выберите профиль. Каждый выбор заменяет сессию на этом домене во всех вкладках, открывает `/lk` и сбрасывает несохранённый ввод. Для завершения демонстрации выйдите из кабинета. Обычный вход других пользователей не открывает переключатель.

Проверка с заданным `TEST_ROLE_ORIGIN` в отдельном терминале — `node --test dev/test-seed/roles.test.mjs`. При перезапуске обработчика войдите заново под `admin`. Чтобы отключить переключатель, уберите оба маршрута и вставку скрипта, перечитайте конфигурацию и остановите обработчик. Пересоздавать базы не нужно.
