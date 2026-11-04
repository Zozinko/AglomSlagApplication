using AglomGraphQL.Api.Services;
using AglomSlagServer.Types.Inputs;
using AglomSlagServer.Types.Outputs;

namespace AglomSlagServer.Mutations;

public partial class Mutation
{
    public Task<AglomCalculationOutput> SaveAglomCalculation(string name, CalculateAglomInput input,
        string calculationReceipt, [Service] AglomSnapshotService snapshots, int? parentId = null) =>
        snapshots.SaveAsync(name, input, calculationReceipt, parentId);

    public Task<AglomCalculationSummaryOutput?> RenameAglomCalculation(int calculationId, string name,
        [Service] AglomSnapshotService snapshots) => snapshots.RenameAsync(calculationId, name);

    public Task<bool> DeleteAglomCalculation(int calculationId,
        [Service] AglomSnapshotService snapshots) => snapshots.DeleteAsync(calculationId);
}
