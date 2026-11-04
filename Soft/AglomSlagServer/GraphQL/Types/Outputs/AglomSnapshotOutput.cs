using AglomSlagServer.Types.Inputs;

namespace AglomSlagServer.Types.Outputs;

public class AglomCalculationSummaryOutput
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public string Name { get; set; } = "";
    public int? ParentId { get; set; }
    public DateTime CreatedAt { get; set; }
}

public sealed class AglomCalculationOutput : AglomCalculationSummaryOutput
{
    public CalculateAglomInput Input { get; set; } = null!;
    public AglomCalculationResult Result { get; set; } = null!;
}

public sealed class AglomCalculationPageOutput
{
    public int Page { get; set; }
    public int PageSize { get; set; }
    public int TotalCount { get; set; }
    public List<AglomCalculationSummaryOutput> Items { get; set; } = [];
}
