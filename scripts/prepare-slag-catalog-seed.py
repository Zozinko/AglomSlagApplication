#!/usr/bin/env python3
"""Generate the SlagMode catalog V2 from the published monthly workbook."""
from __future__ import annotations

import argparse
from decimal import Decimal
from fractions import Fraction
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1]
WORKBOOK = ROOT / "tests/fixtures/ref03/monthly-control.xlsx"
WORKBOOK_SHA256 = "c087500da01c7039b53101b94bbf4b0df108f80bb95e50f1ad61789008d15477"
CATALOG = ROOT / "Soft/DBStructure/SeedData/SlagMode/Catalog"
BASELINE = CATALOG / "V1/component-guide.json"
PERIODS = ("2008-01", "2025-11", "2026-06")
COMPOSITION = {
    "Fe": "feContent", "FeO": "feOContent", "SiO2": "siO2Content",
    "Al2O3": "al2O3Content", "CaO": "caOContent", "MgO": "mgOContent",
    "S": "sContent", "MnO": "mnOContent", "TiO2": "tiO2Content",
}
CANDIDATE_KEYS = {
    -1: ("af2", "af3"),
    -2: ("af4",),
    -3: (),  # ССГПО has no reported material of the same origin.
    -4: ("lebedinsky-pellets",),
    -5: ("kachkanar-pellets",),
    -6: ("mikhailovsky-pellets",),
    -7: ("welding-slag",),
    -8: ("korolek",),
}

READER = r'''
using System.Text.Json;
using ReportImport;

var reports = new List<object>();
foreach (var period in args.Skip(1))
{
    using var workbook = File.OpenRead(args[0]);
    var report = MonthlyExcelReportReader.Read(workbook, Path.GetFileName(args[0]),
        int.Parse(period[..4]), int.Parse(period[5..]));
    var analyses = report.BasePeriod.IronOreMaterials.ToDictionary(
        material => material.RowId,
        material => report.CellSources
            .Where(field => field.RowId == material.RowId && field.Origin == "source"
                && field.Unit == "mass %"
                && field.Field.StartsWith($"IronOreMaterials[{material.RowId}].Composition.", StringComparison.Ordinal))
            .ToDictionary(field => field.Field.Split('.')[^1], field => field.Cells.Single()));
    reports.Add(new { report.Period, report.TemplateVersion, Analyses = analyses });
}
Console.Write(JsonSerializer.Serialize(reports, new JsonSerializerOptions(JsonSerializerDefaults.Web)));
'''


def read_reports(dotnet: str) -> list[dict]:
    with tempfile.TemporaryDirectory(prefix="slag-catalog-seed-") as folder:
        work = Path(folder)
        home = work / "home"
        home.mkdir()
        env = dict(
            os.environ, DOTNET_CLI_HOME=str(home), DOTNET_NOLOGO="1",
            DOTNET_CLI_TELEMETRY_OPTOUT="1", XDG_DATA_HOME=str(home / "data"),
            XDG_CONFIG_HOME=str(home / "config"), XDG_CACHE_HOME=str(home / "cache"),
            XDG_RUNTIME_DIR=str(home), TMPDIR=str(home), NUGET_PACKAGES=str(home / "packages"),
        )
        feed = work / "empty-feed"
        feed.mkdir()
        reference = escape(str(ROOT / "Soft/ReportImport/ReportImport.csproj"), {'"': "&quot;"})
        project = work / "ReadAnalyses.csproj"
        project.write_text(
            '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType>'
            '<TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings>'
            '</PropertyGroup><ItemGroup>'
            f'<ProjectReference Include="{reference}" /></ItemGroup></Project>',
            encoding="utf-8",
        )
        (work / "Program.cs").write_text(READER, encoding="utf-8")
        artifacts = work / "artifacts"
        flags = [f"-p:ArtifactsPath={artifacts}", "-p:UseArtifactsOutput=true"]

        def run(*args: str) -> str:
            result = subprocess.run([dotnet, *args], cwd=ROOT, env=env,
                                    capture_output=True, text=True)
            if result.returncode:
                raise RuntimeError(f"ReportImport reader failed ({args[0]}):\n{result.stdout}{result.stderr}")
            return result.stdout

        run("restore", str(project), *flags, "--source", str(feed), "-p:NuGetAudit=false")
        run("build", str(project), *flags, "--no-restore", "-m:1", "-nr:false",
            "-p:UseSharedCompilation=false")
        return json.loads(run(str(artifacts / "bin/ReadAnalyses/debug/ReadAnalyses.dll"),
                              str(WORKBOOK), *PERIODS))


def numeric_analysis(cells: dict) -> dict[str, Decimal] | None:
    values = {}
    for field in COMPOSITION:
        cell = cells.get(field)
        if not cell or cell["status"] != "number":
            return None
        value = Decimal(cell["rawValue"])
        if not value.is_finite() or not 0 <= value <= 100:
            return None
        values[field] = value
    return values


def select_analysis(baseline: dict, reports: list[dict]) -> tuple[dict, dict]:
    row_ids = [f"mmk.dp1.ore.{key}" for key in CANDIDATE_KEYS[baseline["componentId"]]]
    candidates = []
    all_zero = bool(row_ids)
    for period_index, report in enumerate(reports):
        for row_id in row_ids:
            cells = report["analyses"][row_id]
            values = numeric_analysis(cells)
            if values is None:
                all_zero = False
                continue
            if not any(values.values()):
                continue
            all_zero = False
            # Compare the stored decimals exactly, so rounding cannot break a tie.
            distance = sum((Fraction(values[field]) - Fraction(str(baseline[prop]))) ** 2
                           for field, prop in COMPOSITION.items() if field != "FeO")
            candidates.append(((distance, -period_index, row_id), report["period"], values, cells))

    row = {**baseline}
    provenance = {"componentId": row["componentId"], "candidateRowIds": row_ids}
    if not candidates:
        reason = ("no-matching-material" if not row_ids else
                  "all-candidate-analyses-zero" if all_zero else "no-eligible-analysis")
        return row, {**provenance, "fallbackReason": reason}

    (distance, _, row_id), period, values, cells = min(candidates, key=lambda item: item[0])
    row.update({prop: float(values[field]) for field, prop in COMPOSITION.items()})
    return row, {
        **provenance,
        "source": {
            "rowId": row_id,
            "period": period,
            "cells": {prop: f"{cells[field]['sheet']}!{cells[field]['address']}"
                      for field, prop in COMPOSITION.items()},
        },
        "squaredDistance": float(distance),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dotnet", default=shutil.which("dotnet"),
                        help="Path to the repository's .NET SDK")
    parser.add_argument("--check", action="store_true", help="Compare V2 files without writing")
    args = parser.parse_args()
    if not args.dotnet:
        parser.error(".NET SDK is required; supply --dotnet or add dotnet to PATH")
    if sha256(WORKBOOK.read_bytes()).hexdigest() != WORKBOOK_SHA256:
        raise RuntimeError("The published workbook differs from the catalog V2 source.")

    baseline = json.loads(BASELINE.read_text(encoding="utf-8"))
    reports = read_reports(args.dotnet)
    rows, provenance = zip(*(select_analysis(row, reports) for row in baseline))
    manifest = {
        "catalogVersion": 2,
        "workbook": WORKBOOK.relative_to(ROOT).as_posix(),
        "workbookSha256": WORKBOOK_SHA256,
        "reportTemplate": reports[0]["templateVersion"],
        "periods": PERIODS,
        "baseline": BASELINE.relative_to(ROOT).as_posix(),
        "unit": "mass %",
        "distance": "Sum of squared differences against V1 for the eight known fields (excluding FeO)",
        "tieBreak": "Latest period, then rowId in ascending ordinal order",
        "rows": provenance,
    }
    for name, payload in (("component-guide.json", rows), ("manifest.json", manifest)):
        path = CATALOG / "V2" / name
        content = (json.dumps(payload, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        if args.check:
            if path.read_bytes() != content:
                raise RuntimeError(f"Generated seed file differs: {path.relative_to(ROOT)}")
        else:
            path.write_bytes(content)


if __name__ == "__main__":
    main()
