using System.Text.Json.Serialization;

namespace AglomSlagServer.Types;

public class AglomCalculationResult
{
    public string Message { get; set; } = "Расчёт выполнен";
    public List<AglomComponentResult> Components { get; set; } = [];
    // A receipt is transport metadata, never part of the immutable mathematical result.
    [JsonIgnore]
    public string CalculationReceipt { get; set; } = "";
    public double TotalCharge { get; set; }
    public double TotalFe { get; set; }
    public double TotalS { get; set; }
    public double TotalP { get; set; }
    public double TotalFeO { get; set; }
    public double TotalFe2O3 { get; set; }
    public double TotalCaO { get; set; }
    public double TotalSiO2 { get; set; }
    public double TotalAl2O3 { get; set; }
    public double TotalMgO { get; set; }
    public double TotalMnO { get; set; }
    public double TotalTiO2 { get; set; }
    public double TotalZn { get; set; }
    public double TotalPMPP { get; set; }
    public double CaOSiO2 { get; set; }
    public double TotalOxides { get; set; }
}
