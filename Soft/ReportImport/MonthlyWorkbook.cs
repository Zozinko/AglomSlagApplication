using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using System.Xml;
using System.Xml.Linq;

namespace ReportImport;

internal sealed class MonthlyWorkbook : IDisposable
{
    internal static readonly XNamespace Main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private readonly MemoryStream file = new();
    private readonly ZipArchive zip;
    private readonly Dictionary<string, string> sheets = new(StringComparer.Ordinal);
    private readonly List<string> strings = [];
    private long expandedRead;
    public string Sha256 { get; }

    public MonthlyWorkbook(Stream source)
    {
        try
        {
            CopyBounded(source, file, ImportLimits.MaxFileBytes);
            file.Position = 0;
            Sha256 = Convert.ToHexStringLower(SHA256.HashData(file));
            file.Position = 0;
            zip = new ZipArchive(file, ZipArchiveMode.Read, leaveOpen: true);
            if (zip.Entries.Count > ImportLimits.MaxEntries)
                throw new InvalidDataException("XlsxLimit: слишком много ZIP entries.");
            long total = 0;
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (var entry in zip.Entries)
            {
                if (!names.Add(entry.FullName)) throw new InvalidDataException("InvalidXlsx: повтор ZIP entry.");
                if (entry.Length > ImportLimits.MaxExpandedBytes - total)
                    throw new InvalidDataException("XlsxLimit: распакованный архив превышает 128 МиБ.");
                total += entry.Length;
            }
            var workbook = ReadXml("xl/workbook.xml");
            var relationships = ReadXml("xl/_rels/workbook.xml.rels");
            XNamespace rel = "http://schemas.openxmlformats.org/package/2006/relationships";
            XNamespace office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
            var refs = relationships.Root!.Elements(rel + "Relationship")
                .ToDictionary(x => (string)x.Attribute("Id")!, StringComparer.Ordinal);
            foreach (var sheet in workbook.Descendants(Main + "sheet"))
            {
                var name = (string?)sheet.Attribute("name");
                if (name is not ("Шлак" or "Отчетные данные")) continue;
                var id = (string?)sheet.Attribute(office + "id");
                if (id is null || !refs.TryGetValue(id, out var relationship)
                    || (string?)relationship.Attribute("TargetMode") == "External")
                    throw new InvalidDataException($"InvalidXlsx: недопустимая связь листа {name}.");
                var target = (string?)relationship.Attribute("Target") ?? "";
                var uri = new Uri(new Uri("https://report.invalid/xl/workbook.xml"), target);
                var path = Uri.UnescapeDataString(uri.AbsolutePath.TrimStart('/'));
                if (uri.Host != "report.invalid" || !path.StartsWith("xl/worksheets/", StringComparison.Ordinal)
                    || !path.EndsWith(".xml", StringComparison.Ordinal) || !sheets.TryAdd(name, path))
                    throw new InvalidDataException($"InvalidXlsx: недопустимый путь/повтор листа {name}.");
            }
            if (zip.GetEntry("xl/sharedStrings.xml") is not null)
                foreach (var item in ReadXml("xl/sharedStrings.xml").Descendants(Main + "si"))
                    strings.Add(string.Concat(item.Descendants(Main + "t").Select(t => t.Value)));
        }
        catch
        {
            file.Dispose();
            throw;
        }
    }

    public MonthColumn ReadMonth(string name, string period, int headerRow)
    {
        if (!sheets.TryGetValue(name, out var path))
            throw new InvalidDataException($"TemplateMismatch: отсутствует лист «{name}».");
        var document = ReadXml(path);
        if (document.Root?.Name != Main + "worksheet")
            throw new InvalidDataException($"TemplateMismatch: формат листа «{name}» не поддерживается.");
        var cells = new Dictionary<string, XElement>(StringComparer.Ordinal);
        foreach (var cell in document.Descendants(Main + "sheetData").Elements(Main + "row").Elements(Main + "c"))
        {
            var address = (string?)cell.Attribute("r");
            if (address is null || !cells.TryAdd(address, cell))
                throw new InvalidDataException($"InvalidXlsx: отсутствующий/повторный адрес на листе {name}.");
        }
        // C/D are never candidates, including when they contain the requested text.
        var matches = Enumerable.Range(5, 222).Select(ColumnName)
            .Where(col => cells.TryGetValue($"{col}{headerRow}", out var c) && Text(c) == period).ToArray();
        if (matches.Length != 1)
            throw new InvalidDataException($"MonthNotFound: {name}, строка {headerRow}: {period} должен встречаться ровно один раз в E:HR; найдено {matches.Length}.");
        return new MonthColumn(name, matches[0], cells, Text);
    }

    private string? Text(XElement cell)
    {
        var raw = (string?)cell.Element(Main + "v");
        return (string?)cell.Attribute("t") switch
        {
            "s" => int.TryParse(raw, NumberStyles.None, CultureInfo.InvariantCulture, out var index)
                && index >= 0 && index < strings.Count ? strings[index]
                : throw new InvalidDataException("InvalidXlsx: неверный индекс sharedStrings."),
            "inlineStr" => string.Concat(cell.Descendants(Main + "t").Select(x => x.Value)),
            _ => raw
        };
    }

    private XDocument ReadXml(string path)
    {
        var entry = zip.GetEntry(path) ?? throw new InvalidDataException($"InvalidXlsx: отсутствует {path}.");
        if (entry.Length > ImportLimits.MaxXmlBytes)
            throw new InvalidDataException($"XlsxLimit: XML {path} превышает 32 МиБ.");
        using var input = entry.Open();
        using var data = new MemoryStream();
        var count = CopyBounded(input, data, Math.Min(ImportLimits.MaxXmlBytes, ImportLimits.MaxExpandedBytes - expandedRead));
        expandedRead += count;
        data.Position = 0;
        using var reader = XmlReader.Create(data, new XmlReaderSettings
        {
            DtdProcessing = DtdProcessing.Prohibit,
            XmlResolver = null,
            MaxCharactersInDocument = ImportLimits.MaxXmlBytes
        });
        return XDocument.Load(reader, LoadOptions.None);
    }

    private static long CopyBounded(Stream input, Stream output, long limit)
    {
        byte[] buffer = new byte[81920];
        long total = 0;
        int count;
        while ((count = input.Read(buffer)) != 0)
        {
            if (count > limit - total) throw new InvalidDataException("XlsxLimit: превышен лимит размера данных.");
            output.Write(buffer, 0, count);
            total += count;
        }
        return total;
    }

    private static string ColumnName(int value)
    {
        var result = "";
        while (value > 0) { value--; result = (char)('A' + value % 26) + result; value /= 26; }
        return result;
    }

    public void Dispose() { zip.Dispose(); file.Dispose(); }
}

internal sealed class MonthColumn(string name, string column,
    IReadOnlyDictionary<string, XElement> cells, Func<XElement, string?> text)
{
    public string Name => name;
    public string Address(int row) => $"{column}{row}";
    public string? Label(int row) => cells.TryGetValue($"A{row}", out var c) ? text(c) : null;
    public string? Unit(int row) => cells.TryGetValue($"D{row}", out var c) ? text(c) : null;

    public (double? Number, SourceCell Source) Read(int row)
    {
        var source = new SourceCell { Sheet = name, Address = Address(row) };
        if (!cells.TryGetValue(source.Address, out var cell)) return (null, source);
        source.RawValue = (string?)cell.Element(MonthlyWorkbook.Main + "v");
        var formula = cell.Element(MonthlyWorkbook.Main + "f");
        source.HasFormula = formula is not null;
        source.Formula = formula?.Value;
        var type = (string?)cell.Attribute("t");
        if (type == "e") source.Status = "excelError";
        else if (source.HasFormula && string.IsNullOrWhiteSpace(source.RawValue)) source.Status = "missingFormulaCache";
        else if (type is not (null or "n")) source.Status = "invalidNumber";
        else if (string.IsNullOrWhiteSpace(source.RawValue)) source.Status = "blank";
        else if (double.TryParse(source.RawValue, NumberStyles.Float, CultureInfo.InvariantCulture, out var number)
                 && double.IsFinite(number))
        { source.Status = "number"; return (number, source); }
        else source.Status = "invalidNumber";
        return (null, source);
    }
}

internal sealed record TemplateRow(int Row, string Label, string? Unit);
internal static class ReportTemplate
{
    public static readonly Dictionary<string, List<TemplateRow>> Rows = Load();
    private static Dictionary<string, List<TemplateRow>> Load()
    {
        using var stream = typeof(ReportTemplate).Assembly.GetManifestResourceStream("ReportImport.ReportTemplate.json")!;
        return JsonSerializer.Deserialize<Dictionary<string, List<TemplateRow>>>(stream)!;
    }
    public static void Validate(MonthColumn sheet)
    {
        foreach (var row in Rows[sheet.Name])
        {
            if (sheet.Label(row.Row)?.Trim() != row.Label.Trim()
                || row.Unit is not null && sheet.Unit(row.Row)?.Trim() != row.Unit.Trim())
                throw new InvalidDataException($"TemplateMismatch: {sheet.Name}!A{row.Row}: ожидается «{row.Label}»"
                    + (row.Unit is null ? "" : $", единица D{row.Row}=«{row.Unit}»")
                    + ". Проверьте перестановку строк и версию шаблона.");
        }
    }
}
