using AglomGraphQL.Api.Services;
using AglomSlagServer.Types.Outputs;

namespace AglomSlagServer.Queries;

public partial class Query
{
    public Task<List<AglomCalculationSummaryOutput>> AglomCalculationHistory(int calculationId,
        [Service] AglomVersionService versions) => versions.GetHistoryAsync(calculationId);
}
