using AglomGraphQL.Api.Services;
using AglomSlagServer.Types.Outputs;

namespace AglomSlagServer.Queries;

public partial class Query
{
    public Task<AglomCalculationPageOutput> GetAglomCalculations([Service] AglomSnapshotService snapshots,
        int page = 1, int pageSize = 20) => snapshots.ListAsync(page, pageSize);

    public Task<AglomCalculationOutput?> GetAglomCalculationById(int calculationId,
        [Service] AglomSnapshotService snapshots) => snapshots.GetAsync(calculationId);
}
