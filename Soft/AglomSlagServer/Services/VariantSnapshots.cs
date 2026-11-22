using System.Collections;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using AglomSlagServer.Errors;
using DBStructure.Entities.SlagMode;
using SlagModeSolver.DTOs.Periods;

namespace AglomGraphQL.Api.Services;

internal static class VariantSnapshots
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) }
    };

    public static string Serialize(ScenarioSnapshotV1 snapshot) => JsonSerializer.Serialize(snapshot, Json);
    public static ScenarioSnapshotV1 Read(string json) => JsonSerializer.Deserialize<ScenarioSnapshotV1>(json, Json)
        ?? throw Error("Снимок периода отсутствует.");
    public static T Clone<T>(T value) => JsonSerializer.Deserialize<T>(JsonSerializer.Serialize(value, Json), Json)!;
    public static ApiException Error(string message) => new(PublicErrorCodes.ValidationFailed, message);

    public static void Validate(ScenarioSnapshotV1 snapshot)
    {
        if (snapshot.SchemaVersion != 1) throw Error("Поддерживается только schemaVersion=1.");
        if (!Enum.IsDefined(snapshot.PeriodKind) || !Enum.IsDefined(snapshot.OreAmountMode)) throw Error("Неизвестный вид периода или единица расхода ЖРМ.");
        if (snapshot.Baseline is null || snapshot.Coefficients is null || snapshot.Limits is null || snapshot.Source is null || snapshot.Values is null)
            throw Error("Снимок должен содержать baseline, coefficients, limits, source и values.");
        if (snapshot.PeriodKind == PeriodKind.Base && (snapshot.ProjectInputs != null || snapshot.OreAmountMode != OreAmountMode.KgPerTHm))
            throw Error("База хранит ЖРМ в kgPerTHm и не содержит projectInputs.");
        if (snapshot.PeriodKind == PeriodKind.Project && (snapshot.ProjectInputs is null || snapshot.OreAmountMode != OreAmountMode.Fraction))
            throw Error("Проект должен содержать projectInputs и ЖРМ в fraction.");
        Walk(snapshot, "snapshot");
        Materials(snapshot.Baseline.IronOreMaterials, snapshot.Baseline.Fluxes, false);
        if (snapshot.ProjectInputs is { } project) Materials(project.IronOreMaterials, project.Fluxes, true);
        foreach (var coefficients in new[] { snapshot.Coefficients.Coke, snapshot.Coefficients.Productivity })
            if (coefficients.Any(x => string.IsNullOrWhiteSpace(x.Key)) || coefficients.Select(x => x.Key).Distinct(StringComparer.OrdinalIgnoreCase).Count() != coefficients.Count)
                throw Error("Ключи коэффициентов должны быть непустыми и уникальными.");
        foreach (var value in snapshot.Values)
            if (string.IsNullOrWhiteSpace(value.Path) || !Enum.IsDefined(value.Origin) || (value.Origin == ValueOrigin.Assumed && (value.Value is null || string.IsNullOrWhiteSpace(value.Reason))))
                throw Error("Происхождение значения требует пути, известного статуса, а допущение — значения и причины.");
    }

    private static void Materials(List<MaterialDataV1> ores, List<MaterialDataV1> fluxes, bool fractions)
    {
        if (ores is null || fluxes is null) throw Error("Списки ЖРМ и флюсов обязательны.");
        var rows = ores.Concat(fluxes).ToList();
        if (rows.Any(x => string.IsNullOrWhiteSpace(x.RowId) || string.IsNullOrWhiteSpace(x.Name)) || rows.Select(x => x.RowId).Distinct(StringComparer.Ordinal).Count() != rows.Count)
            throw Error("Материалы должны иметь имя и уникальный rowId в пределах периода.");
        if (fractions)
        {
            if (ores.Any(x => x.Amount is < 0 or > 1)) throw Error("Доля ЖРМ должна находиться в диапазоне 0..1.");
            if (ores.Count > 0 && ores.All(x => x.Amount.HasValue) && Math.Abs(ores.Sum(x => x.Amount!.Value) - 1) > 1e-6)
                throw Error("Сумма долей ЖРМ должна равняться 1 (допуск 1e-6); сохранение не нормирует доли.");
        }
    }

    private static void Walk(object value, string path)
    {
        if (value is string || value is JsonElement) return;
        if (value is IEnumerable list)
        {
            foreach (var child in list) { if (child is null) throw Error($"{path}: пустой элемент недопустим."); Walk(child, path); }
            return;
        }
        foreach (var p in value.GetType().GetProperties(BindingFlags.Public | BindingFlags.Instance))
        {
            if (p.Name == nameof(ExtensibleDataV1.ExtensionData)) continue;
            var item = p.GetValue(value);
            if (item is double number)
            {
                if (!double.IsFinite(number)) throw Error($"{path}.{p.Name}: требуется конечное число.");
                // Coefficients and provenance may contain signed values; physical inputs may not.
                if (p.Name != "Value" && number < 0) throw Error($"{path}.{p.Name}: отрицательное значение недопустимо.");
                var percent = value is ChemicalCompositionV1 or HotMetalCompositionV1 or ProjectHotMetalInputsV1 or SlagCompositionV1 or TopGasCompositionV1
                    || p.Name.EndsWith("Pct") || p.Name is "Reducibility" or "DurabilityM25" or "AbrasionM10" or "HotStrength" or "Reactivity" or "FractionOver80";
                if (percent && number > 100) throw Error($"{path}.{p.Name}: процент должен быть в диапазоне 0..100.");
            }
            else if (item != null && !p.PropertyType.IsValueType && item is not string) Walk(item, path + "." + p.Name);
            else if (item is null && !p.PropertyType.IsValueType && p.PropertyType != typeof(string) && p.Name != "ProjectInputs")
                throw Error($"{path}.{p.Name}: раздел обязателен.");
        }
    }

    // Imported unknown fields remain attached to the exact object where they occurred.
    public static void PreserveExtensions(object original, object updated)
    {
        if (original is ExtensibleDataV1 oldData && updated is ExtensibleDataV1 newData && oldData.ExtensionData != null)
        {
            newData.ExtensionData ??= [];
            foreach (var pair in oldData.ExtensionData) newData.ExtensionData.TryAdd(pair.Key, pair.Value.Clone());
        }
        if (original is IList oldList && updated is IList newList)
        {
            foreach (var child in newList)
            {
                object? oldChild = child is MaterialDataV1 material ? oldList.Cast<MaterialDataV1>().FirstOrDefault(x => x.RowId == material.RowId)
                    : child is FactorCoefficientV1 coefficient ? oldList.Cast<FactorCoefficientV1>().FirstOrDefault(x => x.Key == coefficient.Key)
                    : child is ValueProvenanceV1 provenance ? oldList.Cast<ValueProvenanceV1>().FirstOrDefault(x => x.Path == provenance.Path) : null;
                if (oldChild != null && child != null) PreserveExtensions(oldChild, child);
            }
            return;
        }
        foreach (var p in original.GetType().GetProperties())
        {
            if (p.Name == "ExtensionData" || p.PropertyType.IsValueType || p.PropertyType == typeof(string)) continue;
            var left = p.GetValue(original); var right = p.GetValue(updated);
            if (left != null && right != null) PreserveExtensions(left, right);
        }
    }

    public static void PreserveCopyProvenance(ScenarioSnapshotV1 original, ScenarioSnapshotV1 draft)
    {
        const string sourcePrefix = "sourceValues.";
        const string baselinePrefix = "baseline.";
        var pathComparer = StringComparer.OrdinalIgnoreCase;
        draft.Values.RemoveAll(x => x.Path.StartsWith(sourcePrefix, StringComparison.OrdinalIgnoreCase));
        var current = draft.Values.ToLookup(x => x.Path, pathComparer);
        var archived = original.Values.Where(x => x.Path.StartsWith(sourcePrefix, StringComparison.OrdinalIgnoreCase)).ToList();
        var archivedPaths = archived.Select(x => x.Path).ToHashSet(pathComparer);

        foreach (var value in original.Values)
        {
            if (value.Path.StartsWith(sourcePrefix, StringComparison.OrdinalIgnoreCase)) continue;
            if (!value.Path.StartsWith(baselinePrefix, StringComparison.OrdinalIgnoreCase))
            {
                if (!current.Contains(value.Path)) draft.Values.Add(value);
                continue;
            }
            if (current[value.Path].Any(x => x.Origin == value.Origin && x.Value == value.Value && x.Reason == value.Reason)) continue;

            // An edit can replace an active reading. Keep the original reading
            // under sourceValues, where later copies keep the earliest archive.
            var archivedPath = sourcePrefix + value.Path[baselinePrefix.Length..];
            if (archivedPaths.Add(archivedPath)) archived.Add(new ValueProvenanceV1
            {
                Path = archivedPath, Origin = value.Origin, Value = value.Value, Reason = value.Reason,
                ExtensionData = value.ExtensionData
            });
        }
        draft.Values.AddRange(archived);
    }

    public static void ProjectLegacyColumns(CalcVariant target, ScenarioSnapshotV1 snapshot)
    {
        var b = snapshot.Baseline; var project = snapshot.ProjectInputs;
        // Project outputs remain unavailable until an explicit calculation; never label baseline outputs as predictions.
        var coke = project?.Coke; var metal = project?.HotMetal; var ash = coke?.AshComposition ?? b.Coke.AshComposition;
        target.CokeConsumption = project == null ? F(b.Coke.RateKgPerTHm) : null;
        target.CokeSContent = F(coke?.SulfurPct ?? (project == null ? b.Coke.SulfurPct : null));
        target.CokeAshAmount = F(coke?.AshPct ?? (project == null ? b.Coke.AshPct : null));
        target.CokeAshCaOContent = F(ash.CaO); target.CokeAshSiO2Content = F(ash.SiO2); target.CokeAshAl2O3Content = F(ash.Al2O3); target.CokeAshMgOContent = F(ash.MgO);
        target.SlagSContent = project == null ? F(b.Slag.S) : null;
        target.SlagCaOContent = project == null ? F(b.Slag.CaO) : null; target.SlagSiO2Content = project == null ? F(b.Slag.SiO2) : null;
        target.SlagTiO2Content = project == null ? F(b.Slag.TiO2) : null; target.SlagAl2O3Content = project == null ? F(b.Slag.Al2O3) : null; target.SlagMgOContent = project == null ? F(b.Slag.MgO) : null;
        target.CiTemperature = F(project == null ? b.HotMetalTemperatureC : project.HotMetalTemperatureC);
        target.CiSiContent = F(project == null ? b.HotMetal.Si : metal!.Si); target.CiSContent = project == null ? F(b.HotMetal.S) : null;
        target.CiMnContent = F(project == null ? b.HotMetal.Mn : metal!.Mn); target.CiCContent = F(project == null ? b.HotMetal.C : metal!.C);
        target.CiTiContent = F(project == null ? b.HotMetal.Ti : metal!.Ti); target.CiCrContent = F(project == null ? b.HotMetal.Cr : metal!.Cr);
    }
    private static float? F(double? value) => value is null ? null : Math.Abs(value.Value) <= float.MaxValue ? (float)value.Value : null;
}
