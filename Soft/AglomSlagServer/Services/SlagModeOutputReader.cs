using AglomSlagServer.Auth;
using AglomSlagServer.Types.Outputs;
using DBStructure.DbContexts;
using DBStructure.Entities.SlagMode;
using Microsoft.EntityFrameworkCore;

namespace AglomGraphQL.Api.Services;

internal static class SlagModeOutputReader
{
    private static IQueryable<CalcVariant> VisibleVariants(SlagModeContext db, CurrentActor actor) =>
        db.CalcVariants.AsNoTracking().Where(x => actor.Admin || x.UserId == actor.UserId);

    private static IQueryable<ComponentGuide> VisibleGuides(SlagModeContext db, CurrentActor actor) =>
        db.ComponentsGuide.AsNoTracking().Where(x => actor.Admin || x.UserId == actor.UserId);

    public static async Task<List<BlastFurnaceOutput>> Furnaces(SlagModeContext db, CurrentActor actor, int? id = null)
    {
        var query = db.BlastFurnaces.AsNoTracking().AsQueryable();
        if (id.HasValue) query = query.Where(x => x.BfId == id.Value);
        return await query.Select(x => new BlastFurnaceOutput { BfId = x.BfId, BfName = x.BfName }).ToListAsync();
    }

    public static async Task<List<ComponentGuideOutput>> Guides(SlagModeContext db, CurrentActor actor, int? id = null)
    {
        var query = VisibleGuides(db, actor);
        if (id.HasValue) query = query.Where(x => x.ComponentId == id.Value);
        return (await query.ToListAsync()).Select(SlagModeOutputMapper.Guide).ToList();
    }

    public static async Task<CalcVariantPageOutput> VariantPage(SlagModeContext db, CurrentActor actor,
        int page, int pageSize, bool? isImport, DateTime? dateFrom, DateTime? dateTo, int? bfId, int? userId)
    {
        var query = VisibleVariants(db, actor);
        if (isImport.HasValue) query = query.Where(x => x.IsImport == isImport.Value);
        if (dateFrom.HasValue) query = query.Where(x => x.CalcDate >= dateFrom.Value);
        if (dateTo.HasValue) query = query.Where(x => x.CalcDate < dateTo.Value);
        if (bfId.HasValue) query = query.Where(x => x.BfId == bfId.Value);
        if (userId.HasValue) query = query.Where(x => x.UserId == userId.Value);
        var total = await query.CountAsync();
        var skip = ((long)page - 1) * pageSize;
        // A page beyond the count is empty, even when its offset exceeds Int32.
        List<CalcVariantBriefOutput> items = skip >= total ? [] : await query.OrderByDescending(x => x.CalcDate)
            .ThenByDescending(x => x.VariantId).Skip((int)skip).Take(pageSize)
            .Select(x => new CalcVariantBriefOutput
            {
                VariantId = x.VariantId, Revision = x.Revision, UserId = x.UserId, BfId = x.BfId,
                CalcDate = x.CalcDate, SaveTime = x.SaveTime, VariantName = x.VariantName, IsImport = x.IsImport,
                ParentId = x.ParentId.HasValue && db.CalcVariants.Any(p => p.VariantId == x.ParentId.Value &&
                    (actor.Admin || p.UserId == actor.UserId)) ? x.ParentId : null
            }).ToListAsync();
        return new CalcVariantPageOutput { Items = items, TotalCount = total, Page = page, PageSize = pageSize };
    }

    public static async Task<List<CalcVariantOutput>> Variants(SlagModeContext db, CurrentActor actor, int id)
    {
        var query = VisibleVariants(db, actor);
        query = query.Where(x => x.VariantId == id);
        // Every related private entity is filtered in SQL before materialization.
        // Separate queries preserve snapshots whose guide or parent is no longer visible.
        var rows = await query.Include(x => x.BlastFurnace).Include(x => x.ComponentVariants)
            .AsSplitQuery().ToListAsync();
        var ids = rows.Select(x => x.VariantId).ToArray();
        var parentIds = rows.Where(x => x.ParentId.HasValue).Select(x => x.ParentId!.Value).Distinct().ToArray();
        var relations = await VisibleVariants(db, actor)
            .Where(x => parentIds.Contains(x.VariantId) || (x.ParentId.HasValue && ids.Contains(x.ParentId.Value)))
            .ToListAsync();
        var parents = relations.ToDictionary(x => x.VariantId);
        var children = relations.Where(x => x.ParentId.HasValue).ToLookup(x => x.ParentId!.Value);
        var visibleParents = await VisibleParentIds(db, actor, rows.Concat(relations));
        var guideIds = rows.SelectMany(x => x.ComponentVariants).Select(x => x.ComponentId).Distinct().ToArray();
        var guides = await VisibleGuides(db, actor).Where(x => guideIds.Contains(x.ComponentId))
            .ToDictionaryAsync(x => x.ComponentId);
        return rows.Select(row =>
        {
            var parent = row.ParentId.HasValue ? parents.GetValueOrDefault(row.ParentId.Value) : null;
            var dto = new CalcVariantOutput
            {
                BlastFurnace = SlagModeOutputMapper.FurnaceReference(row.BlastFurnace),
                Parent = parent is null ? null : Reference(parent, visibleParents),
                Children = children[row.VariantId].Select(x => Reference(x, visibleParents)).ToList(),
                ComponentVariants = row.ComponentVariants.Select(component =>
                    Component(component, row, guides.GetValueOrDefault(component.ComponentId), visibleParents)).ToList()
            };
            if (row.SnapshotJson != null) VariantSnapshots.ProjectLegacyColumns(row, VariantSnapshots.Read(row.SnapshotJson));
            SlagModeOutputMapper.Variant(row, dto);
            AttachSnapshot(row, visibleParents, out var snapshot, out var snapshotJson);
            dto.Snapshot = snapshot; dto.SnapshotJson = snapshotJson;
            dto.Calculation = VariantPrivacy.RedactCalculation(VariantCalculations.Read(row.CalculationJson), visibleParents);
            dto.ParentId = parent?.VariantId;
            return dto;
        }).ToList();
    }

    private static async Task<HashSet<int>> VisibleParentIds(SlagModeContext db, CurrentActor actor, IEnumerable<CalcVariant> rows)
    {
        return await VariantPrivacy.VisibleIds(db, actor, rows.SelectMany(VariantPrivacy.LinkedIds));
    }

    private static CalcVariantReference Reference(CalcVariant row, HashSet<int> visibleParents)
    {
        if (row.SnapshotJson != null) VariantSnapshots.ProjectLegacyColumns(row, VariantSnapshots.Read(row.SnapshotJson));
        var dto = SlagModeOutputMapper.VariantReference(row);
        if (dto.ParentId.HasValue && !visibleParents.Contains(dto.ParentId.Value)) dto.ParentId = null;
        return dto;
    }

    private static void AttachSnapshot(CalcVariant row, HashSet<int> visibleIds,
        out SlagModeSolver.DTOs.Periods.ScenarioSnapshotV1? snapshot, out string? json)
    {
        json = VariantPrivacy.RedactSnapshot(row.SnapshotJson, visibleIds);
        snapshot = json is null ? null : VariantSnapshots.Read(json);
    }

    private static ComponentVariantOutput Component(ComponentVariant row, CalcVariant variant, ComponentGuide? guide,
        HashSet<int> visibleParents)
    {
        var dto = new ComponentVariantOutput
        {
            CalcVariant = Reference(variant, visibleParents),
            ComponentGuide = guide is null ? null : SlagModeOutputMapper.GuideReference(guide)
        };
        SlagModeOutputMapper.Component(row, dto);
        return dto;
    }
}
