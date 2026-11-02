using SlagModeSolver.DTOs.Periods;

namespace SlagModeSolver.ReferenceModel;

internal sealed class ReferenceTrace(List<CalculationDiagnosticV1> diagnostics, string period)
{
    public void Add(string code, string message) => diagnostics.Add(new("Warning", code, period, message));
}
