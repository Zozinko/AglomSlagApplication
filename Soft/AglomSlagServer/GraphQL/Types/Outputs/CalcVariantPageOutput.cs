using HotChocolate;

namespace AglomSlagServer.Types.Outputs;

[GraphQLName("CalcVariantPage")]
public sealed class CalcVariantPageOutput
{
    public List<CalcVariantBriefOutput> Items { get; set; } = [];
    public int TotalCount { get; set; }
    public int Page { get; set; }
    public int PageSize { get; set; }
}

// List metadata only. Full inputs, results and relations belong to calcVariantById.
[GraphQLName("CalcVariantBrief")]
public sealed class CalcVariantBriefOutput
{
    public int VariantId { get; set; }
    public int Revision { get; set; }
    public int UserId { get; set; }
    public int BfId { get; set; }
    public DateTime CalcDate { get; set; }
    public DateTime? SaveTime { get; set; }
    public string VariantName { get; set; } = string.Empty;
    public bool IsImport { get; set; }
    public int? ParentId { get; set; }
}
