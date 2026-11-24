using System.Globalization;
using AglomSlagServer.Auth;
using AglomSlagServer.Types;
using AglomSlagServer.Types.Inputs;
using AglomSlagServer.Types.Inputs.SlagMode;
using AglomSlagServer.Types.Outputs;

namespace AglomGraphQL.Api.Services;

public sealed class AglomMaterialService(CurrentActor actor, AglomReceiptService receipts,
    SlagModeQueryService catalog)
{
    public Task<ComponentGuideOutput> SaveAsync(CalculateAglomInput input, string calculationReceipt,
        string? name = null)
    {
        AglomInputValidation.Validate(input);
        var snapshot = receipts.Verify(calculationReceipt, actor.UserId, input);
        var material = Map(snapshot.Result, name, DateTimeOffset.UtcNow);
        // The existing catalog assigns the current JWT owner and a new database ID.
        // Neither reading nor writing Aglo history is needed for this operation.
        return catalog.AddComponentGuideAsync(material);
    }

    internal static ComponentGuideInput Map(AglomCalculationResult result, string? name, DateTimeOffset now)
    {
        CalculationValidation.FiniteTree(result);
        var totals = result.Components.Where(x => x.ComponentName == "Итог").ToList();
        CalculationValidation.Require(totals.Count == 1, "Результат должен содержать единственную строку «Итог».");
        var total = totals[0];
        return new()
        {
            ComponentName = string.IsNullOrWhiteSpace(name) ? DefaultName(now) : name,
            FeContent = ToFloat(total.ReportFe),
            FeOContent = ToFloat(total.ReportFeO),
            SiO2Content = ToFloat(total.ReportSiO2),
            Al2O3Content = ToFloat(total.ReportAl2O3),
            CaOContent = ToFloat(total.ReportCaO),
            MgOContent = ToFloat(total.ReportMgO),
            SContent = ToFloat(total.ReportS),
            MnOContent = ToFloat(total.ReportMnO),
            TiO2Content = ToFloat(total.ReportTiO2)
        };
    }

    internal static string DefaultName(DateTimeOffset now) => "Агломерат " +
        TimeZoneInfo.ConvertTime(now, TimeZoneInfo.FindSystemTimeZoneById("Asia/Yekaterinburg"))
            .ToString("dd.MM.yyyy HH:mm", CultureInfo.InvariantCulture);

    private static float ToFloat(double value)
    {
        var converted = (float)value;
        CalculationValidation.Require(double.IsFinite(value) && float.IsFinite(converted),
            "Итоговый химсостав должен содержать конечные значения, представимые в справочнике.");
        return converted;
    }
}
