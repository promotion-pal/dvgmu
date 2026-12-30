# Standalone SAML вход в Яндекс 360

Это отдельный сервис-поставщик идентификации (SAML IdP). Он принимает SAML `AuthnRequest` от Яндекса, проверяет введённые пользователем логин и пароль через AD FS WS-Trust, читает email и имя из подписанного ответа AD FS и формирует собственный подписанный SAML `Response` для ACS Яндекса.

Поток не обращается к MDM, базам пользователей, основному Auth или другим сервисам. При `AUTH_IDP_NAME_ID_SOURCE=upn` он выполняет read-only поиск `userPrincipalName` в AD через LDAP, чтобы NameID совпадал с логином, который синхронизация уже создала в Яндекс 360. При `email` для NameID используется email из AD FS. TLS-сертификат HTTPS endpoint AD FS проверяется всегда, если явно не включён совместимый insecure-флаг. Если задан `AUTH_IDP_ADFS_SIGNING_CERT_FILE`, также проверяется XML-подпись его ассерции; если файл не задан, сервис продолжает работу с предупреждением в логе. Срок действия и Audience ассерции проверяются в обоих режимах. Для ответа Яндексу используется отдельная пара сертификат/приватный ключ IdP.

## Настройка

Нужны значения SAML-приложения из панели Яндекс 360 и параметры AD FS. Значения Entity ID и ACS должны точно совпадать с настройками приложения в Яндексе.

Переменные окружения:

| Переменная | Назначение |
| --- | --- |
| `AUTH_IDP_PUBLIC_URL` | Публичный HTTPS адрес этого сервиса, например `https://auth.example.ru` |
| `AUTH_IDP_ENTITY_ID` | Entity ID IdP; по умолчанию `{PUBLIC_URL}/saml/idp/metadata` |
| `AUTH_IDP_SP_ENTITY_ID` | Entity ID приложения Яндекс 360 |
| `AUTH_IDP_SP_ACS_URL` | Assertion Consumer Service URL Яндекса |
| `AUTH_IDP_CERT_FILE` | PEM сертификат, которым этот сервис подпишет SAML-ответы |
| `AUTH_IDP_KEY_FILE` | PEM приватный ключ к сертификату IdP |
| `AUTH_IDP_ADFS_WSTRUST_URL` | HTTPS endpoint AD FS `/adfs/services/trust/13/usernamemixed` |
| `AUTH_IDP_ADFS_RELYING_PARTY_ID` | Relying Party Identifier, заведённый в AD FS для этого сервиса |
| `AUTH_IDP_ADFS_SIGNING_CERT_FILE` | Необязательный PEM Token-signing certificate AD FS; если не задан, XML-подпись его ассерции не проверяется |
| `AUTH_IDP_ADFS_UPN_SUFFIX` | Необязательный суффикс UPN, который добавляется к короткому логину, например `dvgmu.local` |
| `AUTH_IDP_NAME_ID_SOURCE` | `email` или `upn`; для старой конфигурации с синхронизацией по UPN задайте `upn` |
| `AUTH_IDP_NAME_ID_FORMAT` | Формат NameID, для прежней конфигурации: `urn:oasis:names:tc:SAML:2.0:nameid-format:persistent` |
| `AUTH_IDP_LDAP_*` | Параметры read-only LDAP-поиска UPN, обязательны только при `AUTH_IDP_NAME_ID_SOURCE=upn` |
| `AUTH_IDP_LISTEN` | Адрес прослушивания, по умолчанию `:4000` |
| `AUTH_IDP_ADFS_CA_CERT_FILE` | Необязательный PEM root/issuing CA для HTTPS AD FS, если его сертификат внутренний |
| `AUTH_IDP_ADFS_INSECURE_SKIP_VERIFY` | Совместимый fallback: отключает проверку HTTPS-сертификата AD FS; старое `AUTH_ADFS_INSECURE_SKIP_VERIFY` тоже читается |
| `AUTH_IDP_ADFS_TIMEOUT` | Таймаут WS-Trust, по умолчанию `10s` |
| `AUTH_IDP_EMAIL_CLAIMS` | Имена email claims AD FS через запятую; по умолчанию поддержаны стандартные варианты |
| `AUTH_IDP_GIVEN_NAME_CLAIMS` | Имена claims имени; список через запятую |
| `AUTH_IDP_SURNAME_CLAIMS` | Имена claims фамилии; список через запятую |

Пример генерации сертификата IdP (выполнить один раз; приватный ключ хранить как секрет):

```bash
openssl req -x509 -newkey rsa:3072 -nodes \
  -keyout yandex-idp.key -out yandex-idp.crt -days 3650 \
  -subj "/CN=auth.example.ru"
```

Загрузить `yandex-idp.crt` в настройки SAML-приложения Яндекс 360. В AD FS для WS-Trust нужно создать relying party, у которого Identifier совпадает с `AUTH_IDP_ADFS_RELYING_PARTY_ID`, а правила claims передают в ответ как минимум email пользователя. Сертификат Token-signing AD FS указать в `AUTH_IDP_ADFS_SIGNING_CERT_FILE`.

## Запуск

Из этой папки:

```bash
make init # один раз; затем заполнить .env и положить сертификаты по указанным путям
make run
```

`make run` собирает и запускает сервис в фоне через Docker с `restart unless-stopped`; Go на сервере не требуется. Контейнер подключается к внешней сети `traefik-network` и получает router labels с `letsencrypt` certresolver. Публичный host берётся из `AUTH_IDP_PUBLIC_URL`. При необходимости внутренние DNS-серверы AD FS задаются в `AUTH_IDP_ADFS_DNS_1` и `AUTH_IDP_ADFS_DNS_2`. Для TLS AD FS предпочтительно задать внутренний CA через `AUTH_IDP_ADFS_CA_CERT_FILE`; `AUTH_ADFS_INSECURE_SKIP_VERIFY` поддержан для совместимости со старой конфигурацией. Для управления контейнером доступны `make status`, `make logs` и `make stop`.

Проверка готовности: `GET /healthz`. Метаданные IdP: `GET /saml/idp/metadata`. Single Sign-On endpoint для Яндекса: `/saml/idp/sso`.

Сервис ожидает, что HTTPS завершается на reverse proxy. Проксировать на него нужно только эти маршруты; секреты сертификатов не размещать в Git.
