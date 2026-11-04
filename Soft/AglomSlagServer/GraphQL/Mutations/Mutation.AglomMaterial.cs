using AglomGraphQL.Api.Services;
using AglomSlagServer.Types.Inputs;
using AglomSlagServer.Types.Outputs;

namespace AglomSlagServer.Mutations;

public partial class Mutation
{
    public Task<ComponentGuideOutput> SaveAglomMaterial(CalculateAglomInput input, string calculationReceipt,
        [Service] AglomMaterialService materials, string? name = null) =>
        materials.SaveAsync(input, calculationReceipt, name);
}
