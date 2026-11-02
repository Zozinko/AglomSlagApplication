using DBStructure.Entities.SlagMode;
using Microsoft.EntityFrameworkCore;

namespace DBStructure.DbContexts;

public partial class SlagModeContext
{
    public DbSet<ImportBatch> ImportBatches { get; set; }
    public DbSet<ImportedMonth> ImportedMonths { get; set; }
    public DbSet<ImportBatchItem> ImportBatchItems { get; set; }

    private static void ConfigureImports(ModelBuilder modelBuilder)
    {
        var batch = modelBuilder.Entity<ImportBatch>();
        batch.HasKey(x => x.BatchId);
        batch.Property(x => x.CreatedAt).HasColumnType("timestamp with time zone");
        batch.Property(x => x.SourceId).HasMaxLength(100);
        batch.Property(x => x.FileName).HasMaxLength(255);
        batch.Property(x => x.FileFormat).HasMaxLength(10);
        batch.Property(x => x.FileSha256).HasMaxLength(64);
        batch.Property(x => x.OriginalBytes).HasColumnType("bytea");
        batch.HasIndex(x => x.UserId);
        batch.HasOne(x => x.BlastFurnace).WithMany().HasForeignKey(x => x.BfId).OnDelete(DeleteBehavior.Restrict);

        var month = modelBuilder.Entity<ImportedMonth>();
        month.HasKey(x => x.VariantId);
        month.Property(x => x.SourceId).HasMaxLength(100);
        month.Property(x => x.Month).HasColumnType("date");
        month.Property(x => x.RawMonthJson).HasColumnType("jsonb");
        month.Property(x => x.CanonicalJson).HasColumnType("jsonb");
        month.Property(x => x.CanonicalSha256).HasMaxLength(64);
        month.HasIndex(x => new { x.UserId, x.BfId, x.SourceId, x.Month }).IsUnique()
            .HasDatabaseName("IX_ImportedMonths_LogicalKey");
        month.HasOne(x => x.Variant).WithOne().HasForeignKey<ImportedMonth>(x => x.VariantId).OnDelete(DeleteBehavior.Restrict);
        month.HasOne(x => x.FirstBatch).WithMany().HasForeignKey(x => x.FirstBatchId).OnDelete(DeleteBehavior.Restrict);

        var item = modelBuilder.Entity<ImportBatchItem>();
        item.HasKey(x => new { x.BatchId, x.Month });
        item.Property(x => x.Month).HasColumnType("date");
        item.HasOne(x => x.Batch).WithMany(x => x.Items).HasForeignKey(x => x.BatchId).OnDelete(DeleteBehavior.Restrict);
        item.HasOne(x => x.ImportedMonth).WithMany().HasForeignKey(x => x.VariantId).OnDelete(DeleteBehavior.Restrict);
    }
}
