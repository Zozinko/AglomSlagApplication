using SlagModeSolver.DTOs.Periods;
using Core = SlagModeSolver.ReferenceModel;

namespace SlagModeSolver;
public static partial class ReferencePeriodCalculator
{
    private sealed class InputMapper(List<CalculationDiagnosticV1> diagnostics)
    {
        private bool predictsProject;

        private void Rule(string path, string code, string message) => diagnostics.Add(new("Warning", code, path, message));
        private static double Number(double? value, string path, bool percent = false)
        {
            if (value is null)
                throw Invalid($"{path}: значение необходимо для эталонного расчёта.");
            if (!double.IsFinite(value.Value) || value < 0 || (percent && value > 100))
                throw Invalid($"{path}: требуется конечное {(percent ? "содержание 0..100 %" : "неотрицательное число")}.");
            return value.Value;
        }

        private double Unused(double? value, string path, bool percent = true)
        {
            if (value.HasValue)
                return Number(value, path, percent);
            Rule(path, "REFERENCE_UNUSED_FIELD_ZERO", "Поле не используется расчётными формулами; внутренний ноль воспроизводит структуру эталона, исходное неизвестное значение не изменено.");
            return 0;
        }

        private double Gas(double? value, string path, bool percent = false)
        {
            if (value.HasValue)
                return Number(value, path, percent);
            Rule(path, "REFERENCE_MISSING_GAS_ZERO", "Отсутствующий газ/расход передан эталону как 0 для его явного резервного пути восстановления; это допущение, не измерение.");
            return 0;
        }

        public (Core.PeriodData Base, Core.PeriodData? Project, Core.FactorCoefficients Coefficients, Core.DiagnosticLimits Limits) Map(ScenarioSnapshotV1 input)
        {
            if (input.SchemaVersion != 1 || !Enum.IsDefined(input.PeriodKind) || !Enum.IsDefined(input.OreAmountMode))
                throw Invalid("Неизвестная версия или вид периода.");
            if (input.Baseline is null || input.Coefficients is null || input.Limits is null)
                throw Invalid("Нужны baseline, coefficients и limits.");
            if (input.PeriodKind == PeriodKind.Base && (input.ProjectInputs is not null || input.OreAmountMode != OreAmountMode.KgPerTHm))
                throw Invalid("Базовый снимок содержит ЖРМ в kgPerTHm и не содержит проектных входов.");
            if (input.PeriodKind == PeriodKind.Project && (input.ProjectInputs is null || input.OreAmountMode != OreAmountMode.Fraction))
                throw Invalid("Проектный снимок требует projectInputs и ЖРМ в fraction.");
            predictsProject = input.PeriodKind == PeriodKind.Project;
            ValidatePhysicalNumbers(input.Baseline, "baseline");
            if (input.ProjectInputs is not null) ValidatePhysicalNumbers(input.ProjectInputs, "projectInputs");
            var coefficients = Coefficients(input.Coefficients);
            var limits = Limits(input.Limits);
            var x = input.Baseline;
            if (x.Blast is null || x.TopGas is null || x.HotMetal is null || x.Slag is null || x.Coke?.AshComposition is null)
                throw Invalid("В baseline отсутствует обязательный раздел.");
            var b = new Core.PeriodData
            {
                Name = x.Name,
                ProductivityTDay = Number(x.ProductivityTDay, "baseline.productivityTDay"),
                SlagRateKgPerTHm = x.SlagRateKgPerTHm is null ? 0 : Number(x.SlagRateKgPerTHm, "baseline.slagRateKgPerTHm"),
                DustKgPerTHm = Number(x.DustKgPerTHm, "baseline.dustKgPerTHm"),
                HotMetalTemperatureC = Temperature(x.HotMetalTemperatureC, "baseline.hotMetalTemperatureC"),
                Blast = Blast(x.Blast, coefficients),
                TopGas = new()
                {
                    CO = Gas(x.TopGas.CO, "baseline.topGas.CO", true),
                    CO2 = Gas(x.TopGas.CO2, "baseline.topGas.CO2", true),
                    H2 = Gas(x.TopGas.H2, "baseline.topGas.H2", true)
                },
                HotMetal = Metal(x.HotMetal),
                Slag = Slag(x.Slag),
                Coke = Coke(x.Coke, coefficients),
                IronOreMaterials = Materials(x.IronOreMaterials, "baseline.ironOreMaterials", false, coefficients),
                Fluxes = Materials(x.Fluxes, "baseline.fluxes", true, coefficients)
            };
            if (b.ProductivityTDay <= 0 || b.Coke.RateKgPerTHm <= 0)
                throw Invalid("Базе нужны положительные производительность и расход кокса.");
            var baseOreTotal = b.IronOreMaterials.Sum(m => m.Amount);
            if (!double.IsFinite(baseOreTotal) || baseOreTotal <= 0)
                throw Invalid("baseline.ironOreMaterials: суммарный расход должен быть конечным и положительным.");
            if (x.SlagRateKgPerTHm is null)
                Rule("baseline.slagRateKgPerTHm", "REFERENCE_UNUSED_FIELD_ZERO", "Фактический выход не входит в формулы этого Core; внутренний ноль только сохраняет начальное состояние проекта, измерение не придумано.");
            Core.PeriodData? p = null;
            if (input.ProjectInputs is { } y)
            {
                if (y.Blast is null || y.HotMetal is null || y.Coke?.AshComposition is null)
                    throw Invalid("В projectInputs отсутствует обязательный раздел.");
                p = Clone(b);
                p.Name = "Проектный период";
                p.DustKgPerTHm = Number(y.DustKgPerTHm, "projectInputs.dustKgPerTHm");
                p.HotMetalTemperatureC = Temperature(y.HotMetalTemperatureC, "projectInputs.hotMetalTemperatureC");
                p.Blast.PressureAti = Number(y.Blast.PressureAti, "projectInputs.blast.pressureAti");
                p.Blast.TemperatureC = TechFactor(y.Blast.TemperatureC, "HotBlast", coefficients, "projectInputs.blast.temperatureC");
                p.Blast.HumidityGm3 = Number(y.Blast.HumidityGm3, "projectInputs.blast.humidityGm3");
                p.Blast.OxygenPct = Number(y.Blast.OxygenPct, "projectInputs.blast.oxygenPct", true);
                p.Blast.NaturalGasM3PerTHm = Number(y.Blast.NaturalGasM3PerTHm, "projectInputs.blast.naturalGasM3PerTHm");
                p.HotMetal.Si = Number(y.HotMetal.Si, "projectInputs.hotMetal.si", true);
                p.HotMetal.Mn = Number(y.HotMetal.Mn, "projectInputs.hotMetal.mn", true);
                p.HotMetal.C = Number(y.HotMetal.C, "projectInputs.hotMetal.c", true);
                p.HotMetal.P = Number(y.HotMetal.P, "projectInputs.hotMetal.p", true);
                p.HotMetal.Ti = Unused(y.HotMetal.Ti, "projectInputs.hotMetal.ti");
                ProjectCoke(p.Coke, y.Coke, coefficients);
                p.IronOreMaterials = Materials(y.IronOreMaterials, "projectInputs.ironOreMaterials", false, coefficients);
                p.Fluxes = Materials(y.Fluxes, "projectInputs.fluxes", true, coefficients);
                var sum = p.IronOreMaterials.Sum(m => m.Amount);
                if (Math.Abs(sum - 1) > 1e-6)
                    throw Invalid("projectInputs.ironOreMaterials: сумма долей должна равняться 1; нормировка не выполняется скрыто.");
            }

            return (b, p, coefficients, limits);
        }

        private static void ValidatePhysicalNumbers(object? value, string path)
        {
            if (value is null || value is string || value.GetType().IsValueType) return;
            if (value is System.Collections.IEnumerable items)
            {
                var index = 0;
                foreach (var item in items) ValidatePhysicalNumbers(item, $"{path}[{index++}]");
                return;
            }
            foreach (var property in value.GetType().GetProperties().Where(p => p.Name != "ExtensionData"))
            {
                var child = property.GetValue(value);
                if (child is double number)
                {
                    var percentage = value is ChemicalCompositionV1 or SlagCompositionV1 or HotMetalCompositionV1 or ProjectHotMetalInputsV1
                        || property.Name.EndsWith("Pct", StringComparison.Ordinal)
                        || property.Name is "Reducibility" or "DurabilityM25" or "AbrasionM10" or "HotStrength" or "Reactivity" or "FractionOver80";
                    Number(number, path + "." + property.Name, percentage);
                }
                else ValidatePhysicalNumbers(child, path + "." + property.Name);
            }
        }

        private static double Temperature(double? value, string path)
        {
            var result = Number(value, path);
            if (result <= 0)
                throw Invalid($"{path}: эталон требует положительную температуру °C; это не фазовая проверка.");
            return result;
        }

        private double TechFactor(double? value, string key, Core.FactorCoefficients coefficients, string path, bool percent = false) =>
            predictsProject && (coefficients.Coke.GetValueOrDefault(key) != 0 || coefficients.Productivity.GetValueOrDefault(key) != 0)
                ? Number(value, path, percent) : Unused(value, path, percent);

        private Core.BlastParameters Blast(BlastParametersV1 x, Core.FactorCoefficients coefficients) => new()
        {
            FlowM3Min = Gas(x.FlowM3Min, "baseline.blast.flowM3Min"),
            PressureAti = Number(x.PressureAti, "baseline.blast.pressureAti"),
            TemperatureC = TechFactor(x.TemperatureC, "HotBlast", coefficients, "baseline.blast.temperatureC"),
            HumidityGm3 = Number(x.HumidityGm3, "baseline.blast.humidityGm3"),
            OxygenPct = Number(x.OxygenPct, "baseline.blast.oxygenPct", true),
            NaturalGasM3PerTHm = Number(x.NaturalGasM3PerTHm, "baseline.blast.naturalGasM3PerTHm")
        };
        private static Core.HotMetalComposition Metal(HotMetalCompositionV1 x) => new()
        {
            Si = Number(x.Si, "baseline.hotMetal.si", true),
            S = Number(x.S, "baseline.hotMetal.s", true),
            Mn = Number(x.Mn, "baseline.hotMetal.mn", true),
            C = Number(x.C, "baseline.hotMetal.c", true),
            P = Number(x.P, "baseline.hotMetal.p", true),
            Ti = Number(x.Ti, "baseline.hotMetal.ti", true)
        };
        private Core.SlagComposition Slag(SlagCompositionV1 x) => new()
        {
            CaO = Number(x.CaO, "baseline.slag.caO", true),
            SiO2 = Number(x.SiO2, "baseline.slag.siO2", true),
            Al2O3 = Number(x.Al2O3, "baseline.slag.al2O3", true),
            MgO = Number(x.MgO, "baseline.slag.mgO", true),
            S = Number(x.S, "baseline.slag.s", true),
            TiO2 = Number(x.TiO2, "baseline.slag.tiO2", true),
            MnO = Unused(x.MnO, "baseline.slag.mnO"),
            FeO = Unused(x.FeO, "baseline.slag.feO")
        };
        private Core.CokeData Coke(CokeDataV1 x, Core.FactorCoefficients c)
        {
            var output = new Core.CokeData
            {
                RateKgPerTHm = Number(x.RateKgPerTHm, "baseline.coke.rateKgPerTHm")
            };
            ProjectCoke(output, new() { AshPct = x.AshPct, SulfurPct = x.SulfurPct, VolatilesPct = x.VolatilesPct, DurabilityM25 = x.DurabilityM25, AbrasionM10 = x.AbrasionM10, HotStrength = x.HotStrength, Reactivity = x.Reactivity, FractionOver80 = x.FractionOver80, AshComposition = x.AshComposition }, c, "baseline.coke");
            return output;
        }

        private void ProjectCoke(Core.CokeData output, ProjectCokeInputsV1 x, Core.FactorCoefficients c, string path = "projectInputs.coke")
        {
            double Factor(double? value, string key, string field) => TechFactor(value, key, c, path + "." + field, true);
            output.AshPct = Number(x.AshPct, path + ".ashPct", true);
            output.SulfurPct = Number(x.SulfurPct, path + ".sulfurPct", true);
            output.VolatilesPct = Number(x.VolatilesPct, path + ".volatilesPct", true);
            output.DurabilityM25 = Factor(x.DurabilityM25, "M25", "durabilityM25");
            output.AbrasionM10 = Factor(x.AbrasionM10, "M10", "abrasionM10");
            output.HotStrength = Factor(x.HotStrength, "HotStrength", "hotStrength");
            output.Reactivity = Factor(x.Reactivity, "Reactivity", "reactivity");
            output.FractionOver80 = Factor(x.FractionOver80, "Fraction80", "fractionOver80");
            if (x.AshComposition is null)
                throw Invalid(path + ".ashComposition: раздел обязателен.");
            double Ash(double? value, string field) => output.AshPct > 0 ? Number(value, path + ".ashComposition." + field, true) : Unused(value, path + ".ashComposition." + field);
            var a = x.AshComposition;
            output.AshComposition = new()
            {
                Fe = Ash(a.Fe, "fe"),
                CaO = Ash(a.CaO, "caO"),
                SiO2 = Ash(a.SiO2, "siO2"),
                Al2O3 = Ash(a.Al2O3, "al2O3"),
                MgO = Ash(a.MgO, "mgO"),
                P = Unused(a.P, path + ".ashComposition.p")
            };
        // Other ash oxides and Cr are absent from the reference's used input.
        }

        private List<Core.BurdenMaterial> Materials(List<MaterialDataV1> source, string path, bool flux, Core.FactorCoefficients coefficients)
        {
            if (source is null)
                throw Invalid(path + ": список обязателен.");
            var result = new List<Core.BurdenMaterial>();
            for (var i = 0; i < source.Count; i++)
            {
                var x = source[i];
                var row = $"{path}[{i}]";
                if (x is null || x.Composition is null || string.IsNullOrWhiteSpace(x.Name))
                    throw Invalid(row + ": материал требует имени и раздела состава.");
                var amount = Number(x.Amount, row + ".amount");
                var c = x.Composition;
                double Ox(double? value, string name, bool used) => amount > 0 && used ? Number(value, row + ".composition." + name, true) : value is null ? 0 : Number(value, row + ".composition." + name, true);
                if (amount > 0 && flux && (c.Fe is null || c.FeO is null))
                    Rule(row + ".composition", "REFERENCE_FLUX_FORMAT_ZERO", "Формат флюсов эталона не задаёт Fe/FeO: для этих неучаствующих полей сохранены внутренние нули, исходные null не меняются.");
                var usedReducibility = predictsProject && !flux && amount > 0 && (coefficients.Coke.GetValueOrDefault("Reducibility") != 0 || coefficients.Productivity.GetValueOrDefault("Reducibility") != 0);
                double reducibility = usedReducibility ? Number(x.Reducibility, row + ".reducibility", true) : x.Reducibility is null ? 0 : Number(x.Reducibility, row + ".reducibility", true);
                if (!flux && amount > 0 && x.Reducibility is null)
                    Rule(row + ".reducibility", "REFERENCE_REDUCIBILITY_ZERO", "Восстановимость не участвует в выбранном расчёте (база без прогноза либо нулевые коэффициенты влияния); внутренний reference placeholder 0 не объявляется измеренным значением.");
                var composition = new Core.ChemicalComposition
                {
                    Fe = Ox(c.Fe, "fe", !flux),
                    FeO = Ox(c.FeO, "feO", !flux),
                    Fe2O3 = Ox(c.Fe2O3, "fe2O3", false),
                    CaO = Ox(c.CaO, "caO", true),
                    SiO2 = Ox(c.SiO2, "siO2", true),
                    Al2O3 = Ox(c.Al2O3, "al2O3", true),
                    MgO = Ox(c.MgO, "mgO", true),
                    MnO = Ox(c.MnO, "mnO", true),
                    TiO2 = Ox(c.TiO2, "tiO2", true),
                    S = Ox(c.S, "s", true),
                    P = Ox(c.P, "p", false),
                    Zn = Ox(c.Zn, "zn", false),
                    H2O = Ox(c.H2O, "h2O", false),
                    Cr = Ox(c.Cr, "cr", false),
                    LossOnIgnition = Ox(c.LossOnIgnition, "lossOnIgnition", flux && x.Name.Contains("извест", StringComparison.OrdinalIgnoreCase))
                };
                result.Add(new() { Name = x.Name, Amount = amount, MoisturePct = x.MoisturePct is null ? 0 : Number(x.MoisturePct, row + ".moisturePct", true), Reducibility = reducibility, Composition = composition });
            }

            return result;
        }

        private static Core.FactorCoefficients Coefficients(FactorCoefficientsV1 value)
        {
            var preset = ReferenceDefaultSettings().Coefficients;
            var output = new Core.FactorCoefficients();
            void Fill(List<FactorCoefficientV1> input, List<FactorCoefficientV1> expected, Dictionary<string, double> target, string path)
            {
                if (input is null || input.Count != expected.Count || input.Any(x => x is null || string.IsNullOrWhiteSpace(x.Key)) || input.Select(x => x.Key).Distinct(StringComparer.OrdinalIgnoreCase).Count() != input.Count)
                    throw Invalid(path + ": явно выберите полный reference preset или задайте все коэффициенты.");
                foreach (var x in input)
                {
                    if (!expected.Any(e => string.Equals(e.Key, x.Key, StringComparison.OrdinalIgnoreCase)) || x.Value is null || !double.IsFinite(x.Value.Value))
                        throw Invalid(path + "." + x.Key + ": неизвестный ключ или отсутствующее конечное значение.");
                    target.Add(x.Key, x.Value.Value);
                }
            }

            Fill(value.Coke, preset.Coke, output.Coke, "coefficients.coke");
            Fill(value.Productivity, preset.Productivity, output.Productivity, "coefficients.productivity");
            return output;
        }

        private static Core.DiagnosticLimits Limits(DiagnosticLimitsV1 x)
        {
            var result = new Core.DiagnosticLimits
            {
                MinViscosity1450 = Number(x.MinViscosity1450, "limits.minViscosity1450"),
                NormalViscosity1450 = Number(x.NormalViscosity1450, "limits.normalViscosity1450"),
                MaxViscosity1450 = Number(x.MaxViscosity1450, "limits.maxViscosity1450"),
                MaxGradient7To25 = Number(x.MaxGradient7To25, "limits.maxGradient7To25"),
                MaxGradient1400To1500 = Number(x.MaxGradient1400To1500, "limits.maxGradient1400To1500"),
                DustFeOPct = Number(x.DustFeOPct, "limits.dustFeOPct", true)
            };
            if (result.MinViscosity1450 > result.NormalViscosity1450 || result.NormalViscosity1450 > result.MaxViscosity1450)
                throw Invalid("limits: требуется min <= normal <= max вязкости.");
            return result;
        }
    }
}
