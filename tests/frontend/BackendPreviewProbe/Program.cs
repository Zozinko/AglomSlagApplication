using System.Text.Json;
using ReportImport;

// An independent server reader oracle. No database/API or test account is needed.
// Input is a JSON array of {id,path,period,proxy}; result also carries the shared map.
var requests = JsonSerializer.Deserialize<List<Request>>(Console.In.ReadToEnd(), new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
var output = new List<object>();
foreach (var request in requests)
{
    try
    {
        using var file = File.OpenRead(request.Path);
        var parts = request.Period.Split('-');
        var report = MonthlyExcelReportReader.Read(file, "monthly-control.xlsx", int.Parse(parts[0]), int.Parse(parts[1]), new(request.Proxy));
        output.Add(new { request.Id, Report = report, Error = (string?)null });
    }
    catch (Exception exception)
    {
        output.Add(new { request.Id, Report = (object?)null, Error = exception.Message });
    }
}
Console.Write(JsonSerializer.Serialize(new { Specification = JsonSerializer.Deserialize<JsonElement>(PreviewSpecification.GetPreviewSpecificationJson()), Cases = output }, new JsonSerializerOptions(JsonSerializerDefaults.Web)));
record Request(string Id, string Path, string Period, bool Proxy);
