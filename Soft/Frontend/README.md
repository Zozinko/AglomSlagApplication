# Интерфейс на Next.js

Соберите статические файлы из корня репозитория с Node.js 22.16.0 или новее.
Сборка включает строгую проверку типов TypeScript.

```sh
npm --prefix Soft/Frontend ci
npm --prefix Soft/Frontend run build
```

Результат находится в `Soft/Frontend/out`. Для проверки входа и списка SlagMode
подключите этот каталог только для чтения как `/app/wwwroot` контейнера API на
изолированном стенде. Откройте `/` по адресу этого же API. Клиент отправляет
запросы на `/graphql` с того же адреса.

Обычный запуск Docker Compose пока обслуживает текущий интерфейс из
`Soft/AglomSlagServer/wwwroot`.

## Проверки

После `npm ci` установите Chromium для Playwright и запустите тесты.

```sh
cd Soft/Frontend
npx playwright install chromium
npm test
```

Для уже установленного Chromium укажите путь через `AGLOM_CHROMIUM_PATH`.
Тесты загружают статическую сборку в браузере и подменяют GraphQL-ответы.
