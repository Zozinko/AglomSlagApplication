using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace DBStructure.Migrations.SlagMode
{
    /// <inheritdoc />
    public partial class FullPeriodSnapshot : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<float>(
                name: "SlagTiO2Content",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "SlagSiO2Content",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "SlagSContent",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real",
                oldDefaultValue: 0f);

            migrationBuilder.AlterColumn<float>(
                name: "SlagMgOContent",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "SlagCaOContent",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "SlagAl2O3Content",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "CokeSContent",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "CokeConsumption",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "CokeAshSiO2Content",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "CokeAshMgOContent",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "CokeAshCaOContent",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "CokeAshAmount",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "CokeAshAl2O3Content",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "CiTiContent",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "CiTemperature",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "CiSiContent",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "CiSContent",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "CiMnContent",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "CiCrContent",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AlterColumn<float>(
                name: "CiCContent",
                table: "CalcVariants",
                type: "real",
                nullable: true,
                oldClrType: typeof(float),
                oldType: "real");

            migrationBuilder.AddColumn<string>(
                name: "SnapshotJson",
                table: "CalcVariants",
                type: "jsonb",
                nullable: true);

            migrationBuilder.UpdateData(
                table: "CalcVariants",
                keyColumn: "VariantId",
                keyValue: -2,
                column: "SnapshotJson",
                value: null);

            migrationBuilder.UpdateData(
                table: "CalcVariants",
                keyColumn: "VariantId",
                keyValue: -1,
                column: "SnapshotJson",
                value: null);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Downgrade must not drop full data or fabricate zeros for unknown physical values.
            migrationBuilder.Sql("""
                DO $$ BEGIN
                    IF EXISTS (SELECT 1 FROM "CalcVariants" WHERE "SnapshotJson" IS NOT NULL OR "CokeConsumption" IS NULL OR "CokeSContent" IS NULL OR "CokeAshAmount" IS NULL OR "CokeAshCaOContent" IS NULL OR "CokeAshSiO2Content" IS NULL OR "CokeAshAl2O3Content" IS NULL OR "CokeAshMgOContent" IS NULL OR "SlagSContent" IS NULL OR "SlagCaOContent" IS NULL OR "SlagSiO2Content" IS NULL OR "SlagTiO2Content" IS NULL OR "SlagAl2O3Content" IS NULL OR "SlagMgOContent" IS NULL OR "CiTemperature" IS NULL OR "CiSiContent" IS NULL OR "CiSContent" IS NULL OR "CiMnContent" IS NULL OR "CiCContent" IS NULL OR "CiTiContent" IS NULL OR "CiCrContent" IS NULL) THEN
                        RAISE EXCEPTION 'REF-02 downgrade requires all full snapshots and missing physical values to be resolved explicitly';
                    END IF;
                END $$;
                """);

            migrationBuilder.DropColumn(
                name: "SnapshotJson",
                table: "CalcVariants");

            migrationBuilder.AlterColumn<float>(
                name: "SlagTiO2Content",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "SlagSiO2Content",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "SlagSContent",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "SlagMgOContent",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "SlagCaOContent",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "SlagAl2O3Content",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "CokeSContent",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "CokeConsumption",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "CokeAshSiO2Content",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "CokeAshMgOContent",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "CokeAshCaOContent",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "CokeAshAmount",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "CokeAshAl2O3Content",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "CiTiContent",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "CiTemperature",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "CiSiContent",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "CiSContent",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "CiMnContent",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "CiCrContent",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);

            migrationBuilder.AlterColumn<float>(
                name: "CiCContent",
                table: "CalcVariants",
                type: "real",
                nullable: false,
                defaultValue: 0f,
                oldClrType: typeof(float),
                oldType: "real",
                oldNullable: true);
        }
    }
}
