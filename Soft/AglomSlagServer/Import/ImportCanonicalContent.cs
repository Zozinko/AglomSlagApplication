using System.Security.Cryptography;
using System.Text.Json;
using ReportImport;

namespace AglomSlagServer.Import;

internal static class ImportCanonicalContent
{
    // Whole-workbook metadata, source coordinates and formula text cannot identify
    // a month: a different month's edit changes all of those workbook hashes.
    public static (string Json, string Sha256) Create(MonthImportResult report)
    {
        var content = JsonSerializer.SerializeToElement(new
        {
            report.Period,
            report.DatePrecision,
            report.BasePeriod,
            report.UserComment,
            UnknownReportFields = report.ExtensionData,
            FieldStates = report.CellSources.OrderBy(x => x.Field, StringComparer.Ordinal)
                .ThenBy(x => x.RowId, StringComparer.Ordinal).Select(x => new
                {
                    x.Field, x.RowId, x.Origin, x.RuleId, x.Unit,
                    States = x.Cells.Select(c => c.Status).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray()
                }).ToArray(),
            Diagnostics = report.Issues.OrderBy(x => x.Code, StringComparer.Ordinal).ThenBy(x => x.RowId, StringComparer.Ordinal)
                .Select(x => new { x.Code, x.Severity, x.RowId, MissingFields = x.MissingFields.Order(StringComparer.Ordinal).ToArray() }).ToArray()
        });
        // Preserve the exact legacy canonical document when corrections are absent/empty.
        if (report.Corrections is { Count: > 0 })
        {
            var extended = System.Text.Json.Nodes.JsonNode.Parse(content.GetRawText())!.AsObject();
            extended["Corrections"] = JsonSerializer.SerializeToNode(report.Corrections
                .OrderBy(c => c.Field, StringComparer.Ordinal).ThenBy(c => c.RowId, StringComparer.Ordinal));
            content = JsonSerializer.SerializeToElement(extended);
        }
        using var output = new MemoryStream();
        using (var writer = new Utf8JsonWriter(output)) WriteSorted(writer, content);
        var bytes = output.ToArray();
        return (System.Text.Encoding.UTF8.GetString(bytes), Convert.ToHexStringLower(SHA256.HashData(bytes)));
    }

    private static void WriteSorted(Utf8JsonWriter writer, JsonElement value)
    {
        switch (value.ValueKind)
        {
            case JsonValueKind.Object:
                writer.WriteStartObject();
                foreach (var property in value.EnumerateObject().OrderBy(p => p.Name, StringComparer.Ordinal))
                { writer.WritePropertyName(property.Name); WriteSorted(writer, property.Value); }
                writer.WriteEndObject();
                break;
            case JsonValueKind.Array:
                writer.WriteStartArray();
                foreach (var item in value.EnumerateArray()) WriteSorted(writer, item);
                writer.WriteEndArray();
                break;
            default: value.WriteTo(writer); break;
        }
    }
}
