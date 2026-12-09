# Фронтенд личного кабинета

## Стек и сборка

`apps/lk` — клиентское SPA на React 19 и TypeScript, собираемое Vite. Маршрутизация использует `react-router`; клиентское состояние сессии хранится в Zustand; визуальные элементы используют Tailwind CSS 4, Radix UI, Lucide и Motion. Для API используются Connect RPC и gRPC-Web поверх сгенерированных protobuf-клиентов из workspace-пакета `@fesmu/contract`.

`apps/lk/Dockerfile` собирает приложение с параметром `VERSION`, а production контейнер выдаёт собранную SPA через Nginx. Dev-скрипт запускает Vite. `vite.config.ts` задаёт alias `@` на `src`, загружает корневой `.env` и встраивает `VERSION` в `__APP_VERSION__` при сборке.

## Структура исходников

| Путь | Назначение |
| --- | --- |
| `src/main.tsx`, `src/App.tsx` | Точка входа, Router, проверка сессии и выбор экрана входа/приложения |
| `src/page` | Страницы и маршруты: главная, профиль, задачи, заглушки разделов |
| `src/features/provider` | Zustand-состояние пользователя, login/logout/session refresh, экран входа |
| `src/features/tasks/api` | Connect-клиент Tickets и преобразование protobuf-ответа в UI-модель |
| `src/features/lib` | Переиспользуемые контролы и состояния загрузки |
| `src/widgets/layout` | Оболочка кабинета и боковая навигация |
| `src/widgets/tickets` | Сценарий, UI и форматирование списка задач |
| `src/shared/config` | API-адреса, маршруты и общая конфигурация |
| `src/shared/lib` | Общий Connect transport и вспомогательные функции |
| `src/shared/ui`, `src/shared/components` | Базовые визуальные компоненты, модальные окна и состояния |

Каталоги отражают feature-oriented / layered frontend подход, но не являются строгой реализацией полного Feature-Sliced Design: например, приложение сейчас компактно и имеет один основной Zustand store.

## Инициализация и маршрутизация

`main.tsx` создаёт React root, включает `StrictMode` и загружает общие стили. `App.tsx` оборачивает приложение в `BrowserRouter`. `AuthenticatedApp` при старте очищает устаревшие значения токенов из `sessionStorage`, вызывает `me()`, подписывается на событие истечения авторизации и заводит таймер обновления сессии каждые 10 минут.

Пока проверка начальной сессии не завершена, отображается загрузка. При отсутствии сессии показывается `LoginPage`. После успешной авторизации отображается `Sidebar` с `IndexPage` внутри. `IndexPage` объявляет пути главной, профиля, задач, обучения и документов. Два последних раздела показывают «в разработке».

## Состояние пользователя и сессии

`useUserProvider` хранит `status`, `user`, `userId`, `availableUsers` и `error`. Статусы: `idle`, `checking`, `loading`, `ready`, `unauthenticated`, `error`.

- `me()` запрашивает Auth `GET /api/auth/v1/auth/session` с credentials. 401 даёт `unauthenticated`; при успехе берётся `user_id` и загружается профиль MDM.
- `login(email, password)` отправляет JSON на `POST /api/auth/v1/auth/token`, принимает `user_id`, затем вызывает MDM `UserFetchByID`.
- `fetchById()` и `fetchUsers()` используют Connect-клиент MDM. Получение списка применяется в профиле только для Admin и в режиме разработки.
- `refreshSession()` снова вызывает Auth session и получает обновлённый профиль. Ошибка обновления, кроме 401, записывается в store и не завершает локальную сессию сразу.
- `logout()` вызывает `POST /api/auth/v1/auth/logout`, затем очищает состояние независимо от результата сети.
- `userHasPermission()` помогает скрывать недоступные действия, но не заменяет серверную авторизацию.

JWT не сохраняется в JavaScript-хранилище. Transport ставит `credentials: include`. Интерцептор Connect переводит `Unauthenticated` в событие `dvgmu:auth-expired`; приложение реагирует logout. Legacy storage очищается, но хранение JWT в `sessionStorage` в актуальном потоке не используется.

## Адреса API и протоколы

`shared/config/env.ts` выбирает Gateway: если встроенный `VERSION === "prod"`, используется `window.location.origin`; иначе `http://localhost:4052`. От него строятся:

| API | Путь браузера | Протокол |
| --- | --- | --- |
| Auth | `/api/auth/...` | HTTP JSON endpoints |
| MDM | `/api/mdm/...` | Connect RPC через gRPC-Web |
| Tickets | `/api/tickets/...` | Connect RPC через gRPC-Web |

Один transport-фабричный метод включает `credentials: include` и обработчик `Unauthenticated`. Вход и session/logout пока вызываются обычным `fetch`, поскольку это JSON/HTTP endpoints Auth.

## Поток задач на фронтенде

1. `TicketsWidget` отображается на `/tasks`; UI получает `canRead` и `canCreate` из профиля MDM.
2. Hook `useTickets` загружает задачи через `listTasks()` только при наличии пользователя и `USER_TASK_READ`.
3. Создание возможно при `USER_TASK_CREATE`; UI отправляет только `title`.
4. API слой использует сгенерированный `TaskService`, преобразуя `bigint` ID и Unix seconds в UI-представление.
5. После создания задача добавляется в начало локального списка. Для списка есть повторная загрузка после ошибки.

На UI разрешения управляют доступностью раздела, формы и списка. Если клиент вручную вызовет endpoint, решение всё равно принимается Gateway, Tickets и MDM.

## Известные ограничения интерфейса

- Основной React Router содержит верхнеуровневую маршрутизацию, но редиректы/защита URL опираются на общую авторизованную оболочку, а не на отдельные route guards.
- `availableUsers` и смена профиля предусмотрены для локальной отладки Admin; это не production-функция управления пользователями.
- Обучение и документы — интерфейсные заглушки; полноценных доменных API для них в анализируемой части нет.
- Store общий для пользовательской сессии; отдельного слоя кэширования серверных запросов (например, query cache) не обнаружено.
- Видимость кнопки — подсказка пользователю. Реальное разрешение должно проверяться сервером при каждой операции.
