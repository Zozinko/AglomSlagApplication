using AglomSlagServer.Auth;
using AglomSlagServer.Types.Inputs;
using AglomSlagServer.Types.Outputs;
using DBStructure.DbContexts;
using DBStructure.Entities.Aglo;
using Microsoft.EntityFrameworkCore;

namespace AglomGraphQL.Api.Services;

public sealed class AgloChargeCatalogService(IDbContextFactory<AgloContext> contexts, CurrentActor actor)
{
    public async Task<List<AgloChargeComponentOutput>> ListAsync(CancellationToken cancellationToken)
    {
        _ = actor.UserId;
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var entries = await db.AgloChargeComponents.AsNoTracking()
            .OrderBy(x => x.Name).ThenBy(x => x.Id).ToListAsync(cancellationToken);
        return entries.Select(ToOutput).ToList();
    }

    public async Task<AgloChargeComponentOutput> AddAsync(AgloChargeComponentInput input, CancellationToken cancellationToken)
    {
        actor.RequireAdmin();
        var entry = NewEntry(Validate(input));
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        db.AgloChargeComponents.Add(entry);
        await db.SaveChangesAsync(cancellationToken);
        return ToOutput(entry);
    }

    public async Task<AgloChargeComponentOutput?> UpdateAsync(int id, AgloChargeComponentInput input,
        CancellationToken cancellationToken)
    {
        actor.RequireAdmin();
        var updated = Validate(input);
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var entry = await db.AgloChargeComponents.FindAsync([id], cancellationToken);
        if (entry is null) return null;
        db.Entry(entry).CurrentValues.SetValues(updated);
        try
        {
            await db.SaveChangesAsync(cancellationToken);
            return ToOutput(entry);
        }
        catch (DbUpdateConcurrencyException) { return null; }
    }

    public async Task<bool> DeleteAsync(int id, CancellationToken cancellationToken)
    {
        actor.RequireAdmin();
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        return await db.AgloChargeComponents.Where(x => x.Id == id).ExecuteDeleteAsync(cancellationToken) != 0;
    }

    internal static AgloChargeComponentInput Validate(AgloChargeComponentInput? input)
    {
        var name = input?.Name?.Trim();
        CalculationValidation.Require(!string.IsNullOrEmpty(name) && !name.Contains('\0'),
            "Укажите название компонента шихты без недопустимых символов.");
        CalculationValidation.Percentages(input!);
        return input! with { Name = name! };
    }

    internal static AgloChargeComponent NewEntry(AgloChargeComponentInput input) => new()
    {
        Name = input.Name, Wet = input.Wet, Pmpp = input.Pmpp, Fe = input.Fe, FeO = input.FeO,
        CaO = input.CaO, SiO2 = input.SiO2, Al2O3 = input.Al2O3, MgO = input.MgO, TiO2 = input.TiO2,
        S = input.S, P = input.P, Cr = input.Cr, Zn = input.Zn, MnO = input.MnO
    };

    internal static AgloChargeComponentInput Composition(AgloChargeComponent entry) => new(
        entry.Name, entry.Wet, entry.Pmpp, entry.Fe, entry.FeO, entry.CaO, entry.SiO2, entry.Al2O3,
        entry.MgO, entry.TiO2, entry.S, entry.P, entry.Cr, entry.Zn, entry.MnO);

    private static AgloChargeComponentOutput ToOutput(AgloChargeComponent entry) => new(
        entry.Id, entry.Name, entry.Wet, entry.Pmpp, entry.Fe, entry.FeO, entry.CaO, entry.SiO2, entry.Al2O3,
        entry.MgO, entry.TiO2, entry.S, entry.P, entry.Cr, entry.Zn, entry.MnO);
}
