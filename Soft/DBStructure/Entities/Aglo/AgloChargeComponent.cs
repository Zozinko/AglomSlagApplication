namespace DBStructure.Entities.Aglo;

public sealed class AgloChargeComponent
{
    public int Id { get; set; }
    public required string Name { get; set; }
    public double Wet { get; set; }
    public double Pmpp { get; set; }
    public double Fe { get; set; }
    public double FeO { get; set; }
    public double CaO { get; set; }
    public double SiO2 { get; set; }
    public double Al2O3 { get; set; }
    public double MgO { get; set; }
    public double TiO2 { get; set; }
    public double S { get; set; }
    public double P { get; set; }
    public double Cr { get; set; }
    public double Zn { get; set; }
    public double MnO { get; set; }
}
