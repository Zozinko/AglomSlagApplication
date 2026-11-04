using AglomSlagServer.Types.Inputs;
using HotChocolate.Execution.Configuration;

namespace AglomSlagServer;

internal static class AglomTypes
{
    public static IRequestExecutorBuilder AddAglomTypes(this IRequestExecutorBuilder builder)
    {
        // The same CLR DTO is accepted as input and returned as an immutable snapshot.
        // Give object types distinct names so GraphQL input/output names never collide.
        builder.AddType(new ObjectType<CalculateAglomInput>(d =>
        {
            d.Name("AglomInputSnapshot");
#pragma warning disable CS0618
            d.Ignore(x => x.UserId);
            d.Ignore(x => x.CreatePreset);
#pragma warning restore CS0618
        }));
        builder.AddType(new ObjectType<ChargeComponentInput>(d => d.Name("AglomChargeComponentSnapshot")));
        builder.AddType(new ObjectType<FluxAdditionsInput>(d => d.Name("AglomFluxAdditionsSnapshot")));
        builder.AddType(new ObjectType<FluxCompositionInput>(d => d.Name("AglomFluxCompositionSnapshot")));
        builder.AddType(new ObjectType<CompositionOfCokeInput>(d => d.Name("AglomCokeSnapshot")));
        builder.AddType(new ObjectType<CompositionOfCokeAshInput>(d => d.Name("AglomCokeAshSnapshot")));
        builder.AddType(new ObjectType<AglomParametersInput>(d => d.Name("AglomParametersSnapshot")));
        return builder;
    }
}
