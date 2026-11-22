using AglomSlagServer.Errors;
using AglomSlagServer.Types.Outputs;
using DBStructure.Entities.SlagMode;
using Microsoft.EntityFrameworkCore;
using SlagModeSolver;
using SlagModeSolver.DTOs.Periods;

namespace AglomGraphQL.Api.Services;

public partial class SlagModeQueryService
{
    public async Task<CalcVariantOutput> CreateManualBaseVariantAsync(int sourceVariantId, string name, int expectedSourceVersion,
        ScenarioSnapshotV1? draft = null, CalculationSnapshotV1? calculation = null)
    {
        ValidateName(name);

        await using var context = await _contextFactory.CreateDbContextAsync();
        await using var transaction = await context.Database.BeginTransactionAsync();
        // Keep the checked revision current until the copy commits. A parent FK
        // alone prevents deletion, but does not block changes to the source inputs.
        var source = await context.CalcVariants.FromSql($"""
            SELECT * FROM "CalcVariants"
            WHERE "VariantId" = {sourceVariantId} AND ({_actor.Admin} OR "UserId" = {_actor.UserId})
            FOR SHARE
            """).SingleOrDefaultAsync();
        if (source is null)
        {
            await RejectStaleDeletedVersion(context, sourceVariantId, expectedSourceVersion);
            throw new ApiException(PublicErrorCodes.ReferenceNotFound, "Исходный вариант не найден или недоступен.");
        }
        RequireExpectedVersion(source, expectedSourceVersion);

        if (source.SnapshotJson is null)
            await context.Entry(source).Collection(x => x.ComponentVariants).LoadAsync();
        var original = source.SnapshotJson is null ? LegacySnapshot(source) : VariantSnapshots.Read(source.SnapshotJson);
        if (original.PeriodKind != PeriodKind.Base || (draft is not null && draft.PeriodKind != PeriodKind.Base))
            throw VariantSnapshots.Error("Ручная копия создаётся от базового периода и сохраняется как базовый период.");
        var snapshot = draft ?? original;
        VariantSnapshots.Validate(snapshot);
        if (draft is not null)
        {
            VariantSnapshots.PreserveExtensions(original, snapshot);
            VariantSnapshots.PreserveCopyProvenance(original, snapshot);
        }
        snapshot.Source = original.Source;
        snapshot.Source.Kind = "manual";
        snapshot.Source.SourceVariantId = source.VariantId;
        snapshot.Source.SourceRevision = source.Revision;
        snapshot.Source.ComparisonBaseVariantId = null;
        snapshot.Source.ComparisonBaseRevision = null;

        var variant = new CalcVariant
        {
            VariantName = name, UserId = _actor.UserId, BfId = source.BfId, BlastFurnace = null!, CalcDate = source.CalcDate,
            SaveTime = DateTime.UtcNow, IsImport = false, ParentId = source.VariantId,
            SnapshotJson = VariantSnapshots.Serialize(snapshot), ComponentVariants = [],
            CalculationJson = VariantCalculations.ForCopy(snapshot, calculation, source.CalculationJson)
        };
        VariantSnapshots.ProjectLegacyColumns(variant, snapshot);
        context.CalcVariants.Add(variant);
        await context.SaveChangesAsync();
        var output = (await SlagModeOutputReader.Variants(context, _actor, variant.VariantId)).Single();
        await transaction.CommitAsync();
        return output;
    }

    public async Task<CalcVariantOutput> CreateProjectVariantAsync(int sourceVariantId, string name)
    {
        ValidateName(name);
        await using var context = await _contextFactory.CreateDbContextAsync();
        var source = await context.CalcVariants.Include(x => x.BlastFurnace).Include(x => x.ComponentVariants)
            .SingleOrDefaultAsync(x => x.VariantId == sourceVariantId && (_actor.Admin || x.UserId == _actor.UserId));
        if (source is null) throw new ApiException(PublicErrorCodes.ReferenceNotFound, "Исходный вариант не найден или недоступен.");
        var snapshot = source.SnapshotJson is null ? LegacySnapshot(source) : VariantSnapshots.Read(source.SnapshotJson);
        VariantSnapshots.Validate(snapshot);
        if (snapshot.PeriodKind == PeriodKind.Base)
        {
            var b = snapshot.Baseline;
            if (b.IronOreMaterials.Count == 0 || b.IronOreMaterials.Any(x => !x.Amount.HasValue))
                throw VariantSnapshots.Error("Нельзя создать проект: заполните расходы всех ЖРМ базового периода.");
            var total = b.IronOreMaterials.Sum(x => x.Amount!.Value);
            if (!double.IsFinite(total) || total <= 0) throw VariantSnapshots.Error("Нельзя создать проект: суммарный расход ЖРМ должен быть положительным.");
            if (source.IsImport)
            {
                // Initialize only a new project from an import; saved/manual settings remain authoritative.
                var defaults = ReferencePeriodCalculator.ReferenceDefaultSettings();
                snapshot.Coefficients = VariantSnapshots.Clone(defaults.Coefficients);
                snapshot.Limits = VariantSnapshots.Clone(defaults.Limits);
            }
            snapshot.ProjectInputs = new ProjectInputsV1
            {
                DustKgPerTHm = b.DustKgPerTHm, HotMetalTemperatureC = b.HotMetalTemperatureC,
                Blast = new ProjectBlastInputsV1 { PressureAti = b.Blast.PressureAti, TemperatureC = b.Blast.TemperatureC, HumidityGm3 = b.Blast.HumidityGm3, OxygenPct = b.Blast.OxygenPct, NaturalGasM3PerTHm = b.Blast.NaturalGasM3PerTHm, ExtensionData = b.Blast.ExtensionData },
                HotMetal = new ProjectHotMetalInputsV1 { Si = b.HotMetal.Si, Mn = b.HotMetal.Mn, C = b.HotMetal.C, P = b.HotMetal.P, Ti = b.HotMetal.Ti, Cr = b.HotMetal.Cr, ExtensionData = b.HotMetal.ExtensionData },
                Coke = new ProjectCokeInputsV1 { AshPct = b.Coke.AshPct, SulfurPct = b.Coke.SulfurPct, VolatilesPct = b.Coke.VolatilesPct, DurabilityM25 = b.Coke.DurabilityM25, AbrasionM10 = b.Coke.AbrasionM10, HotStrength = b.Coke.HotStrength, Reactivity = b.Coke.Reactivity, FractionOver80 = b.Coke.FractionOver80, AshComposition = VariantSnapshots.Clone(b.Coke.AshComposition), ExtensionData = b.Coke.ExtensionData },
                IronOreMaterials = VariantSnapshots.Clone(b.IronOreMaterials), Fluxes = VariantSnapshots.Clone(b.Fluxes)
            };
            foreach (var row in snapshot.ProjectInputs.IronOreMaterials) row.Amount /= total;
            snapshot.Source.ComparisonBaseVariantId = sourceVariantId;
            snapshot.Source.ComparisonBaseRevision = source.Revision;
            snapshot.PeriodKind = PeriodKind.Project;
            snapshot.OreAmountMode = OreAmountMode.Fraction;
        }
        else if (snapshot.Source.ComparisonBaseVariantId is { } baseId &&
            !await context.CalcVariants.AnyAsync(x => x.VariantId == baseId && (_actor.Admin || x.UserId == _actor.UserId)))
        {
            // The frozen baseline remains usable; an inaccessible external identifier is not disclosed/copied.
            snapshot.Source.ComparisonBaseVariantId = null;
            snapshot.Source.ComparisonBaseRevision = null;
        }
        snapshot.Source.SourceVariantId = sourceVariantId;
        snapshot.Source.SourceRevision = source.Revision;
        snapshot.Source.Kind = "variant";
        // One serialized copy also separates dictionaries copied from a factual baseline.
        snapshot = VariantSnapshots.Clone(snapshot);
        VariantSnapshots.Validate(snapshot);
        var variant = new CalcVariant
        {
            VariantName = name, UserId = _actor.UserId, BfId = source.BfId, BlastFurnace = source.BlastFurnace,
            CalcDate = source.CalcDate, SaveTime = DateTime.UtcNow, IsImport = false, ParentId = sourceVariantId,
            SnapshotJson = VariantSnapshots.Serialize(snapshot), ComponentVariants = []
        };
        VariantSnapshots.ProjectLegacyColumns(variant, snapshot);
        context.CalcVariants.Add(variant);
        await context.SaveChangesAsync();
        return (await SlagModeOutputReader.Variants(context, _actor, variant.VariantId)).Single();
    }

    private static ScenarioSnapshotV1 LegacySnapshot(CalcVariant source) => new()
    {
        Baseline = new PeriodDataV1
        {
            Name = source.VariantName, HotMetalTemperatureC = source.CiTemperature,
            Coke = new CokeDataV1
            {
                RateKgPerTHm = source.CokeConsumption, SulfurPct = source.CokeSContent, AshPct = source.CokeAshAmount,
                AshComposition = new ChemicalCompositionV1 { CaO = source.CokeAshCaOContent, SiO2 = source.CokeAshSiO2Content, Al2O3 = source.CokeAshAl2O3Content, MgO = source.CokeAshMgOContent }
            },
            Slag = new SlagCompositionV1 { CaO = source.SlagCaOContent, SiO2 = source.SlagSiO2Content, TiO2 = source.SlagTiO2Content, Al2O3 = source.SlagAl2O3Content, MgO = source.SlagMgOContent, S = source.SlagSContent },
            HotMetal = new HotMetalCompositionV1 { Si = source.CiSiContent, S = source.CiSContent, Mn = source.CiMnContent, C = source.CiCContent, Ti = source.CiTiContent, Cr = source.CiCrContent },
            IronOreMaterials = source.ComponentVariants.Select(x => new MaterialDataV1
            {
                RowId = $"legacy:{x.ComponentId}", ComponentGuideId = x.ComponentId, Name = x.ComponentName, Amount = x.Consumption,
                Composition = new ChemicalCompositionV1 { Fe = x.FeContent, CaO = x.CaOContent, SiO2 = x.SiO2Content, Al2O3 = x.Al2O3Content, MgO = x.MgOContent, S = x.SContent, MnO = x.MnOContent, TiO2 = x.TiO2Content }
            }).ToList()
        },
        Source = new SnapshotSourceV1 { Kind = "legacy", SourceVariantId = source.VariantId },
        Values = [new ValueProvenanceV1 { Path = "baseline", Origin = ValueOrigin.LegacyUnknown, Reason = "Старый контракт: существующие значения сохранены без объявления измеренными; отсутствующие поля неизвестны. Материалы старого контракта отнесены к ЖРМ по прежней роли." }]
    };
}
