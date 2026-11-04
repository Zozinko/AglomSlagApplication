using DBStructure.SeedData.Aglo;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace DBStructure.Migrations.Aglo;

public partial class SeedAgloDemoCalculations : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        foreach (var row in AgloDemoV1.Rows())
            migrationBuilder.InsertData(
                table: "AglomCalculations",
                columns: new[] { "Id", "UserId", "Name", "ParentId", "InputJson", "ResultJson", "CreatedAt" },
                columnTypes: new[] { "integer", "integer", "text", "integer", "jsonb", "jsonb", "timestamp with time zone" },
                values: new object[] { row.Id, row.UserId, row.Name, null, row.InputJson, row.ResultJson, row.CreatedAt });
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DeleteData(table: "AglomCalculations", keyColumn: "Id", keyValue: -1);
        migrationBuilder.DeleteData(table: "AglomCalculations", keyColumn: "Id", keyValue: -2);
    }
}
