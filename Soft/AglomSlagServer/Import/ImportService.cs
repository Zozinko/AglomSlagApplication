using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using AglomGraphQL.Api.Services;
using AglomSlagServer.Auth;
using DBStructure.DbContexts;
using DBStructure.Entities.SlagMode;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using ReportImport;
using SlagModeSolver.DTOs.Periods;

namespace AglomSlagServer.Import;

public sealed partial class ImportService(IDbContextFactory<SlagModeContext> contexts, CurrentActor actor)
{
    public const string SourceId = "mmk.dp1.monthly-report";

    public async Task<ImportReceipt> ImportAsync(byte[] original, string fileName, int bfId,
        IReadOnlyList<string> periods, bool useAgglomerateScreeningsProxy, CancellationToken cancellationToken,
        IReadOnlyList<ImportCorrection>? corrections = null)
    {
        var ownerId = actor.UserId;
        if (original.Length is 0 || original.LongLength > ImportLimits.MaxFileBytes)
            throw Failure(413, "IMPORT_FILE_LIMIT", "Исходный файл пуст или превышает 32 МиБ.");
        fileName = System.IO.Path.GetFileName(fileName.Replace('\\', '/'));
        if (fileName.Length is 0 or > 255) throw Failure(400, "IMPORT_REQUEST_INVALID", "Недопустимое имя файла.");
        var format = System.IO.Path.GetExtension(fileName).ToLowerInvariant();
        if (format is not (".xlsx" or ".json")) throw Failure(400, "IMPORT_FORMAT_UNSUPPORTED", "Поддерживаются XLSX и месячный JSON.");
        if (periods.Count is 0 or > 222 || periods.Distinct(StringComparer.Ordinal).Count() != periods.Count)
            throw Failure(400, "IMPORT_REQUEST_INVALID", "Выберите неповторяющиеся месяцы исторического отчёта.");
        var selected = new List<DateOnly>();
        foreach (var period in periods)
        {
            if (!DateTime.TryParseExact(period, "yyyy-MM", CultureInfo.InvariantCulture, DateTimeStyles.None, out var month))
                throw Failure(400, "IMPORT_REQUEST_INVALID", "Период должен иметь формат ГГГГ-ММ.");
            selected.Add(new DateOnly(month.Year, month.Month, 1));
        }
        selected.Sort();
        corrections ??= [];
        try { ImportCorrections.ValidateRequest(corrections, periods); }
        catch (InvalidDataException ex) { throw Failure(400, "IMPORT_CORRECTIONS_INVALID", ex.Message); }
        await using (var context = await contexts.CreateDbContextAsync(cancellationToken))
            if (!await context.BlastFurnaces.AnyAsync(x => x.BfId == bfId, cancellationToken))
                throw Failure(404, "REFERENCE_NOT_FOUND", "Печь не найдена.");

        var parsed = new List<ParsedMonth>();
        var errors = new List<ImportError>();
        MonthImportResult? jsonReport = null;
        if (format == ".json")
        {
            if (selected.Count != 1) throw Failure(400, "IMPORT_REQUEST_INVALID", "Месячный JSON содержит один выбранный период.");
            try
            {
                jsonReport = corrections.Count > 0
                    ? MonthlyReportJson.ReadForCorrections(new MemoryStream(original, writable: false))
                    : MonthlyReportJson.Read(new MemoryStream(original, writable: false), new ImportOptions(useAgglomerateScreeningsProxy));
            }
            catch (InvalidDataException ex) when (ex.Message.StartsWith("UploadedCorrectionsNotAllowed:", StringComparison.Ordinal))
            { throw Failure(422, "IMPORT_CORRECTIONS_IN_FILE", ex.Message); }
            catch (Exception ex) when (ex is InvalidDataException or JsonException or System.Xml.XmlException or ArgumentException)
            { throw Failure(422, "IMPORT_FILE_INVALID", "Не удалось разобрать месячный JSON.", [new("IMPORT_FILE_INVALID", ex.Message)]); }
        }
        foreach (var month in selected)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var period = month.ToString("yyyy-MM", CultureInfo.InvariantCulture);
            MonthImportResult report;
            try
            {
                var monthCorrections = corrections.Where(c => c.Period == period).ToArray();
                report = jsonReport ?? MonthlyExcelReportReader.Read(new MemoryStream(original, writable: false), fileName,
                    month.Year, month.Month, new ImportOptions(monthCorrections.Length == 0 && useAgglomerateScreeningsProxy));
                if (report.Period != period) throw new InvalidDataException("Выбранный месяц не совпадает с месячным JSON.");
                if (string.IsNullOrWhiteSpace(report.BasePeriod.Name)) throw new InvalidDataException("Название базового периода не должно быть пустым.");
                // Revalidate and normalize uploaded documents without trusting their Issues list.
                if (monthCorrections.Length > 0)
                    ImportCorrections.ApplyAndRevalidate(report, monthCorrections, useAgglomerateScreeningsProxy);
                else
                    report = MonthlyReportJson.Read(new MemoryStream(System.Text.Encoding.UTF8.GetBytes(MonthlyReportJson.Serialize(report))));
            }
            catch (Exception ex) when (ex is InvalidDataException or JsonException or System.Xml.XmlException or ArgumentException)
            { errors.Add(new("IMPORT_FILE_INVALID", ex.Message, period)); continue; }
            if (!useAgglomerateScreeningsProxy && report.CellSources.Any(x => x.Origin == "assumption"))
                errors.Add(new("IMPORT_ASSUMPTION_NOT_ACCEPTED", "Файл содержит условный состав: требуется явное согласие на proxy.", period));
            errors.AddRange(report.Issues.Where(i => i.Severity == "Blocking")
                .Select(i => new ImportError(i.Code, i.Message, period, i.Source, i.RowId, i.MissingFields)));
            var raw = MonthlyReportJson.Serialize(report);
            var canonical = ImportCanonicalContent.Create(report);
            parsed.Add(new(month, report, raw, canonical.Json, canonical.Sha256));
        }
        if (errors.Count > 0)
            throw Failure(422, "IMPORT_BLOCKED", "Выбранный набор не записан: исправьте ошибки исходных данных.", errors);
        cancellationToken.ThrowIfCancellationRequested();
        var hash = Convert.ToHexStringLower(SHA256.HashData(original));
        // A single retry resolves two identical concurrent imports using the DB unique key.
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                return await SaveBatch(ownerId, bfId, fileName, format[1..], hash, original, parsed,
                    useAgglomerateScreeningsProxy, cancellationToken);
            }
            catch (DbUpdateException ex) when (attempt == 0 && ex.InnerException is PostgresException
                { SqlState: PostgresErrorCodes.UniqueViolation, ConstraintName: "IX_ImportedMonths_LogicalKey" })
            { cancellationToken.ThrowIfCancellationRequested(); }
            catch (DbUpdateException ex) when (ex.InnerException is PostgresException
                { SqlState: PostgresErrorCodes.UniqueViolation, ConstraintName: "IX_ImportedMonths_LogicalKey" })
            { throw Failure(409, "IMPORT_CONCURRENT_CONFLICT", "Параллельный импорт изменил набор. Повторите запрос."); }
        }
    }

    private async Task<ImportReceipt> SaveBatch(int ownerId, int bfId, string fileName, string format,
        string hash, byte[] original, List<ParsedMonth> parsed, bool proxy, CancellationToken ct)
    {
        await using var context = await contexts.CreateDbContextAsync(ct);
        await using var transaction = await context.Database.BeginTransactionAsync(ct);
        var months = parsed.Select(x => x.Month).ToArray();
        // Ownership is part of import identity even for an administrator.
        var existing = await context.ImportedMonths.Where(x => x.UserId == ownerId && x.BfId == bfId
                && x.SourceId == SourceId && months.Contains(x.Month)).ToDictionaryAsync(x => x.Month, ct);
        var conflicts = parsed.Where(p => existing.TryGetValue(p.Month, out var previous)
            && (previous.CanonicalSha256 != p.CanonicalSha256 || !CanonicalEquals(previous.CanonicalJson, p.CanonicalJson)))
            .Select(p => new ImportError("IMPORT_MONTH_CONFLICT", "Сохранённый оригинал этого месяца отличается; перезапись запрещена.",
                p.Month.ToString("yyyy-MM", CultureInfo.InvariantCulture))).ToArray();
        if (conflicts.Length > 0)
            throw Failure(409, "IMPORT_MONTH_CONFLICT", "Выбранный набор не записан: обнаружен изменённый месяц.", conflicts);
        var furnace = await context.BlastFurnaces.SingleOrDefaultAsync(x => x.BfId == bfId, ct)
            ?? throw Failure(404, "REFERENCE_NOT_FOUND", "Печь не найдена.");
        // PostgreSQL timestamps retain microseconds; normalize before producing
        // the transactional receipt so POST and later GET expose the same time.
        var utcNow = DateTime.UtcNow;
        var createdAt = new DateTime(utcNow.Ticks - utcNow.Ticks % 10, DateTimeKind.Utc);
        var batch = new ImportBatch { BatchId = Guid.NewGuid(), UserId = ownerId, BfId = bfId, BlastFurnace = furnace,
            SourceId = SourceId, CreatedAt = createdAt, FileName = fileName, FileFormat = format,
            FileSha256 = hash, OriginalBytes = original, UseAgglomerateScreeningsProxy = proxy };
        context.ImportBatches.Add(batch);
        foreach (var parsedMonth in parsed)
        {
            if (existing.TryGetValue(parsedMonth.Month, out var previous))
                batch.Items.Add(new ImportBatchItem { Batch = batch, Month = parsedMonth.Month, VariantId = previous.VariantId, Repeated = true });
            else
            {
                var snapshot = CreateSnapshot(parsedMonth.Report, batch);
                VariantSnapshots.Validate(snapshot);
                var variant = new CalcVariant { UserId = ownerId, BfId = bfId, BlastFurnace = furnace,
                    VariantName = parsedMonth.Report.BasePeriod.Name, SaveTime = batch.CreatedAt,
                    CalcDate = DateTime.SpecifyKind(parsedMonth.Month.ToDateTime(TimeOnly.MinValue), DateTimeKind.Utc),
                    IsImport = true, SnapshotJson = VariantSnapshots.Serialize(snapshot), ComponentVariants = [] };
                VariantSnapshots.ProjectLegacyColumns(variant, snapshot);
                var imported = new ImportedMonth { Variant = variant, UserId = ownerId, BfId = bfId, SourceId = SourceId,
                    Month = parsedMonth.Month, FirstBatch = batch, RawMonthJson = parsedMonth.RawJson,
                    CanonicalJson = parsedMonth.CanonicalJson, CanonicalSha256 = parsedMonth.CanonicalSha256 };
                context.ImportedMonths.Add(imported);
                batch.Items.Add(new ImportBatchItem { Batch = batch, Month = parsedMonth.Month, ImportedMonth = imported, Repeated = false });
            }
        }
        // All immutable metadata and IsImport are assigned before the first save.
        await context.SaveChangesAsync(ct);
        // Build the response before Commit: no post-commit DB read can turn an
        // accepted import into an apparent failed request.
        var receipt = new ImportReceipt(batch.BatchId, batch.CreatedAt,
            new ImportSourceMetadata(SourceId, bfId, fileName, format, hash, original.LongLength, proxy),
            batch.Items.OrderBy(i => i.Month).Select(i =>
            {
                var stored = i.Repeated ? existing[i.Month] : i.ImportedMonth;
                return new ImportMonthReceipt(i.Month.ToString("yyyy-MM", CultureInfo.InvariantCulture), "month",
                    stored.VariantId, i.Repeated, stored.FirstBatchId, JsonSerializer.Deserialize<JsonElement>(stored.RawMonthJson));
            }).ToList());
        await transaction.CommitAsync(ct);
        return receipt;
    }

    private static bool CanonicalEquals(string left, string right)
    {
        // jsonb reorders properties; string equality would fail after a DB round trip.
        return System.Text.Json.Nodes.JsonNode.DeepEquals(System.Text.Json.Nodes.JsonNode.Parse(left), System.Text.Json.Nodes.JsonNode.Parse(right));
    }

    private static ScenarioSnapshotV1 CreateSnapshot(MonthImportResult report, ImportBatch batch)
    {
        var snapshot = new ScenarioSnapshotV1
        {
            PeriodKind = PeriodKind.Base, OreAmountMode = OreAmountMode.KgPerTHm,
            Baseline = VariantSnapshots.Clone(report.BasePeriod), UserComment = report.UserComment,
            Source = new SnapshotSourceV1 { Kind = "import", SourceId = SourceId, BatchId = batch.BatchId.ToString(),
                Period = report.Period, DatePrecision = report.DatePrecision, TemplateVersion = report.TemplateVersion,
                FileName = batch.FileName, FileSha256 = batch.FileSha256, Description = "ДП-1 ММК: исходный месячный технический отчёт." }
        };
        if (report.ExtensionData is { Count: > 0 })
            snapshot.ExtensionData = new() { ["importedReportExtensions"] = JsonSerializer.SerializeToElement(report.ExtensionData) };
        if (report.Corrections is { Count: > 0 })
        {
            snapshot.ExtensionData ??= [];
            snapshot.ExtensionData["importCorrections"] = JsonSerializer.SerializeToElement(report.Corrections);
        }
        foreach (var field in report.CellSources)
        {
            // Control totals/alternate readings belong to the immutable report,
            // not to absent physical fields of PeriodData.
            if (field.Field.StartsWith("Reference.", StringComparison.Ordinal)) continue;
            var sourceOnly = field.Field.EndsWith(".Composition.ZnO", StringComparison.Ordinal);
            var correction = ImportCorrections.FindForPath(report, field.Field);
            var value = ImportedValue(report.BasePeriod, field);
            if (sourceOnly && correction is not null) value = correction.Value;
            else if (sourceOnly)
            {
                var raw = field.Cells.FirstOrDefault(c => c.Status == "number")?.RawValue;
                if (double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var number) && double.IsFinite(number))
                    value = number;
                else continue; // Legacy JSON may contain elemental Zn without the original ZnO reading.
            }
            var origin = correction is not null ? ValueOrigin.UserInput : value is null ? ValueOrigin.Missing : field.Origin == "assumption" ? ValueOrigin.Assumed
                : field.Cells.Any(c => c.Status == "legacyCacheStatusUnavailable") ? ValueOrigin.LegacyUnknown
                : field.Origin == "derived" ? ValueOrigin.Derived : ValueOrigin.Measured;
            snapshot.Values.Add(new ValueProvenanceV1 { Path = (sourceOnly ? "sourceValues." : "baseline.") + field.Field,
                Value = value, Origin = origin,
                Reason = correction is not null ? correction.Reason
                    : field.RuleId ?? string.Join("; ", field.Cells.Select(c => $"{c.Sheet}!{c.Address}")) });
        }
        // A supplied correction can fill a JSON value with no historical cell address.
        foreach (var correction in report.Corrections ?? [])
        {
            var path = correction.RowId is null ? correction.Field
                : $"{(correction.RowId.Contains(".ore.", StringComparison.Ordinal) ? "IronOreMaterials" : "Fluxes")}[{correction.RowId}].{correction.Field}";
            var oxide = path.EndsWith(".Composition.ZnO", StringComparison.Ordinal);
            Add(oxide ? "sourceValues." + path : "baseline." + path, correction.Value);
            if (oxide) Add("baseline." + path[..^3] + "Zn", correction.Value * 65.38 / (65.38 + 15.999));
            void Add(string target, double value)
            {
                if (!snapshot.Values.Any(v => v.Path == target))
                    snapshot.Values.Add(new ValueProvenanceV1 { Path = target, Value = value,
                        Origin = ValueOrigin.UserInput, Reason = correction.Reason });
            }
        }
        return snapshot;
    }

    private static double? ImportedValue(PeriodDataV1 period, FieldSource source)
    {
        object current = period;
        var path = source.Field;
        if (source.RowId is { } rowId)
        {
            current = period.IronOreMaterials.Concat(period.Fluxes).Single(x => x.RowId == rowId);
            path = path[(path.IndexOf(']') + 2)..];
        }
        if (path.StartsWith("Reference.", StringComparison.Ordinal)) return null;
        foreach (var part in path.Split('.'))
        {
            var property = current.GetType().GetProperty(part);
            if (property is null) return null; // Original ZnO is traced, not a second editable composition value.
            var value = property.GetValue(current);
            if (value is double number) return number;
            if (value is null) return null;
            current = value;
        }
        return null;
    }

    private static ImportRequestException Failure(int status, string code, string message, IReadOnlyList<ImportError>? errors = null)
        => new(status, code, message, errors);
}
