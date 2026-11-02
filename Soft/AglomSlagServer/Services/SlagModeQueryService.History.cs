using AglomSlagServer.Errors;
using AglomSlagServer.Types.Outputs;
using DBStructure.Entities.SlagMode;
using DBStructure.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace AglomGraphQL.Api.Services;

public partial class SlagModeQueryService
{
    public async Task<List<VariantHistoryOutput>> GetVariantHistoryAsync(int variantId)
    {
        await using var context = await _contextFactory.CreateDbContextAsync();
        var rows = await context.VariantHistories.AsNoTracking()
            .Where(x => x.VariantId == variantId && (_actor.Admin || x.OwnerUserId == _actor.UserId))
            .OrderBy(x => x.Revision).ToListAsync();
        var visibleIds = await VariantPrivacy.VisibleIds(context, _actor, rows.SelectMany(VariantPrivacy.LinkedIds));
        return rows.Select(x => new VariantHistoryOutput
        {
            VariantId = x.VariantId, Revision = x.Revision, ChangedAt = x.ChangedAt, Operation = x.Operation,
            MetadataJson = VariantPrivacy.RedactMetadata(x.MetadataJson, visibleIds), SnapshotJson = VariantPrivacy.RedactSnapshot(x.SnapshotJson, visibleIds), ComponentsJson = x.ComponentsJson,
            Calculation = VariantPrivacy.RedactCalculation(VariantCalculations.Read(x.CalculationJson), visibleIds)
        }).ToList();
    }

    private async Task RejectStaleDeletedVersion(DBStructure.DbContexts.SlagModeContext context, int variantId, int? expectedVersion)
    {
        if (expectedVersion.HasValue && await context.VariantHistories.AsNoTracking().AnyAsync(x =>
            x.VariantId == variantId && x.Operation == "deleted" && (_actor.Admin || x.OwnerUserId == _actor.UserId)))
            throw new VariantVersionConflictException();
    }

    private static void RequireExpectedVersion(CalcVariant variant, int? expectedVersion)
    {
        if (expectedVersion is null)
            throw new ApiException("VERSION_REQUIRED", "Для изменения или удаления передайте expectedVersion из прочитанного revision варианта.");
        if (expectedVersion < 1) throw VariantSnapshots.Error("expectedVersion должен быть положительным целым числом.");
        if (variant.Revision != expectedVersion) throw new VariantVersionConflictException();
    }
}
