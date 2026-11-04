# Пример фактического ответа DLL Aglom

Получен 04.11.2026 прямым вызовом `AglomCalculator.Services.AglomCalculatorService.Calculate` из неизменённой `Soft/MathLibs/AglomCalculator.dll`. API и БД для получения примера не запускались.

Вход — [CalculateAglom.variables.json](../../requests/examples/CalculateAglom.variables.json): один материал `example-ore`, основность 2, `FeOinAgl = 10`, коксик и составы флюсов/золы из этого примера. Выполнены два независимых вызова с `FluxType = LIMESTONE` и `DOLOMITE`; остальные параметры одинаковы. Поля API `userId` и `createPreset` в запрос DLL не входят. Это тестовый пример интеграции, его исходные данные не заявлены производственным составом.

[Полный необработанный результат обоих вызовов](dll-output-example.json) сохранён с исходными именами полей и числами, возвращёнными DLL. Внешние поля `InputFile`, `Runs`, `FluxType` добавлены только для обозначения источника и двух вызовов; каждый `Result` содержит ответ DLL. Числа дополнительно не округлялись и не нормировались.

В `Components` каждого ответа шесть строк: «Шихта», «Известняк», «Доломит», «Коксик», «Зола коксика», «Итог». На верхнем уровне DLL также возвращает `TotalCharge`, `TotalFe`, `TotalS`, `TotalP`, `TotalFeO`, `TotalFe2O3`, `TotalCaO`, `TotalSiO2`, `TotalAl2O3`, `TotalMgO`, `TotalMnO`, `TotalTiO2`, `TotalZn`, `TotalPMPP`, `CaOSiO2`, `TotalOxides`. На этих двух входах они совпадают с соответствующими показателями строки «Итог».

Текущий серверный `AglomCalculationService` переносит в API только список `Components`; верхнеуровневые `Total*` и `CaOSiO2` не выдаются. При разработке AGLO-02 полный результат DLL нужно сохранить без этой потери.

Пользователь согласовал для AGLO-04 строку «Итог» и восемь полей `ComponentGuide`: `ReportFe`, `ReportSiO2`, `ReportAl2O3`, `ReportCaO`, `ReportMgO`, `ReportS`, `ReportMnO`, `ReportTiO2` непосредственно переносятся в соответствующие `*Content` с преобразованием в `float`. Полная таблица соответствий и правила имени/владельца находятся в [AGLO-04](../TODO.md). Остальные показатели отчёта в материал не входят, но сохраняются в полном результате расчёта по AGLO-02. Пример фиксирует вывод библиотеки; предметная проверка методики этим не выполнена.
