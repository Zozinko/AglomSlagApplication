using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Xml.Linq;
using ReportImport;
using SlagModeSolver.DTOs.Periods;

var fixture = File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "monthly-control.xlsx"));
var errors = new List<string>();
var checks = 0;
XNamespace main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
var controls = new[]
{
    new Control(2008, 1, "E", 3367.93, 306, 489.1, 102.32, 34.96, .65, 1687.3, 1032.6, 29.5, 1450, .022),
    new Control(2025, 11, "HK", 3789.01, 269.64, 374.7, 207.504, 41.38, .52, 1645.7, 996.5, 32.2, 1450, .024),
    new Control(2026, 6, "HR", 4102.1, 240.5, 372.7, 192.5, 42.36, .54, 1654.6, 919.8, 30.6, 1456, .026)
};

Test("preserved original XML cell counts, caches and SHA-256", () =>
{
    using var zip = new ZipArchive(new MemoryStream(fixture));
    foreach (var (part, cells, formulas) in new[] { ("sheet1", 80, 45), ("sheet5", 1448, 1026) })
    {
        using var stream = zip.GetEntry($"xl/worksheets/{part}.xml")!.Open();
        var xml = XDocument.Load(stream);
        Equal(xml.Descendants(main + "c").Count(), cells, part + " original retained cells");
        Equal(xml.Descendants(main + "f").Count(), formulas, part + " original retained formula caches");
    }
    Equal(Convert.ToHexStringLower(SHA256.HashData(fixture)),
        "c087500da01c7039b53101b94bbf4b0df108f80bb95e50f1ad61789008d15477", "fixture origin hash");
});

foreach (var c in controls)
{
    Test($"{c.Year}-{c.Month:D2}: independent source controls, null/zero and explicit proxy", () =>
    {
        var raw = Read(fixture, c);
        CheckPeriod(raw, c);
        Equal(raw.DatePrecision, "month", "monthly precision");
        Equal(raw.CellSources.Count, 392, "42 scalars + material cells, Zn derivations and reference cells");
        Equal(raw.BasePeriod.Fluxes[0].Amount, (double?)0, "limestone confirmed zero");
        var limestone = raw.CellSources.Single(x => x.Field == "Fluxes[mmk.dp1.flux.limestone].Amount");
        Equal(limestone.Cells[0].Status, "blank", "original limestone remains blank");
        Equal(limestone.Cells[1].RawValue, "0", "independent explicit zero");
        Equal(raw.BasePeriod.IronOreMaterials[16].Composition.Fe, null, "screenings remain unknown by default");
        Equal(raw.BasePeriod.IronOreMaterials[0].MoisturePct, null, "unmapped moisture stays unknown");
        Equal(raw.BasePeriod.IronOreMaterials[0].Reducibility, null, "unmapped reducibility stays unknown");
        Check(raw.Issues.Any(i => i.Code == "MissingChemicalAnalysis" && i.RowId == "mmk.dp1.ore.agglomerate-screenings"), "missing analysis blocks");
        Check(!raw.Issues.Any(i => i.Code == "AgglomerateScreeningsProxy"), "no implicit proxy");
        Near(raw.BasePeriod.IronOreMaterials[0].Composition.Zn, c.ZnO * 65.38 / 81.379, "ZnO to elemental Zn");
        Equal(raw.CellSources.Single(x => x.Field == "IronOreMaterials[mmk.dp1.ore.af2].Composition.Zn").RuleId, "ZnO-to-Zn.v1", "Zn conversion provenance");
        var assumed = Read(fixture, c, true);
        Check(!assumed.HasBlockingIssues, "explicit proxy yields complete source input");
        Equal(assumed.Issues.Count(i => i.Code == "AgglomerateScreeningsProxy"), 1, "proxy warning retained");
        Equal(assumed.Issues.Count, c.Year == 2008 ? 4 : 5, "reference warnings count");
        var sources = assumed.BasePeriod.IronOreMaterials.Take(6).Where(m => m.Amount > 0).ToArray();
        foreach (var property in typeof(ChemicalCompositionV1).GetProperties().Where(p => p.PropertyType == typeof(double?)))
        {
            double Value(MaterialDataV1 m) => (double)property.GetValue(m.Composition)!;
            var weighted = sources.Sum(m => m.Amount!.Value * Value(m)) / sources.Sum(m => m.Amount!.Value);
            Near((double?)property.GetValue(assumed.BasePeriod.IronOreMaterials[16].Composition), weighted, "weighted " + property.Name);
            var trace = assumed.CellSources.Single(s => s.Field == $"IronOreMaterials[mmk.dp1.ore.agglomerate-screenings].Composition.{property.Name}");
            Equal(trace.Origin, "assumption", "assumption origin");
            Check(trace.Cells.Count >= 5, "blank source plus analysis/rate sources retained");
        }
        var reloaded = JsonRead(MonthlyReportJson.Serialize(assumed));
        Check(!reloaded.HasBlockingIssues, "complete JSON remains complete");
    });
}

Test("positive missing analysis, partial screenings and zero-rate null analyses", () =>
{
    var blank = Mutate("sheet5", x => Cell(x, "E53").Element(main + "v")!.Remove());
    var imported = Read(blank, controls[0], true);
    Equal(imported.BasePeriod.IronOreMaterials[0].Composition.Fe, null, "active missing Fe not zero");
    Check(imported.HasBlockingIssues, "active missing analysis blocks");
    Check(!imported.Issues.Any(i => i.Code == "AgglomerateScreeningsProxy"), "incomplete source cannot feed proxy");
    var partial = Mutate("sheet5", x => Number(x, "E293", "57"));
    var partialResult = Read(partial, controls[0], true);
    Equal(partialResult.BasePeriod.IronOreMaterials[16].Composition.Fe, (double?)57, "partial analysis retained");
    Check(partialResult.HasBlockingIssues && !partialResult.Issues.Any(i => i.Code == "AgglomerateScreeningsProxy"), "partial screenings not replaced");
    var unused = Mutate("sheet5", x => { for (var row = 68; row <= 82; row++) Cell(x, $"E{row}").Remove(); });
    var unusedResult = Read(unused, controls[0], true);
    Equal(unusedResult.BasePeriod.IronOreMaterials[1].Amount, (double?)0, "unused AF3 zero");
    Equal(unusedResult.BasePeriod.IronOreMaterials[1].Composition.Fe, null, "unused AF3 analysis unknown");
    Check(!unusedResult.Issues.Any(i => i.RowId == "mmk.dp1.ore.af3"), "unused missing analysis does not block");
});

Test("formula cache absence and Excel error remain separate blocking states", () =>
{
    foreach (var (kind, code) in new[] { ("missing", "MissingFormulaCache"), ("error", "ExcelCellError") })
    {
        var mutated = Mutate("sheet1", x =>
        {
            var cell = Cell(x, "E17");
            if (kind == "missing") cell.Element(main + "v")!.Remove();
            else { cell.SetAttributeValue("t", "e"); cell.Element(main + "v")!.Value = "#VALUE!"; }
        });
        var result = Read(mutated, controls[0], true);
        Equal(result.BasePeriod.ProductivityTDay, null, "invalid cache is unavailable");
        Check(result.Issues.Any(i => i.Code == code && i.Severity == "Blocking"), code);
        var json = JsonNode.Parse(MonthlyReportJson.Serialize(result))!;
        json["Issues"] = new JsonArray();
        var restored = JsonRead(json.ToJsonString());
        Check(restored.Issues.Any(i => i.Code == code && i.Severity == "Blocking"), "JSON removed issues restored: " + code);
    }
    var textNumeric = Mutate("sheet1", x => { var c = Cell(x, "E17"); c.SetAttributeValue("t", "inlineStr"); c.RemoveNodes(); c.Add(new XElement(main + "is", new XElement(main + "t", "3367.93"))); });
    Check(Read(textNumeric, controls[0]).Issues.Any(i => i.Code == "InvalidNumericCell"), "text number not silently accepted");
});

Test("template labels, units, reordered rows and reserve fields", () =>
{
    Reject(() => Read(Mutate("sheet5", x => Cell(x, "A53").Element(main + "is")!.Element(main + "t")!.Value = "Changed Fe"), controls[0]), "TemplateMismatch");
    Reject(() => Read(Mutate("sheet1", x => Cell(x, "D17").Element(main + "is")!.Element(main + "t")!.Value = "kg/hour"), controls[0]), "TemplateMismatch");
    Reject(() => Read(Mutate("sheet5", x =>
    {
        var first = Cell(x, "A53").Element(main + "is")!.Element(main + "t")!;
        var second = Cell(x, "A54").Element(main + "is")!.Element(main + "t")!;
        (first.Value, second.Value) = (second.Value, first.Value);
    }), controls[0]), "TemplateMismatch");
    Reject(() => Read(Mutate("sheet5", x => Number(x, "E44", "0")), controls[0]), "UnsupportedReserve");
    var falseZero = Mutate("sheet1", x => Number(x, "E41", "5"));
    var noFallback = Read(falseZero, controls[0]);
    Equal(noFallback.BasePeriod.Fluxes[0].Amount, null, "nonzero second-source limestone cannot replace blank");
    Check(noFallback.HasBlockingIssues, "unconfirmed limestone blocks");
});

Test("C/D are excluded and duplicate historical headers are rejected", () =>
{
    foreach (var excluded in new[] { "C5", "D5" })
    {
        var excludedOnly = Mutate("sheet5", x => { var e = Cell(x, "E5"); var c = new XElement(e); c.SetAttributeValue("r", excluded); e.Parent!.Add(c); e.Remove(); });
        Reject(() => Read(excludedOnly, controls[0]), "MonthNotFound");
    }
    var duplicate = Mutate("sheet5", x => { var e = Cell(x, "E5"); var f = new XElement(e); f.SetAttributeValue("r", "F5"); e.Parent!.Add(f); });
    Reject(() => Read(duplicate, controls[0]), "MonthNotFound");
});

Test("JSON version, scenario confusion, null sections and invalid physical numbers", () =>
{
    var good = JsonNode.Parse(MonthlyReportJson.Serialize(Read(fixture, controls[0], true)))!;
    foreach (var version in new[] { "aglocharge.monthly.v2", "aglomslag.scenario.v1" })
    {
        var bad = good.DeepClone(); bad["SchemaVersion"] = version;
        Reject(() => JsonRead(bad.ToJsonString()), "UnsupportedMonthlySchema");
    }
    var scenario = good.DeepClone(); scenario.AsObject().Remove("BasePeriod"); scenario["Base"] = new JsonObject();
    Reject(() => JsonRead(scenario.ToJsonString()), "InvalidMonthlyJson");
    foreach (var path in new[] { "Blast", "Slag", "HotMetal", "Coke", "IronOreMaterials", "Fluxes" })
    {
        var bad = good.DeepClone(); bad["BasePeriod"]![path] = null;
        Reject(() => JsonRead(bad.ToJsonString()), "InvalidMonthlyJson");
    }
    var badAsh = good.DeepClone(); badAsh["BasePeriod"]!["Coke"]!["AshComposition"] = null;
    Reject(() => JsonRead(badAsh.ToJsonString()), "InvalidMonthlyJson");
    foreach (var property in new[] { "Fe", "Cr", "Zn" })
    {
        var bad = good.DeepClone(); bad["BasePeriod"]!["Coke"]!["AshComposition"]![property] = 101;
        Reject(() => JsonRead(bad.ToJsonString()), "InvalidMonthlyJson");
    }
    var badCr = good.DeepClone(); badCr["BasePeriod"]!["HotMetal"]!["Cr"] = -1;
    Reject(() => JsonRead(badCr.ToJsonString()), "InvalidMonthlyJson");
    var badRow = good.DeepClone(); badRow["BasePeriod"]!["IronOreMaterials"]![0]!["RowId"] = null;
    Equal(JsonRead(badRow.ToJsonString()).BasePeriod.IronOreMaterials[0].RowId, "mmk.dp1.ore.af2", "null RowId restored without NRE");
});

Test("malformed provenance is rejected before legacy adaptation", () =>
{
    var valid = JsonNode.Parse(MonthlyReportJson.Serialize(Read(fixture, controls[0], true)))!;
    var nullSource = valid.DeepClone(); nullSource["CellSources"] = new JsonArray((JsonNode?)null);
    Reject(() => JsonRead(nullSource.ToJsonString()), "InvalidMonthlyJson");
    var nullAddress = valid.DeepClone(); nullAddress["Provenance"]!["ProductivityTDay"] = null;
    Reject(() => JsonRead(nullAddress.ToJsonString()), "InvalidMonthlyJson");
});

Test("unknown JSON fields survive at every contract level", () =>
{
    var root = JsonNode.Parse(MonthlyReportJson.Serialize(Read(fixture, controls[0], true)))!;
    var objects = new[] { root, root["BasePeriod"]!, root["BasePeriod"]!["Blast"]!, root["BasePeriod"]!["TopGas"]!,
        root["BasePeriod"]!["Slag"]!, root["BasePeriod"]!["HotMetal"]!, root["BasePeriod"]!["Coke"]!,
        root["BasePeriod"]!["Coke"]!["AshComposition"]!, root["BasePeriod"]!["IronOreMaterials"]![0]!,
        root["BasePeriod"]!["IronOreMaterials"]![0]!["Composition"]!, root["BasePeriod"]!["Fluxes"]![0]!,
        root["CellSources"]![0]!, root["CellSources"]![0]!["Cells"]![0]!, root["Issues"]![0]! };
    for (var i = 0; i < objects.Length; i++) objects[i]["FutureData"] = new JsonObject { ["index"] = i, ["nested"] = new JsonArray(1, "x", null) };
    var after = JsonNode.Parse(MonthlyReportJson.Serialize(JsonRead(root.ToJsonString())))!;
    Check(JsonNode.DeepEquals(root, after), "entire JSON including all unknown extensions round trips");
});

Test("JSON material reordering preserves canonical flux/proxy semantics", () =>
{
    var original = Read(fixture, controls[1], true);
    var root = JsonNode.Parse(MonthlyReportJson.Serialize(original))!;
    foreach (var name in new[] { "IronOreMaterials", "Fluxes" })
    {
        var values = root["BasePeriod"]![name]!.AsArray().Reverse().Select(x => x!.DeepClone()).ToArray();
        root["BasePeriod"]![name] = new JsonArray(values);
    }
    var after = JsonRead(root.ToJsonString());
    Equal(string.Join(',', after.BasePeriod.Fluxes.Select(m => m.RowId)), string.Join(',', original.BasePeriod.Fluxes.Select(m => m.RowId)), "canonical flux ordering");
    Equal(string.Join(',', after.BasePeriod.IronOreMaterials.Select(m => m.RowId)), string.Join(',', original.BasePeriod.IronOreMaterials.Select(m => m.RowId)), "canonical ore ordering");
    Near(after.BasePeriod.IronOreMaterials[16].Composition.Fe, original.BasePeriod.IronOreMaterials[16].Composition.Fe!.Value, "same proxy after reversed JSON");
});

Test("JSON cannot clear missing analyses, blank-source contradictions or cache states", () =>
{
    var root = JsonNode.Parse(MonthlyReportJson.Serialize(Read(fixture, controls[0])))!;
    root["Issues"] = new JsonArray();
    Check(JsonRead(root.ToJsonString()).HasBlockingIssues, "removed missing-analysis issue restored from nulls");
    var full = JsonNode.Parse(MonthlyReportJson.Serialize(Read(fixture, controls[0], true)))!;
    var source = full["CellSources"]!.AsArray().Single(x => x!["Field"]!.GetValue<string>() == "ProductivityTDay")!["Cells"]![0]!;
    source["Status"] = "blank"; source["HasFormula"] = false; source["Formula"] = null; source["RawValue"] = null;
    Reject(() => JsonRead(full.ToJsonString()), "InvalidMonthlyJson");
    source["Status"] = "missingFormulaCache"; source["HasFormula"] = true;
    full["Issues"] = new JsonArray();
    Check(JsonRead(full.ToJsonString()).Issues.Any(i => i.Code == "MissingFormulaCache" && i.Severity == "Blocking"), "numeric target does not erase cache blocker");
    var legacyUnknown = JsonNode.Parse(MonthlyReportJson.Serialize(Read(fixture, controls[0], true)))!;
    var cell = legacyUnknown["CellSources"]![0]!["Cells"]![0]!;
    cell["Status"] = "legacyCacheStatusUnavailable"; cell["RawValue"] = null;
    var known = JsonRead(legacyUnknown.ToJsonString());
    Equal(known.CellSources[0].Cells[0].Status, "legacyCacheStatusUnavailable", "legacy unknown cache stays explicit");
});

Test("monthly legacy adapter restores IDs, missing zero placeholders and assumption warning", () =>
{
    var root = JsonNode.Parse(MonthlyReportJson.Serialize(Read(fixture, controls[0])))!;
    var missing = root["BasePeriod"]!["IronOreMaterials"]![16]!["Composition"]!.AsObject();
    foreach (var key in missing.Select(p => p.Key).ToArray()) missing[key] = 0;
    foreach (var issue in root["Issues"]!.AsArray().Where(i => i!["Code"]!.GetValue<string>() == "MissingChemicalAnalysis"))
        issue!.AsObject().Remove("RowId");
    foreach (var name in new[] { "IronOreMaterials", "Fluxes" })
        foreach (var material in root["BasePeriod"]![name]!.AsArray()) material!.AsObject().Remove("RowId");
    var legacy = JsonRead(root.ToJsonString());
    Equal(legacy.BasePeriod.IronOreMaterials[16].Composition.Fe, null, "explicit legacy missing zero restored to null");
    Equal(legacy.BasePeriod.Fluxes[0].RowId, "mmk.dp1.flux.limestone", "legacy material key assigned");
    var proxy = JsonNode.Parse(MonthlyReportJson.Serialize(Read(fixture, controls[0], true)))!;
    proxy["Issues"] = new JsonArray();
    Check(JsonRead(proxy.ToJsonString()).Issues.Any(i => i.Code == "AgglomerateScreeningsProxy"), "assumption warning restored");
    proxy["BasePeriod"]!["IronOreMaterials"]![16]!["Composition"]!["Fe"] = 1;
    Reject(() => JsonRead(proxy.ToJsonString()), "InvalidMonthlyJson");
});

Test("ZIP/XML limits, duplicate entries, duplicate cells and DTD", () =>
{
    Reject(() => Read(new byte[checked((int)ImportLimits.MaxFileBytes + 1)], controls[0]), "XlsxLimit");
    using var archive = new MemoryStream();
    using (var zip = new ZipArchive(archive, ZipArchiveMode.Create, true))
        for (var i = 0; i <= ImportLimits.MaxEntries; i++) zip.CreateEntry($"entry{i}");
    Reject(() => Read(archive.ToArray(), controls[0]), "XlsxLimit");
    var hugeXml = Rewrite(zip => zip["xl/workbook.xml"] = Encoding.UTF8.GetBytes(new string(' ', checked((int)ImportLimits.MaxXmlBytes + 1))));
    Reject(() => Read(hugeXml, controls[0]), "XlsxLimit");
    var hugeExpanded = Rewrite(zip =>
    {
        var block = new byte[32 * 1024 * 1024];
        for (var i = 0; i < 4; i++) zip[$"expanded{i}"] = block;
    });
    Reject(() => Read(hugeExpanded, controls[0]), "XlsxLimit");
    var dtd = Rewrite(zip => zip["xl/workbook.xml"] = Encoding.UTF8.GetBytes("<!DOCTYPE workbook [<!ENTITY x 'x'>]><workbook/>"));
    RejectAny(() => Read(dtd, controls[0]), "DTD disabled");
    var duplicate = Mutate("sheet1", x => { var c = Cell(x, "E17"); c.Parent!.Add(new XElement(c)); });
    Reject(() => Read(duplicate, controls[0]), "InvalidXlsx");
    using var duplicates = new MemoryStream();
    using (var zip = new ZipArchive(duplicates, ZipArchiveMode.Create, true)) { zip.CreateEntry("same"); zip.CreateEntry("same"); }
    Reject(() => Read(duplicates.ToArray(), controls[0]), "InvalidXlsx");
});

Test("corrections: full missing analysis, oxide units and unchanged cell evidence", () =>
{
    var report = Read(fixture, controls[0]);
    var evidence = JsonSerializer.Serialize(report.CellSources);
    var row = report.BasePeriod.IronOreMaterials[16].RowId;
    using var specification = JsonDocument.Parse(PreviewSpecification.GetPreviewSpecificationJson());
    var material = specification.RootElement.GetProperty("materials").EnumerateArray().Single(m => m.GetProperty("rowId").GetString() == row);
    var edits = material.GetProperty("composition").EnumerateArray().Select(f =>
    {
        var field = f.GetProperty("field").GetString()!;
        return Edit("Composition." + field, field == "Fe" ? 57 : field == "ZnO" ? .05 : 0, row);
    }).ToArray();
    ImportCorrections.ApplyAndRevalidate(report, edits, false);
    Check(!report.HasBlockingIssues, "all explicitly filled analysis fields unblock without proxy");
    Equal(JsonSerializer.Serialize(report.CellSources), evidence, "raw cells, formulas, units and source origins unchanged");
    Near(report.BasePeriod.IronOreMaterials[16].Composition.Zn, .05 * 65.38 / 81.379, "input ZnO is converted to elemental Zn");
    Equal(report.Corrections!.Count, 15, "every explicit physical input audited");
    Check(report.Corrections.All(c => c.OriginalValue is null && c.Reason == "Проверено по лабораторному журналу"), "missing original values and reason retained");
    Check(!report.Issues.Any(i => i.Code == "AgglomerateScreeningsProxy"), "filled analysis is not an assumption");
    Reject(() => JsonRead(MonthlyReportJson.Serialize(report)), "UploadedCorrectionsNotAllowed");
});

Test("corrections: invalid range, NaN and formula-cache absence resolve only the edited cells", () =>
{
    foreach (var kind in new[] { "negative", "NaN", "formula" })
    {
        var bytes = Mutate("sheet1", x =>
        {
            var cell = Cell(x, "E17");
            if (kind == "formula") cell.Element(main + "v")!.Remove();
            else cell.Element(main + "v")!.Value = kind == "negative" ? "-3" : "NaN";
        });
        var report = Read(bytes, controls[0]);
        var evidence = JsonSerializer.Serialize(report.CellSources.Where(s => s.RowId != "mmk.dp1.ore.agglomerate-screenings"));
        ImportCorrections.ApplyAndRevalidate(report, [Edit("ProductivityTDay", 3400)], true);
        Check(!report.HasBlockingIssues, kind + " corrected source and explicit proxy are complete");
        Near(report.BasePeriod.ProductivityTDay, 3400, "corrected number");
        Equal(JsonSerializer.Serialize(report.CellSources.Where(s => s.RowId != "mmk.dp1.ore.agglomerate-screenings")), evidence, "original cell evidence unchanged: " + kind);
        Equal(report.Corrections![0].OriginalValue, kind == "negative" ? (double?)-3 : null, "original unavailable values are not invented");
    }
    var unrelated = Read(Mutate("sheet1", x => Cell(x, "E17").Element(main + "v")!.Remove()), controls[0]);
    ImportCorrections.ApplyAndRevalidate(unrelated, [Edit("Blast.PressureAti", 2)], false);
    Check(unrelated.Issues.Any(i => i.Code == "MissingFormulaCache" && i.Severity == "Blocking"), "another corrected scalar cannot erase original cache blocker");
});

Test("corrections: monthly JSON defers physical checks but retains schema/identity and duplicate rejection", () =>
{
    var root = JsonNode.Parse(MonthlyReportJson.Serialize(Read(fixture, controls[0], true)))!;
    root["BasePeriod"]!["Blast"]!["PressureAti"] = -5;
    Reject(() => JsonRead(root.ToJsonString()), "InvalidMonthlyJson");
    var raw = RawJson(root);
    ImportCorrections.ApplyAndRevalidate(raw, [Edit("Blast.PressureAti", 2.5)], true);
    Check(!raw.HasBlockingIssues, "invalid JSON scalar can be corrected before physical validation");
    Equal(raw.Corrections![0].OriginalValue, (double?)-5, "invalid physical original retained separately");
    root["BasePeriod"]!["Blast"]!["PressureAti"] = 2;
    root["BasePeriod"]!["Slag"]!["CaO"] = 101;
    var chemistry = RawJson(root);
    ImportCorrections.ApplyAndRevalidate(chemistry, [Edit("Slag.CaO", 35)], true);
    Check(!chemistry.HasBlockingIssues, "percentage range correction accepted before physical validation");
    root["DatePrecision"] = "day";
    Reject(() => RawJson(root), "UnsupportedMonthlySchema");
    root["DatePrecision"] = "month";
    root["Corrections"] = new JsonArray();
    Reject(() => RawJson(root), "UploadedCorrectionsNotAllowed");
    var duplicate = "{\"SchemaVersion\":\"aglocharge.monthly.v1\",\"SchemaVersion\":\"aglocharge.monthly.v1\"}";
    Reject(() => MonthlyReportJson.ReadForCorrections(new MemoryStream(Encoding.UTF8.GetBytes(duplicate))), "повтор JSON");
});

Test("corrections: Amount rechecks active analysis, control totals and explicit proxy dependencies", () =>
{
    var unused = Read(Mutate("sheet5", x => { for (var row = 68; row <= 82; row++) Cell(x, $"E{row}").Remove(); }), controls[0]);
    ImportCorrections.ApplyAndRevalidate(unused, [Edit("Amount", 1, "mmk.dp1.ore.af3")], false);
    Check(unused.Issues.Any(i => i.Code == "MissingChemicalAnalysis" && i.RowId == "mmk.dp1.ore.af3"), "activating unused material requires its full analysis");
    Check(unused.Issues.Any(i => i.Code == "OreRateMismatch"), "changed ore sum independently checked");
    var zero = Read(fixture, controls[0]);
    ImportCorrections.ApplyAndRevalidate(zero, [Edit("Amount", 0, "mmk.dp1.ore.agglomerate-screenings")], false);
    Check(!zero.Issues.Any(i => i.Code == "MissingChemicalAnalysis" && i.RowId == "mmk.dp1.ore.agglomerate-screenings"), "zero rate stops requiring missing analysis");
    Check(zero.Issues.Any(i => i.Code == "OreRateMismatch"), "zeroing rate cannot bypass report sum");
    var source = Read(fixture, controls[0]);
    ImportCorrections.ApplyAndRevalidate(source, [Edit("Composition.Fe", 58, "mmk.dp1.ore.af2")], true);
    Check(!source.HasBlockingIssues && source.Issues.Any(i => i.Code == "AgglomerateScreeningsProxy"), "explicit proxy uses corrected source analysis");
    var sources = source.BasePeriod.IronOreMaterials.Take(6).Where(m => m.Amount > 0).ToArray();
    Near(source.BasePeriod.IronOreMaterials[16].Composition.Fe, sources.Sum(m => m.Amount!.Value * m.Composition.Fe!.Value) / sources.Sum(m => m.Amount!.Value), "weighted proxy equals corrected sources");
    var declared = JsonRead(MonthlyReportJson.Serialize(Read(fixture, controls[0], true)));
    Reject(() => ImportCorrections.ApplyAndRevalidate(declared, [Edit("Composition.Fe", 58, "mmk.dp1.ore.af2")], true), "условный отсев");
});

Test("corrections: unrelated and unprovable diagnostics survive legacy JSON edits", () =>
{
    foreach (var field in new[] { "Blast.PressureAti", "Amount" })
    {
        var root = JsonNode.Parse(MonthlyReportJson.Serialize(Read(fixture, controls[0])))!;
        var sources = root["CellSources"]!.AsArray();
        foreach (var source in sources.Where(s => s!["Field"]!.GetValue<string>().StartsWith("Reference.", StringComparison.Ordinal)).ToArray()) sources.Remove(source);
        root["Issues"]!.AsArray().Add(new JsonObject { ["Code"] = "OreRateMismatch", ["Severity"] = "Blocking", ["Message"] = "legacy total unavailable" });
        root["Issues"]!.AsArray().Add(new JsonObject { ["Code"] = "ExternalLabBlock", ["Severity"] = "Blocking", ["Message"] = "do not hide" });
        var raw = RawJson(root);
        var edit = field == "Amount" ? Edit("Amount", 1000, "mmk.dp1.ore.af2") : Edit(field, 2);
        ImportCorrections.ApplyAndRevalidate(raw, [edit], false);
        Check(raw.Issues.Any(i => i.Code == "OreRateMismatch" && i.Message == "legacy total unavailable"), "unprovable total remains: " + field);
        Check(raw.Issues.Any(i => i.Code == "ExternalLabBlock"), "unknown blocker remains: " + field);
    }
    var slag = Read(fixture, controls[0], true);
    ImportCorrections.ApplyAndRevalidate(slag, [Edit("Slag.CaO", 99)], true);
    Check(slag.Issues.Any(i => i.Code == "SlagAnalysisSumCheck"), "full corrected slag sum is rechecked");
});

ImportCorrection Edit(string field, double value, string? rowId = null) => new("2008-01", field, rowId, value, "Проверено по лабораторному журналу");
MonthImportResult RawJson(JsonNode root) => MonthlyReportJson.ReadForCorrections(new MemoryStream(Encoding.UTF8.GetBytes(root.ToJsonString())));

if (args.Length == 2 && args[0] == "--workbook")
{
    var actual = File.ReadAllBytes(args[1]);
    foreach (var control in controls)
        Test($"actual workbook {control.Year}-{control.Month:D2}: targeted independent control and fixture parity", () =>
        {
            var actualResult = Read(actual, control, true);
            var minimal = Read(fixture, control, true);
            CheckPeriod(actualResult, control);
            var serialize = new JsonSerializerOptions();
            Equal(JsonSerializer.Serialize(actualResult.BasePeriod, serialize), JsonSerializer.Serialize(minimal.BasePeriod, serialize), "all parsed physical inputs equal original workbook");
            Equal(JsonSerializer.Serialize(actualResult.CellSources, serialize), JsonSerializer.Serialize(minimal.CellSources, serialize), "all source caches/addresses equal original workbook");
            Equal(JsonSerializer.Serialize(actualResult.Issues, serialize), JsonSerializer.Serialize(minimal.Issues, serialize), "diagnostics equal original workbook");
        });
}

Console.WriteLine($"ReportImport: {checks} checks, {errors.Count} failed scenarios.");
foreach (var error in errors) Console.Error.WriteLine(error);
return errors.Count == 0 ? 0 : 1;

void Test(string name, Action body)
{
    try { body(); Console.WriteLine("PASS " + name); }
    catch (Exception ex) { errors.Add($"FAIL {name}: {ex}"); }
}
void Check(bool condition, string message) { checks++; if (!condition) throw new Exception(message); }
void Equal<T>(T actual, T expected, string message) => Check(EqualityComparer<T>.Default.Equals(actual, expected), $"{message}: expected {expected}, actual {actual}");
void Near(double? actual, double expected, string message) => Check(actual.HasValue && double.IsFinite(actual.Value) && Math.Abs(actual.Value - expected) < 1e-9, $"{message}: expected {expected}, actual {actual}");
void Reject(Action action, string code)
{
    checks++;
    try { action(); } catch (InvalidDataException ex) when (ex.Message.Contains(code, StringComparison.Ordinal)) { return; }
    throw new Exception("Expected InvalidDataException " + code);
}
void RejectAny(Action action, string message)
{
    checks++;
    try { action(); } catch (InvalidDataException) { return; } catch (System.Xml.XmlException) { return; }
    throw new Exception("Expected rejection " + message);
}
MonthImportResult Read(byte[] bytes, Control c, bool proxy = false) => MonthlyExcelReportReader.Read(new MemoryStream(bytes), "monthly-control.xlsx", c.Year, c.Month, new ImportOptions(proxy));
MonthImportResult JsonRead(string json) => MonthlyReportJson.Read(new MemoryStream(Encoding.UTF8.GetBytes(json)));
XElement Cell(XDocument document, string address) => document.Descendants(main + "c").Single(c => (string?)c.Attribute("r") == address);
void Number(XDocument doc, string address, string value)
{
    var cell = doc.Descendants(main + "c").SingleOrDefault(c => (string?)c.Attribute("r") == address);
    if (cell is null)
    {
        var rowNo = new string(address.Where(char.IsDigit).ToArray());
        var row = doc.Descendants(main + "row").Single(r => (string?)r.Attribute("r") == rowNo);
        cell = new XElement(main + "c", new XAttribute("r", address)); row.Add(cell);
    }
    cell.SetAttributeValue("t", null); cell.RemoveNodes(); cell.Add(new XElement(main + "v", value));
}
byte[] Mutate(string sheet, Action<XDocument> change) => Rewrite(entries =>
{
    var path = $"xl/worksheets/{sheet}.xml";
    var xml = XDocument.Parse(Encoding.UTF8.GetString(entries[path])); change(xml);
    entries[path] = Encoding.UTF8.GetBytes(xml.ToString(SaveOptions.DisableFormatting));
});
byte[] Rewrite(Action<Dictionary<string, byte[]>> change)
{
    var entries = new Dictionary<string, byte[]>();
    using (var zip = new ZipArchive(new MemoryStream(fixture)))
        foreach (var entry in zip.Entries) { using var input = entry.Open(); using var data = new MemoryStream(); input.CopyTo(data); entries.Add(entry.FullName, data.ToArray()); }
    change(entries);
    using var result = new MemoryStream();
    using (var zip = new ZipArchive(result, ZipArchiveMode.Create, true))
        foreach (var (name, bytes) in entries) { using var output = zip.CreateEntry(name, CompressionLevel.Fastest).Open(); output.Write(bytes); }
    return result.ToArray();
}
void CheckPeriod(MonthImportResult r, Control c)
{
    var p = r.BasePeriod;
    Near(p.ProductivityTDay, c.Productivity, "productivity"); Near(p.SlagRateKgPerTHm, c.Slag, "slag rate");
    Near(p.Coke.RateKgPerTHm, c.Coke, "coke rate"); Near(p.Blast.NaturalGasM3PerTHm, c.Gas, "natural gas");
    Near(p.Slag.CaO, c.CaO, "slag CaO"); Near(p.Slag.S, c.Sulfur, "slag S");
    Near(p.IronOreMaterials.Sum(m => m.Amount), c.Ore, "ore sum");
    Near(p.IronOreMaterials.Take(6).Sum(m => m.Amount), c.Agglomerate, "agglomerate sum");
    Near(p.IronOreMaterials[16].Amount, c.Screenings, "screenings rate"); Near(p.HotMetalTemperatureC, c.Temperature, "hot metal temperature");
    Equal(p.IronOreMaterials.Count, 18, "18 ores"); Equal(p.Fluxes.Count, 4, "4 separate fluxes");
    Check(r.Issues.Any(i => i.Code == "HotMetalTemperatureConflict"), "temperature conflict preserved");
    Check(r.Issues.Any(i => i.Code == "BlastPressureBasisCheck"), "pressure basis warning");
    Check(r.Issues.Any(i => i.Code == "CokeBasisCheck"), "coke basis warning");
}
record Control(int Year, int Month, string Column, double Productivity, double Slag, double Coke,
    double Gas, double CaO, double Sulfur, double Ore, double Agglomerate, double Screenings,
    double Temperature, double ZnO);
