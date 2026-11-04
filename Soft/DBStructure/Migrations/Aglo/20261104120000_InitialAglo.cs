using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace DBStructure.Migrations.Aglo;

public partial class InitialAglo : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "AglomCalculations",
            columns: table => new
            {
                Id = table.Column<int>(type: "integer", nullable: false)
                    .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                UserId = table.Column<int>(type: "integer", nullable: false),
                Name = table.Column<string>(type: "text", nullable: false),
                ParentId = table.Column<int>(type: "integer", nullable: true),
                InputJson = table.Column<string>(type: "jsonb", nullable: false),
                ResultJson = table.Column<string>(type: "jsonb", nullable: false),
                CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_AglomCalculations", x => x.Id);
                table.UniqueConstraint("AK_AglomCalculations_Id_UserId", x => new { x.Id, x.UserId });
                table.CheckConstraint("CK_AglomCalculations_NotSelfParent", "\"ParentId\" IS NULL OR \"ParentId\" <> \"Id\"");
                table.ForeignKey(
                    name: "FK_AglomCalculations_ParentOwner",
                    columns: x => new { x.ParentId, x.UserId },
                    principalTable: "AglomCalculations",
                    principalColumns: new[] { "Id", "UserId" },
                    onDelete: ReferentialAction.Restrict);
            });

        migrationBuilder.CreateIndex(name: "IX_AglomCalculations_UserId", table: "AglomCalculations", column: "UserId");
        migrationBuilder.CreateIndex(name: "IX_AglomCalculations_ParentId_UserId", table: "AglomCalculations", columns: new[] { "ParentId", "UserId" });

        // Enforce the snapshot contract for SQL/bulk writes as well as ordinary EF writes.
        // A parent must already exist at insertion time. Together with immutable links,
        // this also rules out cycles inserted in one statement or concurrent commands.
        migrationBuilder.Sql("""
            CREATE FUNCTION aglo_protect_calculation() RETURNS trigger
            LANGUAGE plpgsql AS $$
            BEGIN
                IF TG_OP = 'UPDATE' THEN
                    IF ROW(NEW."Id", NEW."UserId", NEW."ParentId", NEW."InputJson", NEW."ResultJson", NEW."CreatedAt")
                       IS DISTINCT FROM
                       ROW(OLD."Id", OLD."UserId", OLD."ParentId", OLD."InputJson", OLD."ResultJson", OLD."CreatedAt") THEN
                        RAISE EXCEPTION 'Saved calculation snapshots are immutable'
                            USING ERRCODE = '23514', CONSTRAINT = 'CK_AglomCalculations_ImmutableSnapshot';
                    END IF;
                ELSIF NEW."ParentId" IS NOT NULL THEN
                    IF NEW."ParentId" = NEW."Id" THEN
                        RAISE EXCEPTION 'A calculation cannot be its own parent'
                            USING ERRCODE = '23514', CONSTRAINT = 'CK_AglomCalculations_NotSelfParent';
                    END IF;
                    IF NOT EXISTS (SELECT 1 FROM "AglomCalculations"
                                   WHERE "Id" = NEW."ParentId" AND "UserId" = NEW."UserId") THEN
                        RAISE EXCEPTION 'Parent calculation must already exist and have the same owner'
                            USING ERRCODE = '23503', CONSTRAINT = 'FK_AglomCalculations_ParentOwner';
                    END IF;
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER aglo_protect_calculation
            BEFORE INSERT OR UPDATE ON "AglomCalculations"
            FOR EACH ROW EXECUTE FUNCTION aglo_protect_calculation();
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(name: "AglomCalculations");
        migrationBuilder.Sql("DROP FUNCTION aglo_protect_calculation();");
    }
}
