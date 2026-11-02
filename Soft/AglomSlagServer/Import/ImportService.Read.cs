using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace AglomSlagServer.Import;

public sealed partial class ImportService
{
    public async Task<ImportReceipt> ReadAsync(Guid batchId, CancellationToken ct)
    {
        var userId = actor.UserId;
        var admin = actor.Admin;
        await using var context = await contexts.CreateDbContextAsync(ct);
        // Projection deliberately excludes original bytea, including for administrators.
        var batch = await context.ImportBatches.AsNoTracking()
            .Where(x => x.BatchId == batchId && (admin || x.UserId == userId))
            .Select(x => new
            {
                x.BatchId, x.CreatedAt, x.SourceId, x.BfId, x.FileName, x.FileFormat, x.FileSha256,
                FileBytes = x.OriginalBytes.Length, x.UseAgglomerateScreeningsProxy,
                Items = x.Items.Select(i => new { i.Month, i.VariantId, i.Repeated,
                    i.ImportedMonth.FirstBatchId, i.ImportedMonth.RawMonthJson }).ToList()
            }).SingleOrDefaultAsync(ct);
        if (batch is null) throw Failure(404, "IMPORT_NOT_FOUND", "Партия не найдена или недоступна.");
        return new ImportReceipt(batch.BatchId, batch.CreatedAt,
            new ImportSourceMetadata(batch.SourceId, batch.BfId, batch.FileName, batch.FileFormat,
                batch.FileSha256, batch.FileBytes, batch.UseAgglomerateScreeningsProxy),
            batch.Items.OrderBy(x => x.Month).Select(i => new ImportMonthReceipt(
                i.Month.ToString("yyyy-MM", CultureInfo.InvariantCulture), "month", i.VariantId, i.Repeated,
                i.FirstBatchId, JsonSerializer.Deserialize<JsonElement>(i.RawMonthJson))).ToList());
    }
}
