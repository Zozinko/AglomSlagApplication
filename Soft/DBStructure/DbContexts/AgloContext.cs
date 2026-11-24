using DBStructure.Entities.Aglo;
using DBStructure.SeedData.Aglo;
using Microsoft.EntityFrameworkCore;

namespace DBStructure.DbContexts;

public class AgloContext(DbContextOptions<AgloContext> options) : DbContext(options)
{
    public DbSet<AglomCalculation> AglomCalculations { get; set; }
    public DbSet<AgloChargeComponent> AgloChargeComponents { get; set; }
    public DbSet<AgloChargeSeedApplication> AgloChargeSeedApplications { get; set; }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<AglomCalculation>(calculation =>
        {
            calculation.ToTable("AglomCalculations", table =>
                table.HasCheckConstraint("CK_AglomCalculations_NotSelfParent", "\"ParentId\" IS NULL OR \"ParentId\" <> \"Id\""));
            calculation.HasData(AgloDemoV1.Rows());
            calculation.HasKey(x => x.Id);
            calculation.Property(x => x.Id).UseIdentityByDefaultColumn();
            calculation.Property(x => x.Name).IsRequired();
            calculation.Property(x => x.InputJson).HasColumnType("jsonb").IsRequired();
            calculation.Property(x => x.ResultJson).HasColumnType("jsonb").IsRequired();
            calculation.Property(x => x.CreatedAt).HasColumnType("timestamp with time zone").HasDefaultValueSql("CURRENT_TIMESTAMP");

            // Auth users live in another database, so there is deliberately no FK to Users.
            // The composite key also prevents branching from another owner's snapshot.
            calculation.HasAlternateKey(x => new { x.Id, x.UserId });
            calculation.HasOne(x => x.Parent).WithMany(x => x.Children)
                .HasForeignKey(x => new { x.ParentId, x.UserId })
                .HasPrincipalKey(x => new { x.Id, x.UserId })
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("FK_AglomCalculations_ParentOwner");
            calculation.HasIndex(x => x.UserId);
            calculation.HasIndex(x => new { x.ParentId, x.UserId });
        });
    }
}
