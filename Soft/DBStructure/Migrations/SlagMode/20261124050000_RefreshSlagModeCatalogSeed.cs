using DBStructure.Entities.SlagMode;
using DBStructure.SeedData.SlagMode;
using Microsoft.EntityFrameworkCore.Migrations;

namespace DBStructure.Migrations.SlagMode;

public partial class RefreshSlagModeCatalogSeed : Migration
{
    private const string CompositionColumns = """
        ("FeContent", "FeOContent", "SiO2Content", "Al2O3Content", "CaOContent",
         "MgOContent", "SContent", "MnOContent", "TiO2Content")
        """;

    protected override void Up(MigrationBuilder migrationBuilder) =>
        UpdateUnchangedSeeds(migrationBuilder, downgrade: false);

    protected override void Down(MigrationBuilder migrationBuilder) =>
        UpdateUnchangedSeeds(migrationBuilder, downgrade: true);

    private static void UpdateUnchangedSeeds(MigrationBuilder migrationBuilder, bool downgrade)
    {
        var baseline = SlagModeCatalogSeed.V1().ToDictionary(row => row.ComponentId);
        foreach (var reported in SlagModeCatalogSeed.V2().Where(row => row.FeOContent.HasValue))
        {
            var original = baseline[reported.ComponentId];
            var expected = downgrade ? reported : original;
            var replacement = downgrade ? original : reported;

            // Match the whole stored seed, including nullable FeO. A deleted row
            // does not match, and the same ID alone cannot overwrite an edit.
            migrationBuilder.Sql(FormattableString.Invariant($$"""
                UPDATE "ComponentsGuide"
                SET {{CompositionColumns}} = {{Composition(replacement)}}
                WHERE "ComponentId" = {{expected.ComponentId}}
                  AND "UserId" = {{expected.UserId}}
                  AND "ComponentName" = '{{expected.ComponentName.Replace("'", "''")}}'
                  AND {{CompositionColumns}} IS NOT DISTINCT FROM {{Composition(expected)}};
                """));
        }
    }

    private static string Composition(ComponentGuide row) =>
        $"({Real(row.FeContent)}, {Real(row.FeOContent)}, {Real(row.SiO2Content)}, {Real(row.Al2O3Content)}, "
        + $"{Real(row.CaOContent)}, {Real(row.MgOContent)}, {Real(row.SContent)}, {Real(row.MnOContent)}, "
        + $"{Real(row.TiO2Content)})";

    private static string Real(float? value) => value is float number
        ? FormattableString.Invariant($"{number:R}::real")
        : "NULL::real";
}
