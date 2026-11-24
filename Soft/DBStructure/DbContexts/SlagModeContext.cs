using DBStructure.Entities.SlagMode;
using DBStructure.SeedData.SlagMode;
using Microsoft.EntityFrameworkCore;

namespace DBStructure.DbContexts
{
    public partial class SlagModeContext : DbContext
    {
        public SlagModeContext(DbContextOptions<SlagModeContext> options) : base(options) { }

        public DbSet<BlastFurnace> BlastFurnaces { get; set; }
        public DbSet<CalcVariant> CalcVariants { get; set; }
        public DbSet<ComponentGuide> ComponentsGuide { get; set; }
        public DbSet<ComponentVariant> ComponentVariants { get; set; }

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            ConfigureVariantHistory(modelBuilder);
            #region Keys
            modelBuilder.Entity<BlastFurnace>().HasKey(bf => bf.BfId);
            modelBuilder.Entity<CalcVariant>().HasKey(cv => cv.VariantId);
            modelBuilder.Entity<ComponentGuide>().HasKey(cg => cg.ComponentId);
            modelBuilder.Entity<ComponentVariant>().HasKey(cv => new { cv.VariantId, cv.ComponentId });
            #endregion

            modelBuilder.Entity<CalcVariant>().Property(v => v.SaveTime).HasColumnType("timestamp with time zone");
            modelBuilder.Entity<CalcVariant>().HasIndex(v => v.UserId);
            modelBuilder.Entity<ComponentGuide>().HasIndex(v => v.UserId);
            modelBuilder.Entity<CalcVariant>().Property(v => v.SnapshotJson).HasColumnType("jsonb");
            ConfigureImports(modelBuilder);
            // Legacy rows retain their stored sulfur; new full snapshots preserve missing sulfur as null.

            #region Relations
            // 1. CalcVariant -> BlastFurnace (RESTRICT)
            modelBuilder.Entity<CalcVariant>()
                .HasOne(cv => cv.BlastFurnace)
                .WithMany(bf => bf.CalcVariants)
                .HasForeignKey(cv => cv.BfId)
                .OnDelete(DeleteBehavior.Restrict);

            // 2. Связь CalcVariant (Parent -> Children) (RESTRICT)
            modelBuilder.Entity<CalcVariant>()
                .HasOne(cv => cv.Parent)
                .WithMany(cv => cv.Children)
                .HasForeignKey(cv => cv.ParentId)
                .OnDelete(DeleteBehavior.Restrict);

            // 3. ComponentVariant -> CalcVariant (CASCADE)
            modelBuilder.Entity<ComponentVariant>()
                .HasOne(cv => cv.CalcVariant)
                .WithMany(c => c.ComponentVariants)
                .HasForeignKey(cv => cv.VariantId)
                .OnDelete(DeleteBehavior.Cascade);

            // 4. ComponentVariant -> ComponentGuide (RESTRICT)
            modelBuilder.Entity<ComponentVariant>()
                .HasOne(cv => cv.ComponentGuide)
                .WithMany(cg => cg.ComponentVariants)
                .HasForeignKey(cv => cv.ComponentId)
                .OnDelete(DeleteBehavior.Restrict);
            #endregion

            #region Data
            modelBuilder.Entity<CalcVariant>().HasData(SlagModeDemoV1.Rows());
            // 1. Доменные печи
            modelBuilder.Entity<BlastFurnace>().HasData(
                new BlastFurnace
                {
                    BfId = -1,
                    BfName = "TestBF"
                }
            );

            // 2. Справочник компонентов
            modelBuilder.Entity<ComponentGuide>().HasData(SlagModeCatalogSeed.V2());

            // 3. Варианты расчета
            modelBuilder.Entity<CalcVariant>().HasData(
                new
                {
                    VariantId = -2,
                    UserId = -2,
                    BfId = -1,
                    CalcDate = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc),
                    SaveTime = (DateTime?)null,
                    VariantName = "Admin demonstration variant",
                    IsImport = false,
                    // Coke
                    CokeConsumption = 419.8f,
                    CokeSContent = 0.428f,
                    CokeAshAmount = 12.7f,
                    CokeAshCaOContent = 7.8f,
                    CokeAshSiO2Content = 48.1f,
                    CokeAshAl2O3Content = 24.6f,
                    CokeAshMgOContent = 2f,
                    // Slag
                    SlagSContent = 0f,
                    SlagCaOContent = 40.9f,
                    SlagSiO2Content = 36.56f,
                    SlagTiO2Content = 0.01f,
                    SlagAl2O3Content = 24.6f,
                    SlagMgOContent = 2f,
                    // Castiron
                    CiTemperature = 1450f,
                    CiSiContent = 0.512f,
                    CiSContent = 0.016f,
                    CiMnContent = 0.2f,
                    CiCContent = 4.702f,
                    CiTiContent = 0f,
                    CiCrContent = 0f
                }
            );
            #endregion
        }
    }
}
