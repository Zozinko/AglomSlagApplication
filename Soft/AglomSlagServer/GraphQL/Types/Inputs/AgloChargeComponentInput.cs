namespace AglomSlagServer.Types.Inputs;

public sealed record AgloChargeComponentInput(
    string Name, double Wet, double Pmpp, double Fe, double FeO, double CaO,
    double SiO2, double Al2O3, double MgO, double TiO2, double S, double P,
    double Cr, double Zn, double MnO);
