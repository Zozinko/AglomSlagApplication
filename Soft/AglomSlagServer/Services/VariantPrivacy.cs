using System.Text.Json.Nodes;
using AglomSlagServer.Auth;
using DBStructure.DbContexts;
using DBStructure.Entities.SlagMode;
using Microsoft.EntityFrameworkCore;
using SlagModeSolver.DTOs.Periods;

namespace AglomGraphQL.Api.Services;

// Redact response copies only. Stored historical inputs/results remain exact, and
// the physical input hash does not depend on identity/source metadata.
internal static class VariantPrivacy
{
    public static IEnumerable<int> LinkedIds(CalcVariant row) =>
        ParentId(row.ParentId).Concat(SnapshotIds(row.SnapshotJson)).Concat(CalculationIds(row.CalculationJson));

    public static IEnumerable<int> LinkedIds(VariantHistory row) =>
        ParentId(Number((JsonNode.Parse(row.MetadataJson) as JsonObject)?["ParentId"]))
            .Concat(SnapshotIds(row.SnapshotJson)).Concat(CalculationIds(row.CalculationJson));

    public static async Task<HashSet<int>> VisibleIds(SlagModeContext context, CurrentActor actor, IEnumerable<int> ids)
    {
        var keys = ids.Distinct().ToArray();
        return (await context.CalcVariants.AsNoTracking()
            .Where(x => keys.Contains(x.VariantId) && (actor.Admin || x.UserId == actor.UserId))
            .Select(x => x.VariantId).ToListAsync()).ToHashSet();
    }

    public static string RedactMetadata(string json, HashSet<int> visible)
    {
        if (JsonNode.Parse(json) is not JsonObject root) return json;
        var parent = root["ParentId"];
        if (parent is null || Number(parent) is { } id && visible.Contains(id)) return json;
        root["ParentId"] = null;
        return root.ToJsonString();
    }

    public static string? RedactSnapshot(string? json, HashSet<int> visible)
    {
        if (json is null || JsonNode.Parse(json) is not JsonObject root) return json;
        return RedactSource(root["source"] as JsonObject, visible) ? root.ToJsonString() : json;
    }

    public static CalculationSnapshotV1? RedactCalculation(CalculationSnapshotV1? calculation, HashSet<int> visible)
    {
        if (calculation is null) return null;
        if (JsonNode.Parse(calculation.ResultJson) is not JsonObject result) return calculation;
        if (RedactSource((result["inputSnapshot"] as JsonObject)?["source"] as JsonObject, visible))
            calculation.ResultJson = result.ToJsonString();
        return calculation;
    }

    private static bool RedactSource(JsonObject? source, HashSet<int> visible)
    {
        if (source is null) return false;
        var changed = false;
        foreach (var (key, revision) in new[] { ("sourceVariantId", "sourceRevision"), ("comparisonBaseVariantId", "comparisonBaseRevision") })
        {
            var value = source[key];
            if (Number(value) is { } id && visible.Contains(id)) continue;
            if (value != null) { source[key] = null; changed = true; }
            if (source[revision] != null) { source[revision] = null; changed = true; }
        }
        return changed;
    }

    private static IEnumerable<int> SnapshotIds(string? json) => json is null ? [] :
        SourceIds((JsonNode.Parse(json) as JsonObject)?["source"] as JsonObject);

    private static IEnumerable<int> CalculationIds(string? json)
    {
        if (json is null || JsonNode.Parse(json) is not JsonObject wrapper || wrapper["resultJson"]?.GetValue<string>() is not { } resultJson)
            return [];
        return SourceIds(((JsonNode.Parse(resultJson) as JsonObject)?["inputSnapshot"] as JsonObject)?["source"] as JsonObject);
    }

    private static IEnumerable<int> SourceIds(JsonObject? source) =>
        ParentId(Number(source?["sourceVariantId"])).Concat(ParentId(Number(source?["comparisonBaseVariantId"])));
    private static IEnumerable<int> ParentId(int? value) => value.HasValue ? [value.Value] : [];
    private static int? Number(JsonNode? value) => value is JsonValue scalar && scalar.TryGetValue<int>(out var number) ? number : null;
}
