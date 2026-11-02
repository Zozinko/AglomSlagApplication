using System.Text.Json;
using System.Text.Json.Nodes;
using AglomGraphQL.Api.Services;
using AglomSlagServer.Auth;
using AglomSlagServer.Errors;
using DBStructure.DbContexts;
using DBStructure.Entities.SlagMode;
using Microsoft.EntityFrameworkCore;
using SlagModeSolver.DTOs.Periods;

namespace AglomSlagServer.Scenarios;

public sealed record ScenarioImportRequest(int BfId, JsonElement Document);
public sealed record ScenarioImportedPair(int BaselineId, int? ProjectId);
public sealed record ScenarioImportReceipt(IReadOnlyList<ScenarioImportedPair> Pairs);

public sealed class ScenarioImportService(IDbContextFactory<SlagModeContext> factory, CurrentActor actor)
{
    public async Task<ScenarioImportReceipt> ImportAsync(ScenarioImportRequest request, CancellationToken ct)
    {
        var owner = actor.UserId;
        var doc = request.Document;
        CheckKeys(doc);
        if (doc.ValueKind != JsonValueKind.Object || !doc.TryGetProperty("format", out var format) || format.ValueKind != JsonValueKind.String || format.GetString() != "aglom-scenario-set" ||
            !doc.TryGetProperty("version", out var version) || version.ValueKind != JsonValueKind.Number || !version.TryGetInt32(out var v) || v != 1 ||
            !doc.TryGetProperty("pairs", out var pairs) || pairs.ValueKind != JsonValueKind.Array)
            throw Invalid("Требуется aglom-scenario-set version=1 с массивом pairs.");
        if (pairs.GetArrayLength() > 100) throw Invalid("В одном файле допускается до 100 пар.");
        var pending = new List<(JsonElement Metadata, ScenarioSnapshotV1 Snapshot, CalculationSnapshotV1? Calculation, DateTime Date, string Name)>();
        foreach (var pair in pairs.EnumerateArray())
        {
            if (pair.ValueKind != JsonValueKind.Object || !pair.TryGetProperty("variant", out var data) || data.ValueKind != JsonValueKind.Object ||
                !data.TryGetProperty("snapshotJson", out var raw) || raw.ValueKind != JsonValueKind.String)
                throw Invalid("Каждая пара требует variant.snapshotJson.");
            var rawJson = raw.GetString()!;
            using (var parsed = JsonDocument.Parse(rawJson)) CheckKeys(parsed.RootElement);
            var snapshot = VariantSnapshots.Read(rawJson);
            VariantSnapshots.Validate(snapshot);
            var name = data.TryGetProperty("variantName", out var n) && n.ValueKind == JsonValueKind.String ? n.GetString() : null;
            if (string.IsNullOrWhiteSpace(name) || name.Length > 200) throw Invalid("Имя варианта обязательно, до 200 символов.");
            if (!data.TryGetProperty("calcDate", out var dateValue) || dateValue.ValueKind != JsonValueKind.String || !dateValue.TryGetDateTime(out var date) || date.Kind != DateTimeKind.Utc)
                throw Invalid("calcDate должен содержать дату UTC с Z.");
            CalculationSnapshotV1? calculation = null;
            if (data.TryGetProperty("calculation", out var c) && c.ValueKind != JsonValueKind.Null)
            {
                calculation = c.Deserialize<CalculationSnapshotV1>(VariantSnapshots.Json) ?? throw Invalid("Некорректный результат.");
                if (string.IsNullOrWhiteSpace(calculation.ResultJson) || string.IsNullOrWhiteSpace(calculation.ModelVersion) || string.IsNullOrWhiteSpace(calculation.InputHash))
                    throw Invalid("Результат требует resultJson, modelVersion и inputHash.");
                using (var result = JsonDocument.Parse(calculation.ResultJson)) CheckKeys(result.RootElement);
                // Validate the exact supplied canonical result; this never runs the model.
                VariantCalculations.ForSave(snapshot, calculation);
            }
            pending.Add((data.Clone(), snapshot, calculation, date, name!));
        }
        await using var db = await factory.CreateDbContextAsync(ct);
        var furnace = await db.BlastFurnaces.SingleOrDefaultAsync(x => x.BfId == request.BfId, ct)
            ?? throw new ApiException(PublicErrorCodes.ReferenceNotFound, "Печь не найдена.");
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var restored = new List<(CalcVariant Base, CalcVariant? Project)>();
        var documentMetadata = JsonNode.Parse(doc.GetRawText())!.AsObject();
        documentMetadata.Remove("pairs");
        foreach (var item in pending)
        {
            var snapshot = item.Snapshot;
            // Historical identities are data, never references or authority in this database.
            var origin = new JsonObject
            {
                ["identity"] = JsonNode.Parse(item.Metadata.GetRawText()) is JsonObject metadata ? Identity(metadata) : null,
                ["source"] = JsonNode.Parse(JsonSerializer.Serialize(snapshot.Source, VariantSnapshots.Json)),
                ["document"] = documentMetadata.DeepClone()
            };
            snapshot.Source.Kind = "portable";
            snapshot.Source.SourceVariantId = null;
            snapshot.Source.SourceRevision = null;
            snapshot.Source.ComparisonBaseVariantId = null;
            snapshot.Source.ComparisonBaseRevision = null;
            snapshot.Source.BatchId = null;
            snapshot.Source.ExtensionData ??= new();
            snapshot.Source.ExtensionData["portableOrigin"] = JsonSerializer.SerializeToElement(origin);
            var baseline = VariantSnapshots.Clone(snapshot);
            baseline.PeriodKind = PeriodKind.Base;
            baseline.OreAmountMode = OreAmountMode.KgPerTHm;
            baseline.ProjectInputs = null;
            VariantSnapshots.Validate(baseline);
            CalcVariant New(string name, ScenarioSnapshotV1 input) => new()
            {
                UserId = owner, BfId = request.BfId, BlastFurnace = furnace, CalcDate = item.Date,
                SaveTime = DateTime.UtcNow, VariantName = name, IsImport = false, Revision = 1,
                SnapshotJson = VariantSnapshots.Serialize(input), ComponentVariants = []
            };
            var baseVariant = New(snapshot.PeriodKind == PeriodKind.Base ? item.Name : (item.Name.Length > 185 ? item.Name[..185] : item.Name) + " — база", baseline);
            VariantSnapshots.ProjectLegacyColumns(baseVariant, baseline);
            CalcVariant? project = null;
            if (snapshot.PeriodKind == PeriodKind.Project)
            {
                project = New(item.Name, snapshot);
                VariantSnapshots.ProjectLegacyColumns(project, snapshot);
                project.CalculationJson = VariantCalculations.ForSave(snapshot, item.Calculation);
            }
            else baseVariant.CalculationJson = VariantCalculations.ForSave(baseline, item.Calculation);
            db.CalcVariants.Add(baseVariant);
            restored.Add((baseVariant, project));
        }
        // First obtain database identities for the new bases. They remain inside
        // this transaction and roll back if any subsequent project insert fails.
        await db.SaveChangesAsync(ct);
        foreach (var pair in restored)
        {
            if (pair.Project is not { } project) continue;
            var input = VariantSnapshots.Read(project.SnapshotJson!);
            input.Source.SourceVariantId = pair.Base.VariantId;
            input.Source.SourceRevision = pair.Base.Revision;
            input.Source.ComparisonBaseVariantId = pair.Base.VariantId;
            input.Source.ComparisonBaseRevision = pair.Base.Revision;
            project.ParentId = pair.Base.VariantId;
            project.SnapshotJson = VariantSnapshots.Serialize(input);
            db.CalcVariants.Add(project);
        }
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return new(restored.Select(x => new ScenarioImportedPair(x.Base.VariantId, x.Project?.VariantId)).ToList());
    }

    private static JsonObject Identity(JsonObject metadata)
    {
        var identity = new JsonObject();
        foreach (var key in new[] { "variantId", "revision", "userId", "bfId", "parentId", "isImport", "saveTime" })
            if (metadata[key] is { } value) identity[key] = value.DeepClone();
        return identity;
    }
    private static ApiException Invalid(string message) => new(PublicErrorCodes.ValidationFailed, message);
    private static void CheckKeys(JsonElement node)
    {
        if (node.ValueKind == JsonValueKind.Object)
        {
            var keys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var p in node.EnumerateObject())
            {
                if (!keys.Add(p.Name)) throw Invalid("JSON содержит повторяющиеся поля.");
                CheckKeys(p.Value);
            }
        }
        else if (node.ValueKind == JsonValueKind.Array) foreach (var item in node.EnumerateArray()) CheckKeys(item);
    }
}
