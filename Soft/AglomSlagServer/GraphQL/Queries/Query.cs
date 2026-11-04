using SlagModeSolver;
using SlagModeSolver.DTOs.Periods;
using AglomGraphQL.Api.Services;
using AglomSlagServer.Types.Outputs;

namespace AglomSlagServer.Queries;

[HotChocolate.Authorization.Authorize]
public partial class Query(SlagModeQueryService slagModeService)
{
    public string Hello() => "Aglom GraphQL API";

    public async Task<List<BlastFurnaceOutput>> GetBlastFurnaces() =>
        await slagModeService.GetBlastFurnacesAsync();

    public async Task<List<ComponentGuideOutput>> GetComponentGuides() =>
        await slagModeService.GetComponentGuidesAsync();

    public Task<CalcVariantPageOutput> GetCalcVariants(int page = 1, int pageSize = 20,
        bool? isImport = null, DateTime? dateFrom = null, DateTime? dateTo = null, int? bfId = null, int? userId = null) =>
        slagModeService.GetCalcVariantsAsync(page, pageSize, isImport, dateFrom, dateTo, bfId, userId);

    public async Task<CalcVariantOutput?> GetCalcVariantById(int variantId) =>
        await slagModeService.GetCalcVariantByIdAsync(variantId);
    public Task<List<VariantHistoryOutput>> VariantHistory(int variantId) =>
        slagModeService.GetVariantHistoryAsync(variantId);
    public ReferenceSettingsPresetV1 GetReferenceDefaultSettings() => ReferencePeriodCalculator.ReferenceDefaultSettings();

}
