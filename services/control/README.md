# Control — контент клиники

Control владеет публикуемыми данными сайта поликлиники: новостями, врачами, услугами, программами и другими коллекциями KSM. Контент хранится в отдельной PostgreSQL базе `dvgmu_control_db`; MDM остаётся источником пользователей, ролей и разрешений.

## Контракт

Protobuf: `contract/control/service/content.service.proto` и `contract/control/entity/content.entity.proto`. Go и TypeScript клиенты генерируются Buf в `packages/go/control` и `packages/ts/control`.

| RPC | Доступ | Назначение |
| --- | --- | --- |
| `PublicContentList` | публичный | Список опубликованных записей коллекции |
| `PublicContentFetchBySlug` | публичный | Опубликованная запись по коллекции и slug |
| `ContentList` | `CLINIC_CONTENT_MANAGE` | Записи выбранной коллекции, включая черновики |
| `ContentSave` | `CLINIC_CONTENT_MANAGE` | Создание или обновление записи |
| `ContentPublish` | `CLINIC_CONTENT_MANAGE` | Публикация или возврат в черновик |
| `ContentDelete` | `CLINIC_CONTENT_MANAGE` | Удаление записи |

`data_json` — JSON-объект с полями конкретного раздела. Он позволяет сохранять текущую форму данных KSM без привязки Control к структуре React-компонентов.

## Поток и доступ

Браузер вызывает Connect RPC через Gateway по `/api/control/`. Gateway удаляет этот префикс перед проксированием в Control. Только два RPC чтения опубликованного контента разрешены без сессии. Для операций управления Gateway проверяет JWT, формирует доверенные identity-заголовки, а Control проверяет `GATEWAY_SHARED_SECRET` и разрешение `USER_PERMISSION_CLINIC_CONTENT_MANAGE` из проверенных claims.

Разрешение добавлено в MDM. Роль Admin получает его автоматически через существующий механизм эффективных permissions; его можно назначить и отдельной группе прав.

## Запуск

Добавьте `CONTROL_DB_*` и `CONTROL_URL` в `.env` по образцу `.env.example`. `make dev` запускает отдельную БД Control и API в сети `dvgmu-dev`; внешний порт сервиса не публикуется. Gateway доступен на `http://localhost:4052`, API Control — через `http://localhost:4052/api/control`.

Миграции Goose встроены в бинарь и применяются при старте. В production используется закрытая сеть `dvgmu-backend`; прямой публичный порт Control не публикуется.

## Текущее ограничение

Сервис и контракты готовы, но начальный перенос существующих статических записей KSM и подключение административного интерфейса выполняются отдельно. До переноса данных коллекции будут пусты.
