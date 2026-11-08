using DBStructure.SeedData.SlagMode;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace DBStructure.Migrations.SlagMode;

public partial class SeedFullSlagModeDemo : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        // Insert new roots only: earlier demo rows may already have user changes
        // and immutable history, so an upgrade must not replace their snapshots.
        foreach (var row in SlagModeDemoV1.Rows())
            migrationBuilder.InsertData(
                table: "CalcVariants",
                columns: new[]
                {
                    "VariantId", "UserId", "BfId", "VariantName", "CalcDate", "SaveTime",
                    "IsImport", "ParentId", "Revision", "SnapshotJson", "CalculationJson",
                    "CokeConsumption", "CokeSContent", "CokeAshAmount", "CokeAshCaOContent",
                    "CokeAshSiO2Content", "CokeAshAl2O3Content", "CokeAshMgOContent",
                    "SlagSContent", "SlagCaOContent", "SlagSiO2Content", "SlagTiO2Content",
                    "SlagAl2O3Content", "SlagMgOContent", "CiTemperature", "CiSiContent",
                    "CiSContent", "CiMnContent", "CiCContent", "CiTiContent", "CiCrContent"
                },
                columnTypes: new[]
                {
                    "integer", "integer", "integer", "text", "timestamp with time zone", "timestamp with time zone",
                    "boolean", "integer", "integer", "jsonb", "jsonb",
                    "real", "real", "real", "real", "real", "real", "real", "real", "real", "real",
                    "real", "real", "real", "real", "real", "real", "real", "real", "real", "real"
                },
                values: new object[]
                {
                    row.VariantId, row.UserId, row.BfId, row.VariantName, row.CalcDate, row.SaveTime,
                    row.IsImport, null, row.Revision, row.SnapshotJson, null,
                    row.CokeConsumption, row.CokeSContent, row.CokeAshAmount, row.CokeAshCaOContent,
                    row.CokeAshSiO2Content, row.CokeAshAl2O3Content, row.CokeAshMgOContent,
                    row.SlagSContent, row.SlagCaOContent, row.SlagSiO2Content, row.SlagTiO2Content,
                    row.SlagAl2O3Content, row.SlagMgOContent, row.CiTemperature, row.CiSiContent,
                    row.CiSContent, row.CiMnContent, row.CiCContent, row.CiTiContent, row.CiCrContent
                });
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DeleteData(table: "CalcVariants", keyColumn: "VariantId", keyValue: -101);
        migrationBuilder.DeleteData(table: "CalcVariants", keyColumn: "VariantId", keyValue: -102);
    }
}
