using AglomSlagServer.Errors;
using SlagModeSolver;
using SlagModeSolver.DTOs.Periods;

namespace AglomGraphQL.Api.Services;

public sealed class ReferencePeriodCalculationService
{
    public ReferenceCalculationResultV1 Calculate(ScenarioSnapshotV1 input)
    {
        try { return ReferencePeriodCalculator.Calculate(input); }
        catch (ReferenceCalculationException exception) { throw new ApiException(exception.Code, exception.Message); }
        catch (Exception exception)
        {
            Console.Error.WriteLine($"{PublicErrorCodes.CalculationFailed}: {exception.GetType().Name}");
            throw CalculationValidation.Failed();
        }
    }
}
