using SlagModeSolver.DTOs.Periods;

namespace SlagModeSolver;

public static partial class ReferencePeriodCalculator
{
    // Interpretations of the literal TechEconomicCalculator terms, not new
    // correction formulas. K0 is base coke kg/t; Q0 is base productivity t/day.
    private static IReadOnlyList<CoefficientMetadataV1> CoefficientCatalog()
    {
        var rows = new (string Key, string Label, string Input, string Coke, string Productivity)[]
        {
            ("Quartzite", "Кварцит", "ΔF, кг/т: первый флюс с «кварц» в имени", "+K0/100*(ΔF/10)*cK", "+Q0/100*(ΔF/10)*cQ"),
            ("RawLimestone", "Сырой известняк", "ΔF, кг/т: первый флюс с «извест» в имени", "+K0/100*(ΔF/10)*cK", "+Q0/100*(ΔF/10)*cQ"),
            ("NaturalGasReplacement", "Замещение кокса природным газом", "ΔV, м³/т природного газа", "−cK*ΔV", ""),
            ("HotBlast", "Температура горячего дутья", "ΔT, °C", "−K0/100*cK*ΔT", "−Q0/100*cQ*ΔT"),
            ("OreFe", "Fe средневзвешенных ЖРМ", "ΔFe, процентные пункты", "−K0/100*cK*ΔFe", "+Q0/100*cQ*ΔFe"),
            ("HotMetalSi", "Si чугуна", "ΔSi, процентные пункты", "+K0/100*cK*ΔSi", "−Q0/100*cQ*ΔSi"),
            ("CokeAsh", "Зольность кокса", "ΔA, процентные пункты", "+K0/100*cK*ΔA", "−Q0/100*cQ*ΔA"),
            ("M25", "Прочность кокса M25", "ΔM25, процентные пункты", "−K0/100*cK*ΔM25", "+Q0/100*cQ*ΔM25"),
            ("M10", "Истираемость кокса M10", "ΔM10, процентные пункты", "+K0/100*cK*ΔM10", "−Q0/100*cQ*ΔM10"),
            ("Humidity", "Влажность дутья", "ΔH, г/м³", "+K0/100*cK*ΔH", "−Q0/100*cQ*ΔH"),
            ("HotStrength", "Горячая прочность кокса", "ΔCSR, процентные пункты", "+K0/100*cK*ΔCSR", "+Q0/100*cQ*ΔCSR"),
            ("Reactivity", "Реакционная способность кокса", "ΔCRI, процентные пункты", "+K0/100*cK*ΔCRI", "+Q0/100*cQ*ΔCRI"),
            ("Fraction80", "Фракция кокса >80 мм", "ΔF80, процентные пункты", "+K0/100*cK*ΔF80", "+Q0/100*cQ*ΔF80"),
            ("Reducibility", "Восстановимость ЖРМ", "ΔR средневзвешенных ЖРМ, процентные пункты", "+cK*ΔR", "+Q0/100*cQ*ΔR"),
            ("Oxygen", "O₂ дутья", "ΔO₂, процентные пункты", "", "+Q0/100*cQ*ΔO₂")
        };
        var output = new List<CoefficientMetadataV1>();
        foreach (var row in rows)
        {
            void Add(string group, string formula)
            {
                if (formula.Length == 0) return;
                var baseName = group == "coke" ? "базового расхода кокса" : "базовой производительности";
                var unit = row.Key switch
                {
                    "NaturalGasReplacement" => "кг кокса/м³ природного газа",
                    "Reducibility" when group == "coke" => "(кг кокса/т чугуна)/п.п. восстановимости",
                    "Quartzite" or "RawLimestone" => $"% {baseName} на 10 кг/т флюса",
                    "HotBlast" => $"% {baseName} на 1 °C",
                    "Humidity" => $"% {baseName} на 1 г/м³",
                    _ => $"% {baseName} на 1 п.п."
                };
                output.Add(new(group, row.Key, row.Label, unit,
                    $"Δ = проект − база; {row.Input}. Вклад: {formula}. K0 — кг кокса/т чугуна, Q0 — т/сут, cK/cQ — этот коэффициент. Знак сохранён из эталона."));
            }
            Add("coke", row.Coke); Add("productivity", row.Productivity);
        }
        return output;
    }
}
