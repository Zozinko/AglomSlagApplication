# Конфигурация и запуск

Все команды выполняются из корня репозитория. Для обычного запуска нужны Docker с Linux containers и Compose v2. Устанавливать .NET и PostgreSQL на компьютер не требуется.

## Быстрый старт: четыре шага

1. Клонировать проект с GitHub и перейти в папку проекта.
2. Выполнить `Copy-Item Soft/.env.example Soft/.env` и заполнить `Soft/.env`, как описано ниже. На Linux команда копирования: `cp Soft/.env.example Soft/.env`.
3. Выполнить команду запуска ниже, выбрав вариант по наличию инструмента туннелирования трафика.
4. Открыть интерфейс `http://localhost:5000/`, редактор API `http://localhost:5000/graphql` или выполнить вход и запросы по [инструкции requests](../requests/README.md).

Если используется инструмент для туннелирования трафика:

```powershell
docker compose --env-file Soft/.env -f Soft/Docker-compose.yml -f Soft/compose.private-network.yml up -d --build
```

В остальных случаях:

```powershell
docker compose --env-file Soft/.env -f Soft/Docker-compose.yml up -d --build
```

Дополнительный файл `Soft/compose.private-network.yml` явно задаёт подсеть `192.168.100.0/24` для контейнеров. Это помогает обойти ошибку `all predefined address pools have been fully subnetted`, если инструмент туннелирования мешает Docker автоматически выбрать подсеть. Если выбранный диапазон уже используется локальной сетью или другой сетью Docker, укажите в дополнительном файле свободную частную подсеть. Этот способ не устраняет ограничения доступа, заданные самим инструментом туннелирования. Адрес API остаётся `http://localhost:5000/graphql`.

При использовании дополнительного файла добавляйте `-f Soft/compose.private-network.yml` после основного `-f Soft/Docker-compose.yml` во все команды Compose ниже, включая `ps`, `logs`, `exec`, `stop`, `down` и повторный `up`.

Если проект уже запускался с другим вариантом сети, сначала выполните `down` с прежним набором файлов, затем `up -d --build` с новым. На время переключения приложение остановится. Не добавляйте `-v`: volume с БД должен сохраниться.

Первый запуск создаёт БД `SlagMode`, `Auth` и `Aglo` в одном PostgreSQL, применяет миграции и создаёт демонстрационного пользователя и администратора. Дополнительная команда создания пользователей не нужна. Проверить запуск (для обычной сети):

```powershell
docker compose --env-file Soft/.env -f Soft/Docker-compose.yml ps -a
```

Ожидаемый результат: PostgreSQL имеет состояние `healthy`, `migrator` завершился с кодом `0`, `graphql-api` работает.

## Что заполнить в Soft/.env

Не перезаписывайте уже заполненный файл. Он исключён из Git; Docker и запуск из IDE в режиме Development используют один и тот же файл.

В шаблоне 15 основных настроек. Для первого запуска достаточно заполнить четыре пустых значения: `DB_PASSWORD`, `JWT_SIGNING_KEY`, `DEMO_USER_PASSWORD`, `DEMO_ADMIN_PASSWORD`. Проверьте имена пользователей и email; остальные значения можно оставить из шаблона.

| Настройки | Что означают |
|---|---|
| `DB_HOST`, `DB_PORT` | `localhost`, `5432` для запуска из IDE; внутри Docker Compose задаёт `postgres`, `5432` |
| `DB_USER`, `DB_PASSWORD` | имя и пароль PostgreSQL; обязательны |
| `JWT_SIGNING_KEY` | случайный секрет для подписи токенов, не короче 32 UTF-8 байт |
| `JWT_ISSUER`, `JWT_AUDIENCE` | проверяемые имена сервера и клиента; оставить `aglomslag-local`, `aglomslag-clients` |
| `JWT_ACCESS_SECONDS`, `JWT_CLOCK_SKEW_SECONDS`, `JWT_REFRESH_DAYS` | сроки токенов и допуск часов; оставить `300`, `5`, `7` |
| `DEMO_BOOTSTRAP` | создавать демонстрационные аккаунты при запуске; в Compose по умолчанию `true`, вне Compose — `false` |
| `DEMO_USER_EMAIL`, `DEMO_USER_PASSWORD` | вход пользователя, ID `-1` |
| `DEMO_ADMIN_EMAIL`, `DEMO_ADMIN_PASSWORD` | вход администратора, ID `-2` |

Пароли аккаунтов — от 12 до 1024 символов, не только пробелы. Email двух ролей должны различаться. Пять полей в конце шаблона (`BOOTSTRAP_EMAIL`, `BOOTSTRAP_PASSWORD`, `BOOTSTRAP_NAME`, `TARGET_USER_ID`, `NEW_PASSWORD`) нужны только для [обслуживания аккаунтов](authentication.md#обслуживание-аккаунтов); при обычном запуске оставить пустыми.

API работает по HTTP во всех окружениях, включая Production: `http://localhost:5000/graphql`, порт контейнера `8080`. В браузере открывается редактор запросов GraphQL. Получение схемы (`/graphql?sdl` и introspection) и GET доступны без входа; все бизнес-методы, кроме `login`, требуют токен доступа.

Повторный запуск сохраняет данные и пароли. Изменение демонстрационного пароля в `.env` не сбрасывает пароль существующего аккаунта. Данные находятся в Docker volume `postgres_data`; команда `down -v` удаляет их.

## Обновление существующего стенда и БД Aglo

После получения обновлений выполните обычную команду запуска:

```powershell
docker compose --env-file Soft/.env -f Soft/Docker-compose.yml up -d --build
```

`migrator` применяет миграции `SlagModeContext`, `AuthContext` и `AgloContext`.
Если БД `Aglo` отсутствует в существующем volume, Npgsql создаст её перед первой
миграцией; используется та же роль `DB_USER` и пароль `DB_PASSWORD` из `Soft/.env`.
Обычная роль, созданная образом PostgreSQL через `POSTGRES_USER`, имеет это право.
Для вручную ограниченной роли требуется право `CREATEDB` либо предварительно
созданная администратором БД `Aglo` с владельцем `DB_USER`.

Init SQL создаёт три БД только на новом пустом volume. При обновлении заполненного
volume PostgreSQL этот скрипт повторно не выполняет: создание Aglo обеспечивает
именно migrator. Базы `SlagMode` и `Auth` и их данные сохраняются; `down -v`
для обновления не нужен и удаляет данные. После миграций API проверяет подключения
ко всем трём БД, а при ошибке завершает запуск до открытия HTTP-порта.

В Aglo таблица `AglomCalculations` хранит полный ввод и результат как `jsonb`,
название, владельца, время UTC и ссылку на непосредственного родителя. Версии
одного дерева имеют одного владельца, родителя с детьми удалить нельзя. Только
название можно изменить после сохранения; снимки, владелец, родитель и время
защищены также на уровне БД. Межбазовой ссылки на `Auth.Users` нет: пользователя
проверяет сервер по текущей сессии.

## Запуск из Rider или другой IDE

После применения миграций можно запустить API из IDE с SDK `10.0.402`:

```powershell
dotnet restore Soft/AglomSlagServer/AglomSlagServer.slnx
dotnet run --project Soft/AglomSlagServer --launch-profile http
```

Адрес: `http://localhost:5093/graphql`. В режиме Development сервер читает тот же `Soft/.env`; другой путь можно задать через `AGLOMSLAG_ENV_FILE`. Для создания демонстрационных аккаунтов вне Compose нужно `DEMO_BOOTSTRAP=true`. В режиме Production настройки передаются через окружение процесса.

## Если настройки не применяются

В `.env` используйте строки `KEY='literal value'`: одинарные кавычки сохраняют `$`, `#`, `;`, пробелы и двойные кавычки. Внутри такого значения не должно быть одинарной кавычки или перевода строки. Загрузчик не подставляет переменные и не исполняет код; комментарии после значения, `export`, повторяющиеся ключи и многострочные значения не поддерживаются.

Переменные окружения процесса важнее `.env`. Для подключения БД порядок такой: `ConnectionStrings__SlagModeContext` / `ConnectionStrings__AuthContext` / `ConnectionStrings__AgloContext`, затем `CONNECTION_SLAG` / `CONNECTION_AUTH` / `CONNECTION_AGLO`, затем `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`. Удалите прежние значения из настроек IDE или оболочки, если хотите использовать файл. Сервер собирает строки подключения через `NpgsqlConnectionStringBuilder`.

Посмотреть последние сообщения запуска:

```powershell
docker compose --env-file Soft/.env -f Soft/Docker-compose.yml logs --tail 100 migrator graphql-api
```

## Смена пароля существующей БД

`POSTGRES_PASSWORD` задаёт пароль только при создании пустой БД. Для существующей роли одного изменения `.env` недостаточно.

1. Остановить API командой `docker compose --env-file Soft/.env -f Soft/Docker-compose.yml stop graphql-api` и остановить API в IDE, если он работает.
2. Открыть `docker compose --env-file Soft/.env -f Soft/Docker-compose.yml exec postgres psql -U имя_роли -d postgres`, подставив текущий `DB_USER`.
3. В psql выполнить `\password`, ввести новый пароль и выйти через `\q`.
4. Обновить `DB_PASSWORD` в `Soft/.env` и выполнить `docker compose --env-file Soft/.env -f Soft/Docker-compose.yml up -d --force-recreate`.

Если подключение не работает, исправить настройки или вернуть прежний пароль через psql. Volume сохранять.

[Автоматические тесты](../tests/README.md) · [Правила ведения репозитория](repository-management.md)

## Браузерный клиент и CORS

Встроенный интерфейс и API используют один адрес сервера. Для него оставьте
`CORS_ALLOWED_ORIGINS=` в единственном рабочем `Soft/.env` пустым.
Для отдельного клиента укажите точные адреса через запятую, например
`CORS_ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173`.
Origin включает схему, имя хоста и порт, но не путь и не завершающий `/`.
После смены настройки пересоздайте API обычной командой Compose.
Запуск из IDE читает тот же файл.

Разрешены GET, POST, OPTIONS и заголовки Content-Type, Authorization.
Предварительный OPTIONS выполняется без JWT; чтение, расчёт и запись по-прежнему
проверяют JWT и владельца. Посторонний origin не получает разрешение CORS.
Токены передаются в JSON и Authorization, не в URL. Клиент хранит пару токенов
только в памяти: перезагрузка страницы требует нового входа. Refresh использует
`login(input: {refreshToken: ...})`, Logout отзывает семейство сессии.
