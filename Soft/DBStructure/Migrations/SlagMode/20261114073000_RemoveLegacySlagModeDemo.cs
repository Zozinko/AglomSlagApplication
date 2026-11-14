using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace DBStructure.Migrations.SlagMode;

public partial class RemoveLegacySlagModeDemo : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        // Keep each direct child as a root, with its saved calculation and subtree intact.
        migrationBuilder.Sql("""UPDATE "CalcVariants" SET "ParentId" = NULL WHERE "ParentId" = -1;""");

        // PostgreSQL also removes this variant's ComponentVariants through their FK.
        migrationBuilder.DeleteData(table: "CalcVariants", keyColumn: "VariantId", keyValue: -1);

        // History has no FK and may outlive a variant already deleted through the API.
        migrationBuilder.Sql("""DELETE FROM "VariantHistories" WHERE "VariantId" = -1;""");
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        throw new NotSupportedException("The removed legacy variant, its history and parent links cannot be restored by this migration.");
    }
}
