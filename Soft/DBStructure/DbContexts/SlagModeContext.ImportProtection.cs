using DBStructure.Entities.SlagMode;
using DBStructure.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace DBStructure.DbContexts;

public partial class SlagModeContext
{
    public override int SaveChanges() => SaveChanges(true);

    public override int SaveChanges(bool acceptAllChangesOnSuccess)
    {
        var writes = ImportedVariantWrites();
        if (writes.Count > 0)
        {
            var ids = writes.Keys.ToArray();
            var importedIds = CalcVariants.AsNoTracking().IgnoreQueryFilters()
                .Where(v => ids.Contains(v.VariantId) && v.IsImport)
                .Select(v => v.VariantId).ToList();
            RejectImportedWrites(writes, importedIds);
        }
        return SaveWithVariantHistory(acceptAllChangesOnSuccess);
    }

    public override Task<int> SaveChangesAsync(CancellationToken cancellationToken = default)
        => SaveChangesAsync(true, cancellationToken);

    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess,
        CancellationToken cancellationToken = default)
    {
        var writes = ImportedVariantWrites();
        if (writes.Count > 0)
        {
            var ids = writes.Keys.ToArray();
            var importedIds = await CalcVariants.AsNoTracking().IgnoreQueryFilters()
                .Where(v => ids.Contains(v.VariantId) && v.IsImport)
                .Select(v => v.VariantId).ToListAsync(cancellationToken);
            RejectImportedWrites(writes, importedIds);
        }
        return await SaveWithVariantHistoryAsync(acceptAllChangesOnSuccess, cancellationToken);
    }

    private Dictionary<int, ImportedDataWriteReason> ImportedVariantWrites()
    {
        // SaveChanges can be called with automatic detection/cascades disabled.
        // Resolve pending component removals before checking the entire write set.
        ChangeTracker.DetectChanges();
        ChangeTracker.CascadeChanges();
        var writes = new Dictionary<int, ImportedDataWriteReason>();
        void Add(int variantId, EntityState state)
        {
            var reason = state == EntityState.Deleted
                ? ImportedDataWriteReason.DeleteForbidden : ImportedDataWriteReason.ReadOnly;
            if (!writes.TryGetValue(variantId, out var previous)
                || previous != ImportedDataWriteReason.DeleteForbidden)
                writes[variantId] = reason;
        }
        foreach (var entry in ChangeTracker.Entries<CalcVariant>())
            if (entry.State is EntityState.Modified or EntityState.Deleted)
            {
                var key = entry.Property(v => v.VariantId);
                if (!key.IsTemporary) Add(key.CurrentValue, entry.State);
                Add(key.OriginalValue, entry.State);
            }
        foreach (var entry in ChangeTracker.Entries<ComponentVariant>())
            if (entry.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
            {
                var key = entry.Property(v => v.VariantId);
                // An added principal can still have CLR id 0 while EF stores a temporary key.
                if (key.IsTemporary) continue;
                Add(key.CurrentValue, entry.State);
                if (entry.State != EntityState.Added) Add(key.OriginalValue, entry.State);
            }
        return writes;
    }

    private static void RejectImportedWrites(Dictionary<int, ImportedDataWriteReason> writes,
        List<int> importedIds)
    {
        if (importedIds.Count == 0) return;
        var reason = importedIds.Any(id => writes[id] == ImportedDataWriteReason.DeleteForbidden)
            ? ImportedDataWriteReason.DeleteForbidden : ImportedDataWriteReason.ReadOnly;
        // The flag came from the database, never tracked Current/OriginalValue.
        // No base.SaveChanges call occurs, so unrelated pending writes cannot leak.
        throw new ImportedDataWriteException(reason);
    }
}
