using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace DBStructure.Migrations.SlagMode
{
    /// <inheritdoc />
    public partial class ImportHistoryAndCalculation : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "CalculationJson",
                table: "CalcVariants",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "Revision",
                table: "CalcVariants",
                type: "integer",
                nullable: false,
                defaultValue: 1);

            migrationBuilder.CreateTable(
                name: "ImportBatches",
                columns: table => new
                {
                    BatchId = table.Column<Guid>(type: "uuid", nullable: false),
                    UserId = table.Column<int>(type: "integer", nullable: false),
                    BfId = table.Column<int>(type: "integer", nullable: false),
                    SourceId = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    FileName = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    FileFormat = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    FileSha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    OriginalBytes = table.Column<byte[]>(type: "bytea", nullable: false),
                    UseAgglomerateScreeningsProxy = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ImportBatches", x => x.BatchId);
                    table.ForeignKey(
                        name: "FK_ImportBatches_BlastFurnaces_BfId",
                        column: x => x.BfId,
                        principalTable: "BlastFurnaces",
                        principalColumn: "BfId",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "VariantHistories",
                columns: table => new
                {
                    VariantId = table.Column<int>(type: "integer", nullable: false),
                    Revision = table.Column<int>(type: "integer", nullable: false),
                    OwnerUserId = table.Column<int>(type: "integer", nullable: false),
                    ChangedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    Operation = table.Column<string>(type: "text", nullable: false),
                    MetadataJson = table.Column<string>(type: "jsonb", nullable: false),
                    SnapshotJson = table.Column<string>(type: "jsonb", nullable: true),
                    ComponentsJson = table.Column<string>(type: "jsonb", nullable: false),
                    CalculationJson = table.Column<string>(type: "jsonb", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_VariantHistories", x => new { x.VariantId, x.Revision });
                });

            migrationBuilder.CreateTable(
                name: "ImportedMonths",
                columns: table => new
                {
                    VariantId = table.Column<int>(type: "integer", nullable: false),
                    UserId = table.Column<int>(type: "integer", nullable: false),
                    BfId = table.Column<int>(type: "integer", nullable: false),
                    SourceId = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    Month = table.Column<DateOnly>(type: "date", nullable: false),
                    FirstBatchId = table.Column<Guid>(type: "uuid", nullable: false),
                    RawMonthJson = table.Column<string>(type: "jsonb", nullable: false),
                    CanonicalJson = table.Column<string>(type: "jsonb", nullable: false),
                    CanonicalSha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ImportedMonths", x => x.VariantId);
                    table.ForeignKey(
                        name: "FK_ImportedMonths_CalcVariants_VariantId",
                        column: x => x.VariantId,
                        principalTable: "CalcVariants",
                        principalColumn: "VariantId",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ImportedMonths_ImportBatches_FirstBatchId",
                        column: x => x.FirstBatchId,
                        principalTable: "ImportBatches",
                        principalColumn: "BatchId",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ImportBatchItems",
                columns: table => new
                {
                    BatchId = table.Column<Guid>(type: "uuid", nullable: false),
                    Month = table.Column<DateOnly>(type: "date", nullable: false),
                    VariantId = table.Column<int>(type: "integer", nullable: false),
                    Repeated = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ImportBatchItems", x => new { x.BatchId, x.Month });
                    table.ForeignKey(
                        name: "FK_ImportBatchItems_ImportBatches_BatchId",
                        column: x => x.BatchId,
                        principalTable: "ImportBatches",
                        principalColumn: "BatchId",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ImportBatchItems_ImportedMonths_VariantId",
                        column: x => x.VariantId,
                        principalTable: "ImportedMonths",
                        principalColumn: "VariantId",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.UpdateData(
                table: "CalcVariants",
                keyColumn: "VariantId",
                keyValue: -2,
                column: "CalculationJson",
                value: null);

            migrationBuilder.UpdateData(
                table: "CalcVariants",
                keyColumn: "VariantId",
                keyValue: -1,
                column: "CalculationJson",
                value: null);

            migrationBuilder.CreateIndex(
                name: "IX_ImportBatches_BfId",
                table: "ImportBatches",
                column: "BfId");

            migrationBuilder.CreateIndex(
                name: "IX_ImportBatches_UserId",
                table: "ImportBatches",
                column: "UserId");

            migrationBuilder.CreateIndex(
                name: "IX_ImportBatchItems_VariantId",
                table: "ImportBatchItems",
                column: "VariantId");

            migrationBuilder.CreateIndex(
                name: "IX_ImportedMonths_FirstBatchId",
                table: "ImportedMonths",
                column: "FirstBatchId");

            migrationBuilder.CreateIndex(
                name: "IX_ImportedMonths_LogicalKey",
                table: "ImportedMonths",
                columns: new[] { "UserId", "BfId", "SourceId", "Month" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_VariantHistories_OwnerUserId",
                table: "VariantHistories",
                column: "OwnerUserId");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DO $$ BEGIN
                    IF EXISTS (SELECT 1 FROM "ImportBatches")
                       OR EXISTS (SELECT 1 FROM "VariantHistories")
                       OR EXISTS (SELECT 1 FROM "CalcVariants" WHERE "CalculationJson" IS NOT NULL)
                    THEN
                        RAISE EXCEPTION 'Откат удалит исходники импорта, историю или сохранённые расчёты. Сначала сохраните данные отдельно.';
                    END IF;
                END $$;
                """);
            migrationBuilder.DropTable(
                name: "ImportBatchItems");

            migrationBuilder.DropTable(
                name: "VariantHistories");

            migrationBuilder.DropTable(
                name: "ImportedMonths");

            migrationBuilder.DropTable(
                name: "ImportBatches");

            migrationBuilder.DropColumn(
                name: "CalculationJson",
                table: "CalcVariants");

            migrationBuilder.DropColumn(
                name: "Revision",
                table: "CalcVariants");
        }
    }
}
