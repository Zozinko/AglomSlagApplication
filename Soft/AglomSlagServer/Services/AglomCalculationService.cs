using AglomSlagServer.Types;
using AglomSlagServer.Types.Inputs;
using AglomCalculator.Contracts;
using AglomCalculator.Services;
using AglomSlagServer.Auth;
using AglomSlagServer.Errors;

namespace AglomGraphQL.Api.Services;

public class AglomCalculationService
{
    private readonly AglomCalculatorService _calculator;
    private readonly AglomReceiptService _receipts;
    private readonly CurrentActor _actor;

    public AglomCalculationService(AglomCalculatorService calculator, AglomReceiptService receipts, CurrentActor actor)
    {
        _calculator = calculator;
        _receipts = receipts;
        _actor = actor;
    }

    private CalculateAglomRequest MapToCalculatorRequest(CalculateAglomInput input)
    {
        return new CalculateAglomRequest
        {
            ChargeComponents = input.ChargeComponents.Select(x => new ChargeComponentRequest
            {
                Name = x.Name,
                Weight = x.Weight,
                Wet = x.Wet,
                PMPP = x.PMPP,
                Fe = x.Fe,
                FeO = x.FeO,
                CaO = x.CaO,
                SiO2 = x.SiO2,
                Al2O3 = x.Al2O3,
                MgO = x.MgO,
                TiO2 = x.TiO2,
                S = x.S,
                P = x.P,
                Cr = x.Cr,
                Zn = x.Zn,
                MnO = x.MnO
            }).ToList(),

            FluxAdditions = new FluxAdditionsRequest
            {
                Limestone = new FluxCompositionRequest
                {
                    CaO = input.FluxAdditions.Limestone.CaO,
                    SiO2 = input.FluxAdditions.Limestone.SiO2,
                    Al2O3 = input.FluxAdditions.Limestone.Al2O3,
                    MgO = input.FluxAdditions.Limestone.MgO
                },
                Dolomite = new FluxCompositionRequest
                {
                    CaO = input.FluxAdditions.Dolomite.CaO,
                    SiO2 = input.FluxAdditions.Dolomite.SiO2,
                    Al2O3 = input.FluxAdditions.Dolomite.Al2O3,
                    MgO = input.FluxAdditions.Dolomite.MgO
                }
            },

            CompositionOfCoke = new CompositionOfCokeRequest
            {
                Consumption = input.CompositionOfCoke.Consumption,
                PercentAsh = input.CompositionOfCoke.PercentAsh,
                PercentSulfur = input.CompositionOfCoke.PercentSulfur,
                PercentVolatiles = input.CompositionOfCoke.PercentVolatiles
            },

            AglomParameters = new AglomParametersRequest
            {
                Basicity = input.AglomParameters.Basicity,
                FeOInAgl = input.AglomParameters.FeOinAgl,
                FluxType = input.AglomParameters.FluxType,
            },

            CompositionOfCokeAsh = new CompositionOfCokeAshRequest
            {
                Fe = input.CompositionOfCokeAsh.Fe,
                CaO = input.CompositionOfCokeAsh.CaO,
                SiO2 = input.CompositionOfCokeAsh.SiO2,
                Al2O3 = input.CompositionOfCokeAsh.Al2O3,
                MgO = input.CompositionOfCokeAsh.MgO,
                P = input.CompositionOfCokeAsh.P
            }
        };
    }

    public AglomCalculationResult Calculate(CalculateAglomInput input)
    {
        AglomInputValidation.Validate(input);
        var owner = _actor.UserId;
        try
        {
            var calculatorRequest = MapToCalculatorRequest(input);
            var calculatorResponse = _calculator.Calculate(calculatorRequest);
            var result = new AglomCalculationResult
            {
                Message = "Расчёт выполнен",
                TotalCharge = calculatorResponse.TotalCharge,
                TotalFe = calculatorResponse.TotalFe,
                TotalS = calculatorResponse.TotalS,
                TotalP = calculatorResponse.TotalP,
                TotalFeO = calculatorResponse.TotalFeO,
                TotalFe2O3 = calculatorResponse.TotalFe2O3,
                TotalCaO = calculatorResponse.TotalCaO,
                TotalSiO2 = calculatorResponse.TotalSiO2,
                TotalAl2O3 = calculatorResponse.TotalAl2O3,
                TotalMgO = calculatorResponse.TotalMgO,
                TotalMnO = calculatorResponse.TotalMnO,
                TotalTiO2 = calculatorResponse.TotalTiO2,
                TotalZn = calculatorResponse.TotalZn,
                TotalPMPP = calculatorResponse.TotalPMPP,
                CaOSiO2 = calculatorResponse.CaOSiO2,
                TotalOxides = calculatorResponse.TotalOxides,

                Components = calculatorResponse.Components
                    .Select(x => new AglomComponentResult
                    {
                        ComponentName = x.ComponentName,
                        ReportComponentOfCharge = x.ReportComponentOfCharge,
                        ReportFe = x.ReportFe,
                        ReportS = x.ReportS,
                        ReportP = x.ReportP,
                        ReportFeO = x.ReportFeO,
                        ReportFe2O3 = x.ReportFe2O3,
                        ReportCaO = x.ReportCaO,
                        ReportSiO2 = x.ReportSiO2,
                        ReportAl2O3 = x.ReportAl2O3,
                        ReportMgO = x.ReportMgO,
                        ReportMnO = x.ReportMnO,
                        ReportTiO2 = x.ReportTiO2,
                        ReportZn = x.ReportZn,
                        ReportPMPP = x.ReportPMPP,
                        ReportCaO_SiO2 = x.ReportCaO_SiO2,
                        ReportOxideSum = x.ReportOxideSum
                    })
                    .ToList()
            };
            CalculationValidation.FiniteTree(result, output: true);
            if (result.Components.Count == 0) throw CalculationValidation.Failed();
            result.CalculationReceipt = _receipts.Issue(owner, input, result);
            return result;
        }
        catch (ApiException) { throw; }
        catch (Exception exception)
        {
            Console.Error.WriteLine($"{PublicErrorCodes.CalculationFailed}: {exception.GetType().Name}");
            throw CalculationValidation.Failed();
        }
    }
}