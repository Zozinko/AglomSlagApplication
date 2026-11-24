using AglomSlagServer.Auth;
using AglomSlagServer.Errors;
using AglomSlagServer.Types.Outputs;
using AglomSlagServer.Types.Inputs.SlagMode;
using DBStructure.DbContexts;
using DBStructure.Entities.SlagMode;
using Microsoft.EntityFrameworkCore;

namespace AglomGraphQL.Api.Services;

public partial class SlagModeQueryService
{
    private readonly IDbContextFactory<SlagModeContext> _contextFactory;
    private readonly CurrentActor _actor;

    public SlagModeQueryService(IDbContextFactory<SlagModeContext> contextFactory, CurrentActor actor)
    {
        _contextFactory = contextFactory;
        _actor = actor;
    }

    public async Task<List<BlastFurnaceOutput>> GetBlastFurnacesAsync()
    {
        await using var context = await _contextFactory.CreateDbContextAsync();
        return await SlagModeOutputReader.Furnaces(context, _actor);
    }

    public async Task<List<ComponentGuideOutput>> GetComponentGuidesAsync()
    {
        await using var context = await _contextFactory.CreateDbContextAsync();
        return await SlagModeOutputReader.Guides(context, _actor);
    }

    public async Task<CalcVariantPageOutput> GetCalcVariantsAsync(int page = 1, int pageSize = 20,
        bool? isImport = null, DateTime? dateFrom = null, DateTime? dateTo = null, int? bfId = null, int? userId = null)
    {
        if (page < 1 || pageSize is < 1 or > 100)
            throw new ApiException(PublicErrorCodes.ValidationFailed, "page должен быть от 1, pageSize — от 1 до 100.");
        if ((dateFrom.HasValue && dateFrom.Value.Kind != DateTimeKind.Utc) ||
            (dateTo.HasValue && dateTo.Value.Kind != DateTimeKind.Utc) ||
            (dateFrom.HasValue && dateTo.HasValue && dateFrom.Value >= dateTo.Value))
            throw new ApiException(PublicErrorCodes.ValidationFailed, "Период задаётся в UTC: dateFrom должен быть раньше исключительной границы dateTo.");
        await using var context = await _contextFactory.CreateDbContextAsync();
        return await SlagModeOutputReader.VariantPage(context, _actor, page, pageSize, isImport, dateFrom, dateTo, bfId, userId);
    }

    public async Task<CalcVariantOutput?> GetCalcVariantByIdAsync(int variantId)
    {
        await using var context = await _contextFactory.CreateDbContextAsync();
        return (await SlagModeOutputReader.Variants(context, _actor, variantId)).SingleOrDefault();
    }
    // ========== BLAST FURNACE CRUD ==========

    public async Task<BlastFurnaceOutput> AddBlastFurnaceAsync(string bfName)
    {
        _actor.RequireAdmin();
        await using var context = await _contextFactory.CreateDbContextAsync();
        ValidateName(bfName);
        var bf = new BlastFurnace { BfName = bfName };
        context.BlastFurnaces.Add(bf);
        await context.SaveChangesAsync();
        return (await SlagModeOutputReader.Furnaces(context, _actor, bf.BfId)).Single();
    }

    public async Task<BlastFurnaceOutput?> UpdateBlastFurnaceAsync(int bfId, string bfName)
    {
        _actor.RequireAdmin();
        await using var context = await _contextFactory.CreateDbContextAsync();
        var bf = await context.BlastFurnaces.FindAsync(bfId);
        if (bf == null) return null;

        ValidateName(bfName);
        bf.BfName = bfName;
        await context.SaveChangesAsync();
        return (await SlagModeOutputReader.Furnaces(context, _actor, bf.BfId)).Single();
    }

    public async Task<bool> DeleteBlastFurnaceAsync(int bfId)
    {
        _actor.RequireAdmin();
        await using var context = await _contextFactory.CreateDbContextAsync();
        var bf = await context.BlastFurnaces.FindAsync(bfId);

        if (bf == null) return false;

        if (await context.CalcVariants.AnyAsync(v => v.BfId == bfId))
            throw new ApiException(PublicErrorCodes.ReferenceConflict, "Печь используется в вариантах расчёта.");

        context.BlastFurnaces.Remove(bf);
        await context.SaveChangesAsync();
        return true;
    }

    // ========== COMPONENT GUIDE CRUD ==========

    public async Task<ComponentGuideOutput> AddComponentGuideAsync(ComponentGuideInput input)
    {
        await using var context = await _contextFactory.CreateDbContextAsync();
        ValidateComponentGuide(input);
        var component = new ComponentGuide
        {
            ComponentName = input.ComponentName,
            UserId = _actor.UserId,
            FeContent = input.FeContent,
            FeOContent = input.FeOContent,
            SiO2Content = input.SiO2Content,
            Al2O3Content = input.Al2O3Content,
            CaOContent = input.CaOContent,
            MgOContent = input.MgOContent,
            SContent = input.SContent,
            MnOContent = input.MnOContent,
            TiO2Content = input.TiO2Content
        };

        context.ComponentsGuide.Add(component);
        await context.SaveChangesAsync();
        return (await SlagModeOutputReader.Guides(context, _actor, component.ComponentId)).Single();
    }

    public async Task<ComponentGuideOutput?> UpdateComponentGuideAsync(int componentId, ComponentGuideInput input)
    {
        await using var context = await _contextFactory.CreateDbContextAsync();
        var component = await context.ComponentsGuide.SingleOrDefaultAsync(c => c.ComponentId == componentId && (_actor.Admin || c.UserId == _actor.UserId));
        if (component == null) return null;

        ValidateComponentGuide(input);
        component.ComponentName = input.ComponentName;
        component.FeContent = input.FeContent;
        if (input.FeOContent is { } feO) component.FeOContent = feO;
        component.SiO2Content = input.SiO2Content;
        component.Al2O3Content = input.Al2O3Content;
        component.CaOContent = input.CaOContent;
        component.MgOContent = input.MgOContent;
        component.SContent = input.SContent;
        component.MnOContent = input.MnOContent;
        component.TiO2Content = input.TiO2Content;

        await context.SaveChangesAsync();
        return (await SlagModeOutputReader.Guides(context, _actor, component.ComponentId)).Single();
    }

    public async Task<bool> DeleteComponentGuideAsync(int componentId)
    {
        await using var context = await _contextFactory.CreateDbContextAsync();
        var component = await context.ComponentsGuide.SingleOrDefaultAsync(c => c.ComponentId == componentId && (_actor.Admin || c.UserId == _actor.UserId));

        if (component == null) return false;

        if (await context.ComponentVariants.AnyAsync(v => v.ComponentId == componentId))
            throw new ApiException(PublicErrorCodes.ReferenceConflict, "Компонент используется в вариантах расчёта.");

        context.ComponentsGuide.Remove(component);
        await context.SaveChangesAsync();
        return true;
    }

    // ========== CALC VARIANT CRUD ==========

    public async Task<CalcVariantOutput> AddCalcVariantAsync(CalcVariantInput input, List<ComponentVariantInput>? components)
    {
        await using var context = await _contextFactory.CreateDbContextAsync();
        components ??= [];
        await ValidateVariant(context, input, components);
        var bf = await context.BlastFurnaces.FindAsync(input.BfId)
            ?? throw new ApiException(PublicErrorCodes.ReferenceNotFound, "Печь не найдена.");

        var variant = new CalcVariant
        {
            BfId = input.BfId,
            UserId = _actor.UserId,
            BlastFurnace = bf,
            SaveTime = DateTime.UtcNow,
            CalcDate = input.CalcDate,
            VariantName = input.VariantName,
            IsImport = false,
            CokeConsumption = input.CokeConsumption,
            CokeSContent = input.CokeSContent,
            CokeAshAmount = input.CokeAshAmount,
            CokeAshCaOContent = input.CokeAshCaOContent,
            CokeAshSiO2Content = input.CokeAshSiO2Content,
            CokeAshAl2O3Content = input.CokeAshAl2O3Content,
            CokeAshMgOContent = input.CokeAshMgOContent,
            SlagSContent = input.SlagSContent,
            SlagCaOContent = input.SlagCaOContent,
            SlagSiO2Content = input.SlagSiO2Content,
            SlagTiO2Content = input.SlagTiO2Content,
            SlagAl2O3Content = input.SlagAl2O3Content,
            SlagMgOContent = input.SlagMgOContent,
            CiTemperature = input.CiTemperature,
            CiSiContent = input.CiSiContent,
            CiSContent = input.CiSContent,
            CiMnContent = input.CiMnContent,
            CiCContent = input.CiCContent,
            CiTiContent = input.CiTiContent,
            CiCrContent = input.CiCrContent,
            ComponentVariants = components.Select(c => new ComponentVariant
            {
                ComponentId = c.ComponentId,
                ComponentName = c.ComponentName,
                Consumption = c.Consumption,
                FeContent = c.FeContent,
                SiO2Content = c.SiO2Content,
                Al2O3Content = c.Al2O3Content,
                CaOContent = c.CaOContent,
                MgOContent = c.MgOContent,
                SContent = c.SContent,
                MnOContent = c.MnOContent,
                TiO2Content = c.TiO2Content
            }).ToList()
        };

        if (input.Snapshot != null)
        {
            var snapshot = VariantSnapshots.Clone(input.Snapshot);
            if (snapshot.PeriodKind != SlagModeSolver.DTOs.Periods.PeriodKind.Base)
                throw VariantSnapshots.Error("Новый проект создаётся операцией createProjectVariant.");
            snapshot.Source.SourceVariantId = null;
            snapshot.Source.SourceRevision = null;
            snapshot.Source.ComparisonBaseVariantId = null;
            snapshot.Source.ComparisonBaseRevision = null;
            snapshot.Source.Kind = "manual";
            variant.SnapshotJson = VariantSnapshots.Serialize(snapshot);
            variant.CalculationJson = VariantCalculations.ForSave(snapshot, input.Calculation);
            VariantSnapshots.ProjectLegacyColumns(variant, snapshot);
            variant.ComponentVariants = [];
        }
        context.CalcVariants.Add(variant);
        await context.SaveChangesAsync();
        return (await SlagModeOutputReader.Variants(context, _actor, variant.VariantId)).Single();
    }

    public async Task<CalcVariantOutput?> UpdateCalcVariantAsync(int variantId, CalcVariantInput input, List<ComponentVariantInput>? components, int? expectedVersion = null)
    {
        await using var context = await _contextFactory.CreateDbContextAsync();
        var variant = await context.CalcVariants
            .Include(v => v.ComponentVariants)
            .FirstOrDefaultAsync(v => v.VariantId == variantId && (_actor.Admin || v.UserId == _actor.UserId));

        if (variant == null)
        {
            await RejectStaleDeletedVersion(context, variantId, expectedVersion);
            return null;
        }

        if (variant.IsImport)
            throw new ApiException("IMPORTED_DATA_READ_ONLY", "Импортированный оригинал доступен только для чтения.");

        RequireExpectedVersion(variant, expectedVersion);
        context.Entry(variant).Property(x => x.Revision).OriginalValue = expectedVersion!.Value;
        components ??= [];
        if (variant.SnapshotJson != null && input.Snapshot is null)
            throw VariantSnapshots.Error("Вариант содержит полный снимок: передайте snapshot целиком, чтобы сохранить все данные.");
        await ValidateVariant(context, input, components);
        string? snapshotJson = null;
        if (input.Snapshot != null)
        {
            var snapshot = VariantSnapshots.Clone(input.Snapshot);
            if (variant.SnapshotJson != null)
            {
                var original = VariantSnapshots.Read(variant.SnapshotJson);
                VariantSnapshots.PreserveExtensions(original, snapshot);
                if (original.PeriodKind != snapshot.PeriodKind)
                    throw VariantSnapshots.Error("Вид существующего периода менять нельзя.");
                if (original.PeriodKind == SlagModeSolver.DTOs.Periods.PeriodKind.Project &&
                    System.Text.Json.JsonSerializer.Serialize(original.Baseline, VariantSnapshots.Json) != System.Text.Json.JsonSerializer.Serialize(snapshot.Baseline, VariantSnapshots.Json))
                    throw VariantSnapshots.Error("Замороженную фактическую базу проекта менять нельзя.");
                snapshot.Source = VariantSnapshots.Clone(original.Source);
            }
            else
            {
                if (snapshot.PeriodKind != SlagModeSolver.DTOs.Periods.PeriodKind.Base)
                    throw VariantSnapshots.Error("Преобразование старого варианта создаёт базовый снимок; проект создаётся createProjectVariant.");
                snapshot.Source.SourceVariantId = null;
                snapshot.Source.SourceRevision = null;
                snapshot.Source.ComparisonBaseVariantId = null;
                snapshot.Source.ComparisonBaseRevision = null;
                snapshot.Source.Kind = "manual";
            }
            snapshotJson = VariantSnapshots.Serialize(snapshot);
        }
        var calculationJson = VariantCalculations.ForSave(snapshotJson is null ? null : VariantSnapshots.Read(snapshotJson), input.Calculation, variant.CalculationJson);
        variant.BfId = input.BfId;
        variant.CalcDate = input.CalcDate;
        variant.VariantName = input.VariantName;
        variant.CokeConsumption = input.CokeConsumption;
        variant.CokeSContent = input.CokeSContent;
        variant.CokeAshAmount = input.CokeAshAmount;
        variant.CokeAshCaOContent = input.CokeAshCaOContent;
        variant.CokeAshSiO2Content = input.CokeAshSiO2Content;
        variant.CokeAshAl2O3Content = input.CokeAshAl2O3Content;
        variant.CokeAshMgOContent = input.CokeAshMgOContent;
        variant.SlagSContent = input.SlagSContent;
        variant.SlagCaOContent = input.SlagCaOContent;
        variant.SlagSiO2Content = input.SlagSiO2Content;
        variant.SlagTiO2Content = input.SlagTiO2Content;
        variant.SlagAl2O3Content = input.SlagAl2O3Content;
        variant.SlagMgOContent = input.SlagMgOContent;
        variant.CiTemperature = input.CiTemperature;
        variant.CiSiContent = input.CiSiContent;
        variant.CiSContent = input.CiSContent;
        variant.CiMnContent = input.CiMnContent;
        variant.CiCContent = input.CiCContent;
        variant.CiTiContent = input.CiTiContent;
        variant.CiCrContent = input.CiCrContent;

        variant.CalculationJson = calculationJson;
        context.ComponentVariants.RemoveRange(variant.ComponentVariants);

        variant.ComponentVariants = components.Select(c => new ComponentVariant
        {
            VariantId = variantId,
            ComponentId = c.ComponentId,
            ComponentName = c.ComponentName,
            Consumption = c.Consumption,
            FeContent = c.FeContent,
            SiO2Content = c.SiO2Content,
            Al2O3Content = c.Al2O3Content,
            CaOContent = c.CaOContent,
            MgOContent = c.MgOContent,
            SContent = c.SContent,
            MnOContent = c.MnOContent,
            TiO2Content = c.TiO2Content
        }).ToList();

        if (snapshotJson != null)
        {
            variant.SnapshotJson = snapshotJson;
            VariantSnapshots.ProjectLegacyColumns(variant, VariantSnapshots.Read(snapshotJson));
            variant.ComponentVariants = [];
        }
        await context.SaveChangesAsync();
        return (await SlagModeOutputReader.Variants(context, _actor, variant.VariantId)).Single();
    }

    public async Task<bool> DeleteCalcVariantAsync(int variantId, int? expectedVersion = null)
    {
        await using var context = await _contextFactory.CreateDbContextAsync();
        var variant = await context.CalcVariants.SingleOrDefaultAsync(v => v.VariantId == variantId && (_actor.Admin || v.UserId == _actor.UserId));
        if (variant == null)
        {
            await RejectStaleDeletedVersion(context, variantId, expectedVersion);
            return false;
        }

        if (variant.IsImport)
            throw new ApiException("IMPORTED_DATA_DELETE_FORBIDDEN", "Удаление импортированного оригинала запрещено.");

        RequireExpectedVersion(variant, expectedVersion);
        context.Entry(variant).Property(x => x.Revision).OriginalValue = expectedVersion!.Value;
        if (await context.CalcVariants.AnyAsync(v => v.ParentId == variantId))
            throw new ApiException(PublicErrorCodes.ReferenceConflict, "У варианта есть дочерние варианты.");

        context.CalcVariants.Remove(variant);
        await context.SaveChangesAsync();
        return true;
    }
    private static void ValidateComponentGuide(ComponentGuideInput input)
    {
        ValidateName(input.ComponentName);
        ValidatePercentage(input.FeContent, nameof(input.FeContent));
        if (input.FeOContent is { } feO) ValidatePercentage(feO, nameof(input.FeOContent));
        ValidatePercentage(input.SiO2Content, nameof(input.SiO2Content));
        ValidatePercentage(input.Al2O3Content, nameof(input.Al2O3Content));
        ValidatePercentage(input.CaOContent, nameof(input.CaOContent));
        ValidatePercentage(input.MgOContent, nameof(input.MgOContent));
        ValidatePercentage(input.SContent, nameof(input.SContent));
        ValidatePercentage(input.MnOContent, nameof(input.MnOContent));
        ValidatePercentage(input.TiO2Content, nameof(input.TiO2Content));
    }

    private static void ValidatePercentage(float value, string field)
    {
        if (!float.IsFinite(value) || value < 0 || value > 100)
            throw new ApiException(PublicErrorCodes.ValidationFailed,
                $"{field}: укажите конечное значение от 0 до 100 процентов включительно.");
    }

    private static void ValidateName(string name)
    {
        if (string.IsNullOrWhiteSpace(name))
            throw new ApiException(PublicErrorCodes.ValidationFailed, "Имя не должно быть пустым.");
    }

    private async Task ValidateVariant(SlagModeContext context, CalcVariantInput input,
        List<ComponentVariantInput> components)
    {
        if (input.Calculation != null && input.Snapshot is null)
            throw VariantSnapshots.Error("Результат полного расчёта требует полного snapshot входных данных.");
        if (input.IsImport)
            throw new ApiException(PublicErrorCodes.ValidationFailed, "Признак импорта назначается сервером при импорте файла.");
        ValidateName(input.VariantName);
        if (input.CalcDate.Kind != DateTimeKind.Utc)
            throw new ApiException(PublicErrorCodes.ValidationFailed, "Дата расчёта должна быть задана в UTC.");
        if (input.Snapshot != null)
        {
            VariantSnapshots.Validate(input.Snapshot);
            if (components.Count != 0) throw VariantSnapshots.Error("Полный снимок содержит материалы; components должен быть пустым.");
        }
        else
        {
            foreach (var property in typeof(CalcVariantInput).GetProperties().Where(p => p.PropertyType == typeof(float?)))
                if (property.GetValue(input) is not float value || !float.IsFinite(value))
                    throw VariantSnapshots.Error($"Для старого контракта требуется конечное значение {property.Name}.");
        }
        if (components.Select(c => c.ComponentId).Distinct().Count() != components.Count)
            throw new ApiException(PublicErrorCodes.ValidationFailed, "Компоненты варианта должны иметь уникальные ID.");
        foreach (var component in components) ValidateName(component.ComponentName);
        if (!await context.BlastFurnaces.AnyAsync(b => b.BfId == input.BfId))
            throw new ApiException(PublicErrorCodes.ReferenceNotFound, "Печь не найдена.");
        var ids = components.Select(c => c.ComponentId).ToArray();
        var found = await context.ComponentsGuide.CountAsync(c => ids.Contains(c.ComponentId) && (_actor.Admin || c.UserId == _actor.UserId));
        if (found != ids.Length)
            throw new ApiException(PublicErrorCodes.Forbidden, "Один или несколько компонентов недоступны.");
    }
}
