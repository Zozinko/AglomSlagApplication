using AglomSlagServer.Auth;
using AglomSlagServer.Errors;
using AglomSlagServer.Types.Outputs;
using DBStructure.DbContexts;
using Microsoft.EntityFrameworkCore;

namespace AglomGraphQL.Api.Services;

public sealed class AglomVersionService(IDbContextFactory<AgloContext> contextFactory, CurrentActor actor)
{
    // Any version opens the entire tree; each node contains only its immediate parent.
    public async Task<List<AglomCalculationSummaryOutput>> GetHistoryAsync(int calculationId)
    {
        var userId = actor.UserId;
        var admin = actor.Admin;
        await using var context = await contextFactory.CreateDbContextAsync();
        var owner = await context.AglomCalculations.AsNoTracking()
            .Where(x => x.Id == calculationId && (admin || x.UserId == userId))
            .Select(x => new { x.UserId }).SingleOrDefaultAsync();
        if (owner is null) return [];

        // Project metadata in SQL: history must not load InputJson or ResultJson.
        // A tree cannot cross owners, including when an administrator reads it.
        var nodes = await context.AglomCalculations.AsNoTracking()
            .Where(x => x.UserId == owner.UserId)
            .OrderBy(x => x.CreatedAt).ThenBy(x => x.Id)
            .Select(x => new AglomCalculationSummaryOutput
            {
                Id = x.Id,
                UserId = x.UserId,
                Name = x.Name,
                ParentId = x.ParentId,
                CreatedAt = x.CreatedAt
            }).ToListAsync();
        var byId = nodes.ToDictionary(x => x.Id);
        // The selected leaf may have been deleted between the two reads.
        if (!byId.TryGetValue(calculationId, out var root)) return [];

        var ancestors = new HashSet<int> { root.Id };
        while (root.ParentId is { } parentId)
        {
            if (!ancestors.Add(parentId) || !byId.TryGetValue(parentId, out var parent))
                throw new ApiException(PublicErrorCodes.ReferenceConflict,
                    "Не удалось восстановить связи истории расчёта.");
            root = parent;
        }

        var children = nodes.ToLookup(x => x.ParentId);
        var queue = new Queue<AglomCalculationSummaryOutput>();
        var history = new List<AglomCalculationSummaryOutput>();
        queue.Enqueue(root);
        while (queue.TryDequeue(out var node))
        {
            history.Add(node);
            foreach (var child in children[node.Id]) queue.Enqueue(child);
        }
        return history;
    }
}
