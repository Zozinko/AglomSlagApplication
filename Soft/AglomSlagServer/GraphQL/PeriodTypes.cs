using HotChocolate.Execution.Configuration;
using Microsoft.Extensions.DependencyInjection;
using SlagModeSolver.DTOs.Periods;

namespace AglomSlagServer;

internal static class PeriodTypes
{
    public static IRequestExecutorBuilder AddPeriodTypes(this IRequestExecutorBuilder builder)
    {
        // Extension JSON belongs to the storage/export contract. Typed GraphQL writes
        // update known fields; the service retains existing unknown fields on update.
        builder.AddType(new ObjectType<ChemicalCompositionV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<ChemicalCompositionV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<BlastParametersV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<BlastParametersV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<TopGasCompositionV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<TopGasCompositionV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<HotMetalCompositionV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<HotMetalCompositionV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<SlagCompositionV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<SlagCompositionV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<CokeDataV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<CokeDataV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<PeriodDataV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<PeriodDataV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<MaterialDataV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<MaterialDataV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<DiagnosticLimitsV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<DiagnosticLimitsV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<ProjectBlastInputsV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<ProjectBlastInputsV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<ProjectHotMetalInputsV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<ProjectHotMetalInputsV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<ProjectCokeInputsV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<ProjectCokeInputsV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<ProjectInputsV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<ProjectInputsV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<ScenarioSnapshotV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<ScenarioSnapshotV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<FactorCoefficientsV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<FactorCoefficientsV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<FactorCoefficientV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<FactorCoefficientV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<SnapshotSourceV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<SnapshotSourceV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new ObjectType<ValueProvenanceV1>(d => d.Ignore(x => x.ExtensionData)));
        builder.AddType(new InputObjectType<ValueProvenanceV1>(d => d.Ignore(x => x.ExtensionData)));
        return builder;
    }
}
