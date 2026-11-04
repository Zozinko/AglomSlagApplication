using System.Text.Json.Serialization;

namespace AglomSlagServer.Types.Inputs;

public class CalculateAglomInput
{
    [Obsolete("Владелец определяется из текущей сессии; поле игнорируется.")]
    [JsonIgnore]
    public int? UserId { get; set; }
    public CompositionOfCokeAshInput CompositionOfCokeAsh { get; set; } = null!;
    public CompositionOfCokeInput CompositionOfCoke { get; set; } = null!;
    public FluxAdditionsInput FluxAdditions { get; set; } = null!;
    public List<ChargeComponentInput> ChargeComponents { get; set; } = null!;
    public AglomParametersInput AglomParameters { get; set; } = null!;
    [Obsolete("Используйте отдельное сохранение именованного расчёта.")]
    [DefaultValue(false)]
    [JsonIgnore]
    public bool CreatePreset { get; set; }
}
