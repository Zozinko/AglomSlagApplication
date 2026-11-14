# Интерфейс на Next.js

Соберите статические файлы из корня репозитория с Node.js 22.16.0 или новее.
Сборка включает строгую проверку типов TypeScript.

```sh
npm --prefix Soft/Frontend ci
npm --prefix Soft/Frontend run build
```

Результат находится в `Soft/Frontend/out`. Сборка включает два заполненных
шаблона импорта из `examples/import`.

Обычная команда Docker Compose сама собирает фронтенд и включает `out` в образ
ASP.NET как `/app/wwwroot`. Откройте `http://localhost:5000/` после запуска.
Node.js нужен только во время сборки. Интерфейс, `/graphql` и `/api` используют
один адрес. Настройки запуска находятся в [инструкции](../../docs/configuration.md).

## Проверки

После `npm ci` установите Chromium для Playwright и запустите тесты.

```sh
cd Soft/Frontend
npx playwright install chromium
npm test
```

Для уже установленного Chromium укажите путь через `AGLOM_CHROMIUM_PATH`.
Тесты загружают статическую сборку в браузере и подменяют GraphQL-ответы.
