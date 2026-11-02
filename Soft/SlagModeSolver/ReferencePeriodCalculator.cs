using System.Collections;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using SlagModeSolver.DTOs.Periods;
using Core = SlagModeSolver.ReferenceModel;

namespace SlagModeSolver;
public sealed class ReferenceCalculationException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

public static partial class ReferencePeriodCalculator
{
    public const string ModelVersion = "lavrov-core-1.26.09.03-r1";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static T Clone<T>(T value) => JsonSerializer.Deserialize<T>(JsonSerializer.Serialize(value, Json), Json)!;
    private static ReferenceCalculationException Invalid(string message) => new("VALIDATION_FAILED", message);
    public static ReferenceCalculationResultV1 Calculate(ScenarioSnapshotV1 snapshot)
    {
        if (snapshot is null)
            throw Invalid("Снимок расчёта обязателен.");
        var hash = ComputeInputHash(snapshot);
        ScenarioSnapshotV1 input;
        try
        {
            input = Clone(snapshot);
        }
        catch (JsonException)
        {
            throw Invalid("Снимок содержит неподдерживаемые числовые данные.");
        }

        var diagnostics = new List<CalculationDiagnosticV1>();
        var map = new InputMapper(diagnostics);
        var(b, p, coefficients, limits) = map.Map(input);
        try
        {
            var baseResult = Core.LegacyPeriodCalculator.CalculateBase(b, limits, new(diagnostics, "baseline"));
            var projectResult = p is null ? null : Core.LegacyPeriodCalculator.CalculateProject(b, p, coefficients, limits, baseResult, new(diagnostics, "project"));
            var baseOutput = Output(baseResult);
            var projectOutput = projectResult is null ? null : Output(projectResult);
            var calculated = p is null ? null : CalculatedPeriod(input, p);
            diagnostics.Add(new("Info", "REFERENCE_PHASE_CHECK_UNAVAILABLE", "slag", "В принятом эталоне нет отдельной проверки liquidus/solidus. T25 — условный показатель вязкости; новый фазовый запрет не применяется."));
            var result = new ReferenceCalculationResultV1
            {
                ModelVersion = ModelVersion,
                InputHash = hash,
                InputSnapshot = input,
                Base = baseOutput,
                Project = projectOutput,
                CalculatedProject = calculated,
                CalculatedProjectHotMetalFe = p?.HotMetal.Fe,
                Deltas = projectOutput is null || p is null ? [] : Deltas(b, p, baseOutput, projectOutput),
                Diagnostics = diagnostics.Distinct().ToList()
            };
            Finite(result.Base);
            if (result.Project is not null)
                Finite(result.Project);
            if (result.CalculatedProject is not null)
                Finite(result.CalculatedProject);
            foreach (var delta in result.Deltas)
                Finite(delta);
            result.ResultJson = SerializeResult(result);
            return result;
        }
        catch (ReferenceCalculationException)
        {
            throw;
        }
        catch (Exception ex)when (ex is InvalidOperationException or ArgumentException or ArithmeticException)
        {
            throw new ReferenceCalculationException("CALCULATION_FAILED", "Эталонная модель не получила конечный результат для заданных параметров.");
        }
    }

    // Explicit server serialization contract for REF-08/UI. Do not reconstruct
    // this JSON from GraphQL field names/enums; use the returned ResultJson.
    private static string SerializeResult(ReferenceCalculationResultV1 r) => JsonSerializer.Serialize(new { r.ModelVersion, r.InputHash, r.InputSnapshot, r.Base, r.Project, r.CalculatedProject, r.CalculatedProjectHotMetalFe, r.Deltas, r.Diagnostics }, Json);
    private static PeriodDataV1 CalculatedPeriod(ScenarioSnapshotV1 snapshot, Core.PeriodData value)
    {
        var result = Clone(snapshot.Baseline);
        var project = snapshot.ProjectInputs!;
        result.Name = value.Name;
        result.DustKgPerTHm = project.DustKgPerTHm;
        result.HotMetalTemperatureC = project.HotMetalTemperatureC;
        result.ProductivityTDay = value.ProductivityTDay;
        result.Blast = new()
        {
            PressureAti = project.Blast.PressureAti,
            TemperatureC = project.Blast.TemperatureC,
            HumidityGm3 = project.Blast.HumidityGm3,
            OxygenPct = project.Blast.OxygenPct,
            NaturalGasM3PerTHm = project.Blast.NaturalGasM3PerTHm,
            FlowM3Min = value.Blast.FlowM3Min,
            ExtensionData = Clone(project.Blast.ExtensionData)
        };
        result.TopGas = CloneAs<TopGasCompositionV1>(value.TopGas);
        result.HotMetal = new()
        {
            Si = project.HotMetal.Si,
            Mn = project.HotMetal.Mn,
            C = project.HotMetal.C,
            P = project.HotMetal.P,
            Ti = value.HotMetal.Ti,
            Cr = project.HotMetal.Cr,
            S = value.HotMetal.S,
            ExtensionData = Clone(project.HotMetal.ExtensionData)
        };
        result.Coke = new()
        {
            RateKgPerTHm = value.Coke.RateKgPerTHm,
            AshPct = project.Coke.AshPct,
            SulfurPct = project.Coke.SulfurPct,
            VolatilesPct = project.Coke.VolatilesPct,
            DurabilityM25 = project.Coke.DurabilityM25,
            AbrasionM10 = project.Coke.AbrasionM10,
            HotStrength = project.Coke.HotStrength,
            Reactivity = project.Coke.Reactivity,
            FractionOver80 = project.Coke.FractionOver80,
            AshComposition = Clone(project.Coke.AshComposition),
            ExtensionData = Clone(project.Coke.ExtensionData)
        };
        result.Slag = CloneAs<SlagCompositionV1>(value.Slag);
        result.IronOreMaterials = Clone(project.IronOreMaterials);
        result.Fluxes = Clone(project.Fluxes);
        return result;
    }

    // The hash describes physical inputs/settings, never identity, source metadata,
    // comments, provenance, extension JSON or a previous calculation result.
    public static string ComputeInputHash(ScenarioSnapshotV1 snapshot)
    {
        if (snapshot is null)
            throw Invalid("Снимок расчёта обязателен.");
        var data = new SortedDictionary<string, object?>(StringComparer.Ordinal)
        {
            ["modelVersion"] = ModelVersion,
            ["periodKind"] = snapshot.PeriodKind.ToString(),
            ["oreAmountMode"] = snapshot.OreAmountMode.ToString(),
            ["baseline"] = Physical(snapshot.Baseline),
            ["projectInputs"] = snapshot.PeriodKind == PeriodKind.Project ? Physical(snapshot.ProjectInputs) : null,
            ["coefficients"] = Physical(snapshot.Coefficients),
            ["limits"] = Physical(snapshot.Limits)
        };
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(data, Json))));
    }

    public static void ValidateCalculation(ScenarioSnapshotV1 snapshot, string modelVersion, string inputHash, string resultJson)
    {
        if (modelVersion != ModelVersion || inputHash != ComputeInputHash(snapshot))
            throw Invalid("Сохранённый расчёт не соответствует версии модели или текущим физическим входам.");
        ReferenceCalculationResultV1 result;
        try
        {
            result = JsonSerializer.Deserialize<ReferenceCalculationResultV1>(resultJson, Json) ?? throw new JsonException();
        }
        catch (Exception ex)when (ex is JsonException or ArgumentException)
        {
            throw Invalid("Повреждён JSON расчётного результата.");
        }

        if (result.ModelVersion != modelVersion || result.InputHash != inputHash || result.InputSnapshot is null || ComputeInputHash(result.InputSnapshot) != inputHash || result.Base?.Balance is null || result.Base.FinalSlag is null || result.Base.PrimarySlag is null || result.Deltas is null || result.Diagnostics is null || (snapshot.PeriodKind == PeriodKind.Project && (result.Project?.Balance is null || result.Project.FinalSlag is null || result.Project.PrimarySlag is null || result.CalculatedProject is null)))
            throw Invalid("JSON расчёта не соответствует его заголовку или исходным параметрам.");
        Finite(result.Base);
        if (result.Project is not null)
            Finite(result.Project);
        if (result.CalculatedProject is not null)
            Finite(result.CalculatedProject);
        foreach (var delta in result.Deltas)
            Finite(delta);
    }

    private static object? Physical(object? value)
    {
        if (value is null || value is string)
            return value;
        if (value is double number)
        {
            if (!double.IsFinite(number))
                throw Invalid("Физические входы должны быть конечными числами.");
            return number == 0 ? 0.0 : number;
        }

        if (value.GetType().IsValueType)
            return value;
        if (value is IEnumerable<FactorCoefficientV1> coefficients)
        {
            if (coefficients.Any(x => x is null || string.IsNullOrWhiteSpace(x.Key)))
                throw Invalid("Коэффициенты требуют непустого ключа.");
            return coefficients.OrderBy(x => x.Key, StringComparer.OrdinalIgnoreCase).Select(x => new { key = x.Key.ToUpperInvariant(), value = Physical(x.Value) }).ToArray();
        }

        if (value is IEnumerable sequence)
            return sequence.Cast<object?>().Select(Physical).ToArray();
        var output = new SortedDictionary<string, object?>(StringComparer.Ordinal);
        foreach (var property in value.GetType().GetProperties())
        {
            if (property.Name is "ExtensionData" or "RowId" or "ComponentGuideId" or "Version")
                continue;
            if (property.Name == "Name" && value is PeriodDataV1)
                continue;
            output[property.Name] = Physical(property.GetValue(value));
        }

        return output;
    }

    private static void Finite(object value)
    {
        if (value is double number)
        {
            if (!double.IsFinite(number))
                throw new ReferenceCalculationException("CALCULATION_FAILED", "Эталонная модель вернула нечисловой или бесконечный результат.");
            return;
        }

        if (value is string || value.GetType().IsValueType)
            return;
        if (value is IEnumerable items)
        {
            foreach (var child in items)
                if (child is not null)
                    Finite(child);
            return;
        }

        foreach (var property in value.GetType().GetProperties().Where(x => x.Name != "ExtensionData"))
            if (property.GetValue(value)is { } child)
                Finite(child);
    }

    private static T CloneAs<T>(object value) => JsonSerializer.Deserialize<T>(JsonSerializer.Serialize(value, Json), Json)!;
    private static PeriodCalculationResultV1 Output(Core.PeriodCalculationResult value)
    {
        var output = CloneAs<PeriodCalculationResultV1>(value);
        return output with
        {
            FinalSlag = output.FinalSlag with
            {
                Polytherm = value.FinalSlag.Polytherm.Select(p => new PolythermPointV1(p.T, p.Eta)).ToList()
            },
            PrimarySlag = output.PrimarySlag with
            {
                Polytherm = value.PrimarySlag.Polytherm.Select(p => new PolythermPointV1(p.T, p.Eta)).ToList()
            }
        };
    }

    private static List<PeriodDeltaV1> Deltas(Core.PeriodData b, Core.PeriodData p, PeriodCalculationResultV1 br, PeriodCalculationResultV1 pr)
    {
        var result = new List<PeriodDeltaV1>();
        void Add(string path, string unit, double x, double y) => result.Add(new(path, unit, x, y, y - x));
        Add("cokeRate", "kg/t hot metal", b.Coke.RateKgPerTHm, p.Coke.RateKgPerTHm);
        Add("productivity", "t/day", b.ProductivityTDay, p.ProductivityTDay);
        Add("blastFlow", "m3/min", b.Blast.FlowM3Min, p.Blast.FlowM3Min);
        Add("topGas.CO", "%", b.TopGas.CO, p.TopGas.CO);
        Add("topGas.CO2", "%", b.TopGas.CO2, p.TopGas.CO2);
        Add("topGas.H2", "%", b.TopGas.H2, p.TopGas.H2);
        Add("hotMetal.S", "%", b.HotMetal.S, p.HotMetal.S);
        void Fields(string prefix, object left, object right, Func<string, string> unit)
        {
            foreach (var property in left.GetType().GetProperties().Where(x => x.PropertyType == typeof(double)))
                Add(prefix + "." + property.Name, unit(property.Name), (double)property.GetValue(left)!, (double)property.GetValue(right)!);
        }

        Fields("balance", br.Balance, pr.Balance, name => name is "OreRate" or "SlagMass" or "SulfurInputKgPerTHm" ? "kg/t hot metal" : "1");
        Fields("finalSlag", br.FinalSlag, pr.FinalSlag, name => name switch
        {
            "TempAt7Poise" or "TempAt25Poise" or "SlagTemperature" => "C",
            "Eta1400" or "Eta1450" or "Eta1500" or "EtaAtSlagTemperature" or "Gradient1400To1500" => "poise",
            "ViscosityGradient" => "poise/C",
            "PolythermB" => "1/C",
            "Pco" => "atm",
            _ => "1"
        });
        Fields("primarySlag", br.PrimarySlag, pr.PrimarySlag, name => name switch
        {
            "CohesiveZoneHeight" => "m",
            "DirectReductionDegree" => "1",
            "ViscosityAtStart" or "ViscosityAtLowerBoundary" => "poise",
            _ => "C"
        });
        void Composition(string prefix, ChemicalCompositionV1 left, ChemicalCompositionV1 right)
        {
            foreach (var property in typeof(ChemicalCompositionV1).GetProperties().Where(x => x.PropertyType == typeof(double? )))
                if (property.GetValue(left)is double x && property.GetValue(right)is double y)
                    Add(prefix + "." + property.Name, "%", x, y);
        }

        void Slag(string prefix, SlagCompositionV1 left, SlagCompositionV1 right)
        {
            foreach (var property in typeof(SlagCompositionV1).GetProperties().Where(x => x.PropertyType == typeof(double? )))
                if (property.GetValue(left)is double x && property.GetValue(right)is double y)
                    Add(prefix + "." + property.Name, "%", x, y);
        }

        Composition("weightedOre", br.Balance.WeightedOreComposition, pr.Balance.WeightedOreComposition);
        Slag("effectiveSlag", br.EffectiveSlag, pr.EffectiveSlag);
        Slag("balance.slag", br.Balance.Slag, pr.Balance.Slag);
        Slag("primarySlag.startComposition", br.PrimarySlag.StartComposition, pr.PrimarySlag.StartComposition);
        Slag("primarySlag.lowerComposition", br.PrimarySlag.LowerComposition, pr.PrimarySlag.LowerComposition);
        return result;
    }
}
