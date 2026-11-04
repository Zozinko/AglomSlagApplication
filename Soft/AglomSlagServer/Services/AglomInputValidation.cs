using AglomCalculator.Calculation;
using AglomSlagServer.Errors;
using AglomSlagServer.Types.Inputs;

namespace AglomGraphQL.Api.Services;

internal static class AglomInputValidation
{
    public static void Validate(CalculateAglomInput input)
    {
        CalculationValidation.Require(input is not null, "Обязательные данные расчёта отсутствуют.");
#pragma warning disable CS0618
        if (input!.CreatePreset)
            throw new ApiException(PublicErrorCodes.PresetUnsupported,
                "createPreset больше не поддерживается. Сначала рассчитайте, затем сохраните именованный расчёт.");
#pragma warning restore CS0618
        CalculationValidation.FiniteTree(new
        {
            input.CompositionOfCokeAsh, input.CompositionOfCoke, input.FluxAdditions,
            input.ChargeComponents, input.AglomParameters
        });
        CalculationValidation.Require(input.ChargeComponents.Count > 0, "Добавьте хотя бы один компонент шихты.");
        foreach (var component in input.ChargeComponents)
        {
            CalculationValidation.Require(!string.IsNullOrWhiteSpace(component.Name), "Укажите название компонента шихты.");
            CalculationValidation.Require(component.Weight >= 0, "Масса компонента шихты не может быть отрицательной.");
            CalculationValidation.Percentages(component, nameof(component.Weight));
        }
        var total = input.ChargeComponents.Sum(x => x.Weight);
        CalculationValidation.Require(double.IsFinite(total) && total > 0, "Суммарная масса шихты должна быть конечной и положительной.");
        CalculationValidation.Percentages(input.FluxAdditions.Limestone);
        CalculationValidation.Percentages(input.FluxAdditions.Dolomite);
        CalculationValidation.Percentages(input.CompositionOfCokeAsh);
        CalculationValidation.Percentages(input.CompositionOfCoke, nameof(input.CompositionOfCoke.Consumption));
        CalculationValidation.Require(input.CompositionOfCoke.Consumption >= 0, "Расход коксика не может быть отрицательным.");
        CalculationValidation.Require(Enum.IsDefined(input.AglomParameters.FluxType), "Неизвестный тип флюса.");
        CalculationValidation.Require(input.AglomParameters.Basicity >= 0, "Основность агломерата не может быть отрицательной.");
        CalculationValidation.Require(input.AglomParameters.FeOinAgl >= 0 && input.AglomParameters.FeOinAgl <= 100,
            "Содержание FeO в агломерате должно быть в пределах 0–100 процентов.");
    }
}
