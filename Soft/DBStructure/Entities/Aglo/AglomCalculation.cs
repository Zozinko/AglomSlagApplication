namespace DBStructure.Entities.Aglo;

/// <summary>An explicitly saved, immutable calculation snapshot; only its name may change.</summary>
public class AglomCalculation
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public required string Name { get; set; }
    public int? ParentId { get; set; }
    public required string InputJson { get; set; }
    public required string ResultJson { get; set; }
    public DateTime CreatedAt { get; set; }

    public AglomCalculation? Parent { get; set; }
    public List<AglomCalculation> Children { get; set; } = [];
}
