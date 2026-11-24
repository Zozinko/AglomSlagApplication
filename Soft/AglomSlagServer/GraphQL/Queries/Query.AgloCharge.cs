using AglomGraphQL.Api.Services;
using AglomSlagServer.Types.Outputs;

namespace AglomSlagServer.Queries;

public partial class Query
{
    public Task<List<AgloChargeComponentOutput>> GetAgloChargeComponents(
        [Service] AgloChargeCatalogService catalog, CancellationToken cancellationToken) =>
        catalog.ListAsync(cancellationToken);
}
