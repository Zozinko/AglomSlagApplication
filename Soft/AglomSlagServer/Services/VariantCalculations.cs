using System.Text.Json;
using System.Text.Json.Nodes;
using AglomSlagServer.Errors;
using SlagModeSolver;
using SlagModeSolver.DTOs.Periods;

namespace AglomGraphQL.Api.Services;

internal static class VariantCalculations
{
    public static CalculationSnapshotV1? Read(string? json) => json is null ? null :
        JsonSerializer.Deserialize<CalculationSnapshotV1>(json, VariantSnapshots.Json);

    public static string? ForSave(ScenarioSnapshotV1? snapshot, CalculationSnapshotV1? incoming, string? previousJson = null)
    {
        if (incoming != null)
        {
            if (snapshot is null) throw VariantSnapshots.Error("Результат полного расчёта требует полного snapshot входных данных.");
            try
            {
                ReferencePeriodCalculator.ValidateCalculation(snapshot, incoming.ModelVersion, incoming.InputHash, incoming.ResultJson);
            }
            catch (ReferenceCalculationException exception)
            {
                throw new ApiException(exception.Code, exception.Message);
            }
            return JsonSerializer.Serialize(incoming, VariantSnapshots.Json);
        }
        if (snapshot is null || previousJson is null) return null;
        var previous = Read(previousJson);
        // A result belongs to its exact physical input and model version. Metadata
        // edits can retain it; changed physics clears it without a hidden recalculation.
        return previous?.ModelVersion == ReferencePeriodCalculator.ModelVersion &&
            previous.InputHash == ReferencePeriodCalculator.ComputeInputHash(snapshot) ? previousJson : null;
    }

    public static string? ForCopy(ScenarioSnapshotV1 snapshot, CalculationSnapshotV1? incoming, string? previousJson)
    {
        var calculation = Read(ForSave(snapshot, incoming, previousJson));
        if (calculation is null) return null;

        // The physical hash ignores provenance. Keep the calculation's input
        // and numeric results, and use the server-built source and audit.
        var result = JsonNode.Parse(calculation.ResultJson)!.AsObject();
        var inputs = result.Last(x => x.Key.Equals("inputSnapshot", StringComparison.OrdinalIgnoreCase)).Value!.AsObject();
        ReplaceProperty(inputs, "source", JsonSerializer.SerializeToNode(snapshot.Source, JsonSerializerOptions.Web));
        ReplaceProperty(inputs, "values", JsonSerializer.SerializeToNode(snapshot.Values, JsonSerializerOptions.Web));
        ReplaceProperty(result, "inputSnapshot", inputs);
        calculation.ResultJson = result.ToJsonString();
        return JsonSerializer.Serialize(calculation, VariantSnapshots.Json);
    }

    private static void ReplaceProperty(JsonObject owner, string name, JsonNode? value)
    {
        var aliases = owner.Select(x => x.Key).Where(x => x.Equals(name, StringComparison.OrdinalIgnoreCase)).ToArray();
        foreach (var alias in aliases) owner.Remove(alias);
        owner[name] = value;
    }
}
