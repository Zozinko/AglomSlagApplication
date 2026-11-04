using DBStructure.Entities.Aglo;

namespace DBStructure.SeedData.Aglo;

// Versioned migration data: never edit V1 resources after release; use a new migration/version.
internal static class AgloDemoV1
{
    internal static AglomCalculation[] Rows() =>
    [
        Row(-1, "Демонстрационный расчёт — известняк", "limestone"),
        Row(-2, "Демонстрационный расчёт — доломит", "dolomite")
    ];

    private static AglomCalculation Row(int id, string name, string flux) => new()
    {
        Id = id,
        UserId = id,
        Name = name,
        ParentId = null,
        CreatedAt = new DateTime(2026, 11, 1, 0, 0, 0, DateTimeKind.Utc),
        InputJson = Read($"{flux}-input.json"),
        ResultJson = Read($"{flux}-result.json")
    };

    private static string Read(string name)
    {
        using var stream = typeof(AgloDemoV1).Assembly.GetManifestResourceStream($"DBStructure.SeedData.Aglo.V1.{name}")
            ?? throw new InvalidOperationException($"Missing Aglo demo resource: {name}");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
