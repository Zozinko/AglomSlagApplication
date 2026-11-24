using AglomGraphQL.Api.Services;
using AglomSlagServer.Types.Inputs;
using AglomSlagServer.Types.Outputs;

namespace AglomSlagServer.Mutations;

public partial class Mutation
{
    public Task<AgloChargeComponentOutput> AddAgloChargeComponent(AgloChargeComponentInput input,
        [Service] AgloChargeCatalogService catalog, CancellationToken cancellationToken) =>
        catalog.AddAsync(input, cancellationToken);

    public Task<AgloChargeComponentOutput?> UpdateAgloChargeComponent(int componentId, AgloChargeComponentInput input,
        [Service] AgloChargeCatalogService catalog, CancellationToken cancellationToken) =>
        catalog.UpdateAsync(componentId, input, cancellationToken);

    public Task<bool> DeleteAgloChargeComponent(int componentId, [Service] AgloChargeCatalogService catalog,
        CancellationToken cancellationToken) => catalog.DeleteAsync(componentId, cancellationToken);
}
