using System.Text.Json;
using DBStructure.Entities.SlagMode;
using DBStructure.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Npgsql;

namespace DBStructure.DbContexts;

public partial class SlagModeContext
{
    public DbSet<VariantHistory> VariantHistories { get; set; }
    private readonly HashSet<VariantHistory> _generatedHistory = [];

    public override void Dispose()
    {
        _generatedHistory.Clear();
        base.Dispose();
    }

    public override ValueTask DisposeAsync()
    {
        _generatedHistory.Clear();
        return base.DisposeAsync();
    }

    private void ConfigureVariantHistory(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<CalcVariant>().Property(x => x.Revision).IsConcurrencyToken().HasDefaultValue(1);
        modelBuilder.Entity<CalcVariant>().Property(x => x.CalculationJson).HasColumnType("jsonb");
        modelBuilder.Entity<VariantHistory>().HasKey(x => new { x.VariantId, x.Revision });
        modelBuilder.Entity<VariantHistory>().HasIndex(x => x.OwnerUserId);
        modelBuilder.Entity<VariantHistory>().Property(x => x.ChangedAt).HasColumnType("timestamp with time zone");
        foreach (var name in new[] { nameof(VariantHistory.MetadataJson), nameof(VariantHistory.SnapshotJson), nameof(VariantHistory.ComponentsJson), nameof(VariantHistory.CalculationJson) })
            modelBuilder.Entity<VariantHistory>().Property(name).HasColumnType("jsonb");
    }

    private void CheckHistoryWrites()
    {
        _generatedHistory.RemoveWhere(x => Entry(x).State is EntityState.Detached or EntityState.Unchanged);
        if (ChangeTracker.Entries<VariantHistory>().Any(x => x.State is EntityState.Modified or EntityState.Deleted ||
            x.State == EntityState.Added && !_generatedHistory.Contains(x.Entity)))
            throw new VariantHistoryReadOnlyException();
        foreach (var entry in ChangeTracker.Entries<CalcVariant>().Where(x => x.State == EntityState.Added))
            entry.Entity.Revision = 1;
    }

    private int SaveWithVariantHistory(bool acceptAllChangesOnSuccess)
    {
        CheckHistoryWrites();
        var ids = ImportedVariantWrites().Keys.ToArray();
        using var transaction = Database.CurrentTransaction is null ? Database.BeginTransaction() : null;
        try
        {
            var previous = CalcVariants.AsNoTracking().Where(x => ids.Contains(x.VariantId))
                .Include(x => x.ComponentVariants).ToList();
            PrepareVariantHistory(previous);
            var count = base.SaveChanges(acceptAllChangesOnSuccess);
            transaction?.Commit();
            AcceptGeneratedHistory();
            return count;
        }
        catch (DbUpdateException exception) when (IsHistoryCollision(exception))
        {
            DetachGeneratedHistory();
            throw new VariantVersionConflictException();
        }
        catch { DetachGeneratedHistory(); throw; }
    }

    private async Task<int> SaveWithVariantHistoryAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken)
    {
        CheckHistoryWrites();
        var ids = ImportedVariantWrites().Keys.ToArray();
        await using var transaction = Database.CurrentTransaction is null ? await Database.BeginTransactionAsync(cancellationToken) : null;
        try
        {
            var previous = await CalcVariants.AsNoTracking().Where(x => ids.Contains(x.VariantId))
                .Include(x => x.ComponentVariants).ToListAsync(cancellationToken);
            PrepareVariantHistory(previous);
            var count = await base.SaveChangesAsync(acceptAllChangesOnSuccess, cancellationToken);
            if (transaction != null) await transaction.CommitAsync(cancellationToken);
            AcceptGeneratedHistory();
            return count;
        }
        catch (DbUpdateException exception) when (IsHistoryCollision(exception))
        {
            DetachGeneratedHistory();
            throw new VariantVersionConflictException();
        }
        catch { DetachGeneratedHistory(); throw; }
    }

    private void AcceptGeneratedHistory()
    {
        // Internal archive rows have already committed, even when the caller chose
        // SaveChanges(false) for its own entities. They must never remain a reusable
        // authority to insert/edit history on a subsequent save in this lease.
        foreach (var row in _generatedHistory)
            if (Entry(row).State == EntityState.Added) Entry(row).State = EntityState.Unchanged;
        _generatedHistory.Clear();
    }

    private void DetachGeneratedHistory()
    {
        foreach (var row in _generatedHistory)
            if (Entry(row).State == EntityState.Added) Entry(row).State = EntityState.Detached;
        _generatedHistory.Clear();
    }

    private void PrepareVariantHistory(List<CalcVariant> previous)
    {
        // Missing principals among component additions are still normal FK errors.
        // A loaded existing principal disappearing is an optimistic concurrency conflict.
        var roots = ChangeTracker.Entries<CalcVariant>()
            .Where(x => x.State is EntityState.Unchanged or EntityState.Modified or EntityState.Deleted).ToDictionary(x => x.Entity.VariantId);
        if (roots.Values.Where(x => x.State is EntityState.Modified or EntityState.Deleted).Select(x => x.Entity.VariantId).Except(previous.Select(x => x.VariantId)).Any()) throw new VariantVersionConflictException();
        foreach (var old in previous)
        {
            roots.TryGetValue(old.VariantId, out var tracked);
            var expected = tracked?.Property(x => x.Revision).OriginalValue ?? old.Revision;
            if (old.Revision != expected || old.Revision < 1) throw new VariantVersionConflictException();
            if (old.IsImport) throw new ImportedDataWriteException(ImportedDataWriteReason.ReadOnly);
            var deleting = tracked?.State == EntityState.Deleted;
            var history = new VariantHistory
            {
                VariantId = old.VariantId, Revision = old.Revision, OwnerUserId = old.UserId,
                ChangedAt = DateTime.UtcNow, Operation = deleting ? "deleted" : "updated",
                MetadataJson = JsonSerializer.Serialize(Scalars(Entry(old), nameof(CalcVariant.SnapshotJson), nameof(CalcVariant.CalculationJson))),
                SnapshotJson = old.SnapshotJson, CalculationJson = old.CalculationJson,
                ComponentsJson = JsonSerializer.Serialize(old.ComponentVariants.OrderBy(x => x.ComponentId).Select(x => Scalars(Entry(x))))
            };
            _generatedHistory.Add(history);
            VariantHistories.Add(history);
            if (tracked is null)
            {
                // A direct component-only edit still advances its existing principal's token.
                // Attach only scalars: its component instances may already be tracked separately.
                var scalar = new CalcVariant { VariantName = old.VariantName, BlastFurnace = null!, ComponentVariants = [] };
                Entry(scalar).CurrentValues.SetValues(old);
                tracked = Entry(scalar);
                tracked.State = EntityState.Unchanged;
            }
            tracked.Property(x => x.Revision).OriginalValue = expected;
            if (!deleting)
            {
                if (expected == int.MaxValue) throw new VariantVersionConflictException();
                tracked.Property(x => x.Revision).CurrentValue = expected + 1;
                tracked.Property(x => x.Revision).IsModified = true;
            }
        }
    }

    private static Dictionary<string, object?> Scalars(EntityEntry entry, params string[] excluded) => entry.Metadata.GetProperties()
        .Where(x => !excluded.Contains(x.Name)).ToDictionary(x => x.Name, x => x.PropertyInfo?.GetValue(entry.Entity));

    private static bool IsHistoryCollision(DbUpdateException exception) => exception.InnerException is PostgresException
        { SqlState: PostgresErrorCodes.UniqueViolation, TableName: "VariantHistories" };
}
