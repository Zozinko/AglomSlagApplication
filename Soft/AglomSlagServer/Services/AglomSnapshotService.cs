using System.Text.Json;
using AglomSlagServer.Auth;
using AglomSlagServer.Errors;
using AglomSlagServer.Types;
using AglomSlagServer.Types.Inputs;
using AglomSlagServer.Types.Outputs;
using DBStructure.DbContexts;
using DBStructure.Entities.Aglo;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace AglomGraphQL.Api.Services;

public sealed class AglomSnapshotService(IDbContextFactory<AgloContext> contexts,
    CurrentActor actor, AglomReceiptService receipts)
{
    public async Task<AglomCalculationOutput> SaveAsync(string name, CalculateAglomInput input,
        string calculationReceipt, int? parentId = null)
    {
        ValidateName(name);
        AglomInputValidation.Validate(input);
        var actorId = actor.UserId;
        var snapshot = receipts.Verify(calculationReceipt, actorId, input);
        var ownerId = actorId;
        await using var context = await contexts.CreateDbContextAsync();
        if (parentId.HasValue)
        {
            var parentOwner = await context.AglomCalculations.Where(x => x.Id == parentId.Value)
                .Select(x => (int?)x.UserId).SingleOrDefaultAsync();
            if (!parentOwner.HasValue)
                throw new ApiException(PublicErrorCodes.ReferenceNotFound, "Исходный расчёт не найден.");
            if (parentOwner.Value != actorId && !actor.Admin)
                throw new ApiException(PublicErrorCodes.Forbidden, "Создать версию можно только от собственного расчёта.");
            // The parent and all its versions share one owner, even when the author is an administrator.
            ownerId = parentOwner.Value;
        }
        var entity = new AglomCalculation
        {
            UserId = ownerId, Name = name.Trim(), ParentId = parentId,
            InputJson = JsonSerializer.Serialize(snapshot.Input),
            ResultJson = JsonSerializer.Serialize(snapshot.Result)
        };
        context.AglomCalculations.Add(entity);
        try { await context.SaveChangesAsync(); }
        catch (DbUpdateException exception) when (IsReferenceConflict(exception))
        {
            throw new ApiException(PublicErrorCodes.ReferenceConflict,
                "Исходный расчёт изменился или был удалён. Откройте историю заново.");
        }
        return Read(entity);
    }

    public async Task<AglomCalculationPageOutput> ListAsync(int page = 1, int pageSize = 20)
    {
        CalculationValidation.Require(page >= 1 && pageSize is >= 1 and <= 100 &&
            ((long)page - 1) * pageSize <= int.MaxValue,
            "page должен быть от 1, pageSize — от 1 до 100; номер страницы слишком велик.");
        var userId = actor.UserId;
        var admin = actor.Admin;
        await using var context = await contexts.CreateDbContextAsync();
        var query = context.AglomCalculations.AsNoTracking().Where(x => admin || x.UserId == userId);
        var totalCount = await query.CountAsync();
        // Projection deliberately excludes the potentially large JSON snapshots.
        var items = await query.OrderByDescending(x => x.CreatedAt).ThenByDescending(x => x.Id)
            .Skip((page - 1) * pageSize).Take(pageSize)
            .Select(x => new AglomCalculationSummaryOutput
            {
                Id = x.Id, UserId = x.UserId, Name = x.Name, ParentId = x.ParentId, CreatedAt = x.CreatedAt
            }).ToListAsync();
        return new() { Page = page, PageSize = pageSize, TotalCount = totalCount, Items = items };
    }

    public async Task<AglomCalculationOutput?> GetAsync(int id)
    {
        var userId = actor.UserId;
        var admin = actor.Admin;
        await using var context = await contexts.CreateDbContextAsync();
        var entity = await context.AglomCalculations.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == id && (admin || x.UserId == userId));
        return entity is null ? null : Read(entity);
    }

    public async Task<AglomCalculationSummaryOutput?> RenameAsync(int id, string name)
    {
        await using var context = await contexts.CreateDbContextAsync();
        var userId = actor.UserId;
        var admin = actor.Admin;
        var entity = await context.AglomCalculations.SingleOrDefaultAsync(x => x.Id == id && (admin || x.UserId == userId));
        if (entity is null) return null;
        ValidateName(name);
        entity.Name = name.Trim();
        await context.SaveChangesAsync();
        return Summary(entity);
    }

    public async Task<bool> DeleteAsync(int id)
    {
        await using var context = await contexts.CreateDbContextAsync();
        var userId = actor.UserId;
        var admin = actor.Admin;
        var entity = await context.AglomCalculations.SingleOrDefaultAsync(x => x.Id == id && (admin || x.UserId == userId));
        if (entity is null) return false;
        if (await context.AglomCalculations.AnyAsync(x => x.ParentId == id)) throw HasChildren();
        context.AglomCalculations.Remove(entity);
        try { await context.SaveChangesAsync(); }
        catch (DbUpdateException exception) when (IsReferenceConflict(exception)) { throw HasChildren(); }
        return true;
    }

    private AglomCalculationOutput Read(AglomCalculation entity)
    {
        var input = JsonSerializer.Deserialize<CalculateAglomInput>(entity.InputJson)
            ?? throw new InvalidOperationException("Stored Aglom input snapshot is missing.");
        var result = JsonSerializer.Deserialize<AglomCalculationResult>(entity.ResultJson)
            ?? throw new InvalidOperationException("Stored Aglom result snapshot is missing.");
        // Reissue transport metadata for the reader without changing the persisted result.
        result.CalculationReceipt = receipts.Issue(actor.UserId, input, result);
        return new()
        {
            Id = entity.Id, UserId = entity.UserId, Name = entity.Name,
            ParentId = entity.ParentId, CreatedAt = entity.CreatedAt, Input = input, Result = result
        };
    }

    private static AglomCalculationSummaryOutput Summary(AglomCalculation entity) => new()
    {
        Id = entity.Id, UserId = entity.UserId, Name = entity.Name, ParentId = entity.ParentId, CreatedAt = entity.CreatedAt
    };

    private static void ValidateName(string name) => CalculationValidation.Require(
        !string.IsNullOrWhiteSpace(name), "Укажите название расчёта.");

    private static bool IsReferenceConflict(DbUpdateException exception) =>
        exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.ForeignKeyViolation };

    private static ApiException HasChildren() => new(PublicErrorCodes.ReferenceConflict,
        "Нельзя удалить расчёт, у которого есть дочерние версии.");
}
