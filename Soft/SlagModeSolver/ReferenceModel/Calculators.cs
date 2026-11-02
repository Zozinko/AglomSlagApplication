// Port of the user-provided and accepted reference. See source-manifest.json.
// Adaptations: namespace/visibility and diagnostic instrumentation; formulas retained.
namespace SlagModeSolver.ReferenceModel;

internal static class ChargeCalculator
{
    public static ChemicalComposition WeightedComposition(IEnumerable<BurdenMaterial> materials)
    {
        var list = materials.Where(x => x.Amount > 0).ToList();
        var sum = list.Sum(x => x.Amount);
        if (sum <= 0) throw new InvalidOperationException("Сумма расходов/долей ЖРМ должна быть положительной.");
        double W(Func<ChemicalComposition, double> f) => list.Sum(x => x.Amount * f(x.Composition)) / sum;
        return new ChemicalComposition
        {
            Fe = W(c => c.Fe), FeO = W(c => c.FeO), Fe2O3 = W(c => c.Fe2O3), SiO2 = W(c => c.SiO2),
            Al2O3 = W(c => c.Al2O3), CaO = W(c => c.CaO), MgO = W(c => c.MgO), MnO = W(c => c.MnO),
            TiO2 = W(c => c.TiO2), P = W(c => c.P), S = W(c => c.S), Zn = W(c => c.Zn),
            LossOnIgnition = W(c => c.LossOnIgnition), H2O = W(c => c.H2O), Cr = W(c => c.Cr)
        };
    }

    public static double WeightedReducibility(IEnumerable<BurdenMaterial> materials)
    {
        var list = materials.Where(x => x.Amount > 0).ToList();
        var sum = list.Sum(x => x.Amount);
        return sum <= 0 ? 0 : list.Sum(x => x.Amount * x.Reducibility) / sum;
    }

    /// <summary>
    /// Баланс шлакообразующих, соответствующий unCalculate.pas старого ПО.
    /// Для базы используется фактический Fe чугуна, для совместимости расход ЖРМ считается по 94 % Fe,
    /// как в исходном Delphi-коде. Это значение можно сравнивать с актуальной методикой отдельно.
    /// </summary>
    public static MaterialBalanceResult CalculateSlagByBalance(PeriodData p, double titaniumDistribution = 0, double? hotMetalSulfurForBalance = null, ReferenceTrace? trace = null)
    {
        var ore = WeightedComposition(p.IronOreMaterials);
        if (ore.Fe <= 0) throw new InvalidOperationException("Средневзвешенное содержание Fe в ЖРМ должно быть > 0.");
        var oreRate = 94.0 * 1000.0 / ore.Fe;

        double AshOx(Func<ChemicalComposition, double> f) => p.Coke.RateKgPerTHm * p.Coke.AshPct / 100.0 * f(p.Coke.AshComposition) / 100.0;
        double FluxOx(Func<ChemicalComposition, double> f) => p.Fluxes.Sum(x => x.Amount * f(x.Composition) / 100.0);

        var ca = oreRate * ore.CaO / 100.0 + AshOx(c => c.CaO) + FluxOx(c => c.CaO);
        var si = oreRate * ore.SiO2 / 100.0 + AshOx(c => c.SiO2) + FluxOx(c => c.SiO2) - p.HotMetal.Si * 10.0 * 2.14;
        var al = oreRate * ore.Al2O3 / 100.0 + AshOx(c => c.Al2O3) + FluxOx(c => c.Al2O3);
        var mg = oreRate * ore.MgO / 100.0 + AshOx(c => c.MgO) + FluxOx(c => c.MgO);
        // unCalculate.pas, строки 336–340: в шлак переходит 40 % MnO как из руды,
        // так и из флюсов. FluxOx уже делит проценты на 100; повторно делить НЕЛЬЗЯ.
        var mn = (oreRate * ore.MnO / 100.0 + FluxOx(c => c.MnO)) * 0.4;
        var feo = (oreRate * ore.Fe / 100.0 + p.Coke.RateKgPerTHm * p.Coke.AshPct / 100.0 * p.Coke.AshComposition.Fe / 100.0) * 72.0 / 56.0 * 0.001;
        var sulfurInput = oreRate * ore.S / 100.0 + p.Coke.RateKgPerTHm * p.Coke.SulfurPct / 100.0 + p.Fluxes.Sum(x => x.Amount * x.Composition.S / 100.0);
        var sulfurInHotMetal = hotMetalSulfurForBalance ?? p.HotMetal.S;
        var s = sulfurInput * 0.90 - sulfurInHotMetal / 100.0 * 1000.0;
        var tiIn = oreRate * ore.TiO2 / 100.0 + FluxOx(c => c.TiO2);
        if (titaniumDistribution < 0 || titaniumDistribution > 0.999999) trace?.Add("REFERENCE_TI_DISTRIBUTION_CLAMP", "Распределение Ti ограничено диапазоном 0..0.999999 по эталону.");
        var tio2 = tiIn * (1.0 - Math.Clamp(titaniumDistribution, 0, 0.999999));

        var mass = ca + si + al + mg + mn + feo + s + tio2;
        if (mass <= 0) throw new InvalidOperationException("Расчетная масса шлакообразующих компонентов должна быть > 0.");

        var slag = new SlagComposition
        {
            CaO = ca / mass * 100.0, SiO2 = si / mass * 100.0, Al2O3 = al / mass * 100.0, MgO = mg / mass * 100.0,
            MnO = mn / mass * 100.0, FeO = feo / mass * 100.0, S = s / mass * 100.0, TiO2 = tio2 / mass * 100.0
        };
        return new MaterialBalanceResult(oreRate, slag, mass, ore, sulfurInput, titaniumDistribution);
    }

    public static double TitaniumDistributionFromBase(PeriodData p, MaterialBalanceResult balance)
    {
        // unCalculate.pas, строки 300–308. Старое ПО определяет выход шлака
        // по фактической массовой доле CaO и учитывает здесь только флюсы №1, 4, 5.
        // НЕ подменять этот выход суммой всех расчетных оксидов (balance.SlagMass).
        if (p.Slag.CaO <= 0)
            throw new InvalidOperationException("Для расчета распределения титана требуется фактическое содержание CaO в базовом шлаке.");
        double FluxCa(int index) => index < p.Fluxes.Count
            ? p.Fluxes[index].Amount * p.Fluxes[index].Composition.CaO : 0.0;
        var inputCaO = balance.OreRate * balance.WeightedOreComposition.CaO
            + 0.01 * p.Coke.RateKgPerTHm * p.Coke.AshPct * p.Coke.AshComposition.CaO
            + FluxCa(0) + FluxCa(3) + FluxCa(4);
        var slagOutputByCaO = inputCaO / p.Slag.CaO;
        var ironTitaniumAsOxide = p.HotMetal.Ti * 10.0 * 1.67;
        var den = p.Slag.TiO2 / 100.0 * slagOutputByCaO + ironTitaniumAsOxide;
        return den <= 0 ? 0 : ironTitaniumAsOxide / den;
    }
}

internal static class SlagCalculator
{
    public static SlagProperties Calculate(PeriodData p, SlagComposition? slag = null, double sulfurDistributionOverride = double.NaN, ReferenceTrace? trace = null)
    {
        slag ??= p.Slag;
        if (slag.SiO2 <= 0 || slag.Al2O3 < 0 || slag.CaO < 0 || slag.MgO < 0)
            throw new InvalidOperationException("Некорректный состав шлака.");

        var alphaDen = slag.SiO2 + 0.9 * slag.MgO;
        var alpha = Math.Abs(alphaDen) < 1e-12 ? 0 : (1.84 * slag.SiO2 - 0.9 * slag.CaO) / alphaDen;
        var numerator = slag.CaO + alpha * slag.MgO;
        var generalizedDen = slag.SiO2 + 0.6 * slag.Al2O3 * (numerator / slag.SiO2 - 1.19);
        var generalized = Math.Abs(generalizedDen) < 1e-12 ? double.NaN : numerator / generalizedDen;
        var b1 = slag.CaO / slag.SiO2;
        var b2 = (slag.CaO + slag.MgO) / slag.SiO2;
        var b3 = (slag.CaO + slag.MgO) / Math.Max(1e-12, slag.SiO2 + slag.Al2O3);

        var triSum = slag.CaO + slag.SiO2 + slag.Al2O3;
        if (triSum <= 0) throw new InvalidOperationException("Сумма CaO+SiO2+Al2O3 должна быть > 0.");
        var ca = slag.CaO / triSum * 100.0;
        var si = slag.SiO2 / triSum * 100.0;
        var al = 100.0 - ca - si;
        if (Math.Abs(si) < 1e-12 || Math.Abs(al) < 1e-12) throw new InvalidOperationException("Невозможно рассчитать вязкость: SiO2 или Al2O3 равен нулю.");

        var eta1400e = 103.17 - 2.3838 * ca + 0.0466 * si - 0.2523 * al + 18.7782 * (ca / si) + 0.0036 * (si / al);
        var eta1500e = 24.4038 - 0.63 * ca + 0.1594 * si + 0.1649 * al + 0.0106 * (ca / si) + 0.1057 * (si / al);
        var mg = slag.MgO;
        double eta1400, eta1500;
        if (slag.TiO2 < 2.0)
        {
            eta1400 = eta1400e - (-0.0611 * mg * mg + 1.5534 * mg - 5.17) - 0.4 * slag.TiO2;
            eta1500 = eta1500e - (-0.0278 * mg * mg + 0.7378 * mg - 1.96) - 0.1 * slag.TiO2;
        }
        else
        {
            eta1400 = eta1400e - (-0.0611 * mg * mg + 1.5534 * mg - 5.17) - 0.077 * slag.TiO2;
            eta1500 = eta1500e - (-0.0278 * mg * mg + 0.7378 * mg - 1.96) - 0.03 * slag.TiO2;
            const double periodBetweenDischarges = 2.0;
            eta1400 += (0.000126 * slag.TiO2 + 0.001769 * slag.TiO2 * slag.TiO2) * periodBetweenDischarges;
            eta1500 += (-0.0124 * slag.TiO2 + 0.003323 * slag.TiO2 * slag.TiO2) * periodBetweenDischarges;
        }

        if (eta1400 < 1.000001 || eta1500 < 1.000001) trace?.Add("REFERENCE_VISCOSITY_FLOOR", "Применён эталонный нижний предел вязкости 1.000001 пуаз.");
        eta1400 = Math.Max(1.000001, eta1400);
        eta1500 = Math.Max(1.000001, eta1500);
        double LgLg(double x) => Math.Log10(Math.Log10(x));
        double Eta(double a, double b, double t) => Math.Pow(10.0, Math.Pow(10.0, a + b * t));
        var polyB = -0.01 * (LgLg(eta1400) - LgLg(eta1500));
        if (Math.Abs(polyB) < 1e-12) throw new InvalidOperationException("Политерма вязкости вырождена.");
        var polyA = LgLg(eta1500) - 1500.0 * polyB;
        var t7 = (polyA - LgLg(7.0)) / -polyB;
        var t25 = (polyA - LgLg(25.0)) / -polyB;
        var tSlag = p.HotMetalTemperatureC + 80.0 * p.HotMetal.Si - 10.0 * p.HotMetal.Si * p.HotMetal.Si;
        var etaWork = Eta(polyA, polyB, tSlag);
        var eta1450 = Eta(polyA, polyB, 1450.0);
        if (t7 - t25 < 1e-9) trace?.Add("REFERENCE_VISCOSITY_GRADIENT_FLOOR", "Знаменатель градиента 25–7 ограничен 1e-9 по эталону.");
        var gradient = (25.0 - 7.0) / Math.Max(1e-9, t7 - t25);
        var gradient14001500 = eta1400 - eta1500;
        var ce = p.HotMetal.C + 0.63 * p.HotMetal.Si + 0.40 * p.HotMetal.P;
        var fS = Math.Pow(10.0, 0.11 * ce + 0.006 * ce * ce);
        var pco = CalculatePco(p, trace);
        var ls = double.IsNaN(sulfurDistributionOverride)
            ? (p.HotMetal.S > 0 ? slag.S / p.HotMetal.S : double.NaN)
            : sulfurDistributionOverride;

        var points = new List<(double T, double Eta)>();
        for (double t = 1350; t <= 1550; t += 10) points.Add((t, Eta(polyA, polyB, t)));
        return new SlagProperties(b1, generalized, b2, b3, eta1400, eta1450, eta1500, polyA, polyB, t7, t25, tSlag, etaWork, gradient, gradient14001500, fS, pco, ls, points);
    }

    public static double CalculatePco(PeriodData p, ReferenceTrace? trace = null)
    {
        // Точная схема старого ПО: состав фурменного газа на 1 кг углерода кокса.
        // Base() в Delphi использует BaseRd(), т.е. баланс восстановительных
        // газов и оксидов, а не закомментированную линейную формулу от Vпг.
        trace?.Add("REFERENCE_PCO_DUST_FEO_50", "Газовый расчёт Pco использует эталонные 50 % FeO пыли независимо от предела первичного шлака.");
        var rd = PrimarySlagCalculator.CalculateDirectReduction(
            p, ChargeCalculator.WeightedComposition(p.IronOreMaterials), 50.0, trace);
        var carbonIn = 0.01 * p.Coke.RateKgPerTHm * (100.0 - p.Coke.AshPct - p.Coke.SulfurPct - p.Coke.VolatilesPct);
        var cDirectIron = 94.41 * 10.0 * rd * 0.214;
        var cImpurities = 2.18 * p.HotMetal.Mn + 9.68 * p.HotMetal.P + 8.57 * p.HotMetal.Si;
        var cMethane = 0.008 * carbonIn;
        var cTuyere = carbonIn - (10.0 * p.HotMetal.C + cDirectIron + cImpurities + cMethane);
        if (cTuyere <= 1e-9) { trace?.Add("REFERENCE_PCO_FALLBACK", "Для Pco применено эталонное приближение 0.45*(давление+1): неположительный углерод у фурм."); return Math.Max(0, p.Blast.PressureAti + 1.0) * 0.45; }
        var sigma = p.Blast.NaturalGasM3PerTHm / cTuyere;
        var den = 0.01 * p.Blast.OxygenPct + 0.00062 * p.Blast.HumidityGm3;
        if (den <= 1e-12) return 0;
        var vco = 1.8667 + sigma;
        var vh2 = (0.9333 + 0.5 * sigma) / den * 0.00124 * p.Blast.HumidityGm3 + 2.0 * sigma;
        var vn2 = (0.9333 + 0.5 * sigma) / den * (1.0 - 0.01 * p.Blast.OxygenPct);
        var sum = vco + vh2 + vn2;
        return sum <= 0 ? 0 : (p.Blast.PressureAti + 1.0) * vco / sum;
    }
}

internal static class TechEconomicCalculator
{
    static double C(Dictionary<string, double> d, string k) => d.GetValueOrDefault(k);
    static double Flux(PeriodData p, string contains)
        => p.Fluxes.FirstOrDefault(x => x.Name.Contains(contains, StringComparison.OrdinalIgnoreCase))?.Amount ?? 0.0;

    public static TechEconomicResult Calculate(PeriodData b, PeriodData p, FactorCoefficients c)
    {
        var bw = ChargeCalculator.WeightedComposition(b.IronOreMaterials);
        var pw = ChargeCalculator.WeightedComposition(p.IronOreMaterials);
        var br = ChargeCalculator.WeightedReducibility(b.IronOreMaterials);
        var pr = ChargeCalculator.WeightedReducibility(p.IronOreMaterials);
        var baseCoke = b.Coke.RateKgPerTHm;

        var coke = baseCoke
            - C(c.Coke, "NaturalGasReplacement") * (p.Blast.NaturalGasM3PerTHm - b.Blast.NaturalGasM3PerTHm)
            - C(c.Coke, "HotBlast") / 100.0 * baseCoke * (p.Blast.TemperatureC - b.Blast.TemperatureC)
            - C(c.Coke, "OreFe") / 100.0 * baseCoke * (pw.Fe - bw.Fe)
            + C(c.Coke, "HotMetalSi") / 100.0 * baseCoke * (p.HotMetal.Si - b.HotMetal.Si)
            + C(c.Coke, "CokeAsh") / 100.0 * baseCoke * (p.Coke.AshPct - b.Coke.AshPct)
            + C(c.Coke, "M25") / 100.0 * baseCoke * (b.Coke.DurabilityM25 - p.Coke.DurabilityM25)
            + C(c.Coke, "M10") / 100.0 * baseCoke * (p.Coke.AbrasionM10 - b.Coke.AbrasionM10)
            + C(c.Coke, "Humidity") / 100.0 * baseCoke * (p.Blast.HumidityGm3 - b.Blast.HumidityGm3)
            + baseCoke / 100.0 * (Flux(p, "кварц") - Flux(b, "кварц")) / 10.0 * C(c.Coke, "Quartzite")
            + baseCoke / 100.0 * (Flux(p, "извест") - Flux(b, "извест")) / 10.0 * C(c.Coke, "RawLimestone")
            + baseCoke / 100.0 * (p.Coke.HotStrength - b.Coke.HotStrength) * C(c.Coke, "HotStrength")
            + baseCoke / 100.0 * (p.Coke.Reactivity - b.Coke.Reactivity) * C(c.Coke, "Reactivity")
            + baseCoke / 100.0 * (p.Coke.FractionOver80 - b.Coke.FractionOver80) * C(c.Coke, "Fraction80")
            + C(c.Coke, "Reducibility") * (pr - br);

        var q0 = b.ProductivityTDay;
        var q = q0
            - C(c.Productivity, "HotBlast") / 100.0 * q0 * (p.Blast.TemperatureC - b.Blast.TemperatureC)
            + C(c.Productivity, "OreFe") / 100.0 * q0 * (pw.Fe - bw.Fe)
            - C(c.Productivity, "HotMetalSi") / 100.0 * q0 * (p.HotMetal.Si - b.HotMetal.Si)
            - C(c.Productivity, "CokeAsh") / 100.0 * q0 * (p.Coke.AshPct - b.Coke.AshPct)
            + C(c.Productivity, "Oxygen") / 100.0 * q0 * (p.Blast.OxygenPct - b.Blast.OxygenPct)
            + C(c.Productivity, "M25") / 100.0 * q0 * (p.Coke.DurabilityM25 - b.Coke.DurabilityM25)
            + C(c.Productivity, "M10") / 100.0 * q0 * (b.Coke.AbrasionM10 - p.Coke.AbrasionM10)
            + C(c.Productivity, "Humidity") / 100.0 * q0 * (b.Blast.HumidityGm3 - p.Blast.HumidityGm3)
            + q0 / 100.0 * (Flux(p, "кварц") - Flux(b, "кварц")) / 10.0 * C(c.Productivity, "Quartzite")
            + q0 / 100.0 * (Flux(p, "извест") - Flux(b, "извест")) / 10.0 * C(c.Productivity, "RawLimestone")
            + q0 / 100.0 * (p.Coke.HotStrength - b.Coke.HotStrength) * C(c.Productivity, "HotStrength")
            + q0 / 100.0 * (p.Coke.Reactivity - b.Coke.Reactivity) * C(c.Productivity, "Reactivity")
            + q0 / 100.0 * (p.Coke.FractionOver80 - b.Coke.FractionOver80) * C(c.Productivity, "Fraction80")
            + C(c.Productivity, "Reducibility") * q0 / 100.0 * (pr - br);

        return new TechEconomicResult(coke, q);
    }
}

internal static class PrimarySlagCalculator
{
    public static PrimarySlagResult Calculate(PeriodData p, MaterialBalanceResult balance, SlagProperties finalSlag, double dustFeOPct = 50.0, ReferenceTrace? trace = null)
    {
        var o = balance.WeightedOreComposition;
        if (o.SiO2 <= 0) throw new InvalidOperationException("Для расчета первичного шлака содержание SiO2 в ЖРМ должно быть > 0.");

        // unCalculate.pas: температуры начала плавления и расплавления ЖРМ.
        var ratio = o.CaO / o.SiO2;
        var tStart = 1085.3 + 63.8 * ratio + 25.3 * o.MgO - 13.8 * o.Al2O3 - 0.2 * o.FeO - 11.6 * o.MnO;
        var tMelt = 1468.4 - 10.4 * ratio - 20.7 * o.MgO + 24.7 * o.Al2O3 - 5.2 * o.FeO - 7.4 * o.MnO;
        var correctedInterval = 0.5 * (tMelt - tStart);
        var tLower = tStart + correctedInterval;

        var rd = CalculateDirectReduction(p, o, dustFeOPct, trace);
        var tMean = (p.HotMetalTemperatureC + 0.01 * finalSlag.SlagTemperature * balance.SlagMass) /
                    (1.0 + 0.01 * balance.SlagMass);
        const double lowerHeatExchangeHeight = 6.0;
        const double reserveZoneTemperature = 950.0;
        var temperatureGradient = (tMean - reserveZoneTemperature) / lowerHeatExchangeHeight;
        var cohesiveHeight = Math.Abs(temperatureGradient) < 1e-12 ? double.NaN : correctedInterval / temperatureGradient;

        // Старый код использует фактическую сумму ЖРМ в базе. В проектном файле вместо расходов хранятся доли;
        // в этом случае используется рассчитанный расход ЖРМ с учетом принятой в старом алгоритме 1%-ной потери и двойного выноса пыли.
        var enteredOreSum = p.IronOreMaterials.Where(x => x.Amount > 0).Sum(x => x.Amount);
        var oreMass = enteredOreSum > 10.0 ? enteredOreSum : balance.OreRate / 0.99 + 2.0 * p.DustKgPerTHm;

        // unCalculate.pas: масса FeO первичного шлака при 1000 °C и массы остальных оксидов.
        var mFeOPrimary = 10.0 * 94.0 * rd * 72.0 / 56.0;
        var mCaO = oreMass * o.CaO / 100.0;
        var mSiO2 = oreMass * o.SiO2 / 100.0;
        var mAl2O3 = oreMass * o.Al2O3 / 100.0;
        var mMgO = oreMass * o.MgO / 100.0;
        var mNonFeO = mCaO + mSiO2 + mAl2O3 + mMgO;
        var primaryMassAt1000 = mFeOPrimary + mNonFeO;
        if (primaryMassAt1000 <= 0) throw new InvalidOperationException("Расчетная масса первичного шлака должна быть > 0.");
        var feOAt1000 = mFeOPrimary / primaryMassAt1000 * 100.0;

        // Балон: при 1000 °C FeO=50 %, при 1350 °C FeO=3 %; старое ПО масштабирует эту зависимость
        // на расчетное FeO при 1000 °C.
        const double tBalon = 1000.0;
        const double feOBalonAt1000 = 50.0;
        const double feOBalonAt1350 = 3.0;
        const double tBalonSlag = 1350.0;
        var feOFinalPrimary = feOAt1000 / feOBalonAt1000 * feOBalonAt1350;
        if (feOFinalPrimary < 1e-9) trace?.Add("REFERENCE_PRIMARY_FEO_FLOOR", "FeO первичного расплава ограничено 1e-9 по эталону.");
        feOFinalPrimary = Math.Max(1e-9, feOFinalPrimary);
        var exp = -(Math.Log(feOAt1000 / feOFinalPrimary) / (1.0 / tBalon - 1.0 / tBalonSlag));
        var k0 = feOAt1000 * Math.Exp(exp / 1000.0);

        double FeOAt(double t) => k0 * Math.Exp(-exp / t);
        double PrimaryMass(double t)
        {
            var f = FeOAt(t);
            var den = 1.0 - 0.01 * f;
            if (Math.Abs(den) < 1e-12) throw new InvalidOperationException("Расчет первичного шлака привел к делению на ноль.");
            return primaryMassAt1000 * (1.0 - 0.01 * feOAt1000) / den;
        }
        SlagComposition CompositionAt(double t)
        {
            var u = PrimaryMass(t);
            return new SlagComposition
            {
                CaO = mCaO / u * 100.0,
                SiO2 = mSiO2 / u * 100.0,
                Al2O3 = mAl2O3 / u * 100.0,
                MgO = mMgO / u * 100.0,
                FeO = (u - mNonFeO) / u * 100.0
            };
        }

        var start = CompositionAt(tStart);
        var lower = CompositionAt(tLower);

        // unCalculate.pas: FeO-зависимая диаграмма + поправки на основность и Al2O3.
        var primaryBasicity = mCaO / Math.Max(1e-12, mSiO2);
        var etaStart = CorrectionToFeO(tStart, start.FeO) + 196.0 * (primaryBasicity - 1.0) + 7.2 * (start.Al2O3 - 10.0);
        var etaLower = CorrectionToFeO(tLower, lower.FeO) + 4.0 * (primaryBasicity - 1.0) + 0.45 * (lower.Al2O3 - 10.0);
        if (etaStart < 1.000001 || etaLower < 1.000001) trace?.Add("REFERENCE_PRIMARY_VISCOSITY_FLOOR", "Применён эталонный нижний предел первичной вязкости 1.000001 пуаз.");
        etaStart = Math.Max(1.000001, etaStart);
        etaLower = Math.Max(1.000001, etaLower);

        var logStart = Math.Log10(Math.Log10(etaStart));
        var logLower = Math.Log10(Math.Log10(etaLower));
        if (tLower - tStart < 1e-9) trace?.Add("REFERENCE_PRIMARY_INTERVAL_FLOOR", "Температурный интервал первичной политермы ограничен 1e-9 по эталону.");
        var polyB = -(logStart - logLower) / Math.Max(1e-9, tLower - tStart);
        var polyA = logStart - tStart * polyB;
        double Eta(double t) => Math.Pow(10.0, Math.Pow(10.0, polyA + polyB * t));
        var crystallization = Math.Abs(polyB) < 1e-12 ? double.NaN : (polyA - Math.Log10(Math.Log10(25.0))) / -polyB;

        var points = new List<(double T, double Eta)>();
        var graphStart = Math.Floor(Math.Min(tStart, tLower) / 10.0) * 10.0;
        var graphEnd = Math.Ceiling(Math.Max(tStart, tLower) / 10.0) * 10.0;
        for (double t = graphStart; t <= graphEnd; t += 10.0) points.Add((t, Eta(t)));

        return new PrimarySlagResult(tStart, tMelt, tLower, tMean, cohesiveHeight, rd, etaStart, etaLower, crystallization, start, lower, points);
    }

    internal static double CalculateDirectReduction(PeriodData p, ChemicalComposition ore, double dustFeOPct, ReferenceTrace? trace = null)
    {
        // BaseRd из исходного unCalculate.pas. Если колошниковый газ/расход дутья не заданы (типично для project),
        // применяется историческое приближение, также присутствующее в исходниках как прежний вариант расчета.
        if (p.TopGas.CO <= 0 || p.TopGas.CO2 <= 0 || p.Blast.FlowM3Min <= 0 || p.ProductivityTDay <= 0)
        {
            trace?.Add("REFERENCE_DIRECT_REDUCTION_FALLBACK", "Неполные газ/дутьё/производительность: эталонное линейное приближение rd с пределами 0.05..0.95.");
            return Math.Clamp(0.57 - 0.00214 * p.Blast.NaturalGasM3PerTHm, 0.05, 0.95);
        }
        try
        {
            var fe2o3Pct = 1.43 * (ore.Fe - 0.78 * ore.FeO);
            var sumOre = p.IronOreMaterials.Sum(x => x.Amount);
            if (sumOre <= 10.0) sumOre = 94.0 * 1000.0 / Math.Max(1e-12, ore.Fe) / 0.99 + 2.0 * p.DustKgPerTHm;
            var mFe2O3 = fe2o3Pct * 0.01 * sumOre;
            var mFeO = 0.01 * (sumOre * ore.FeO + 0.01 * p.Coke.RateKgPerTHm * p.Coke.AshPct * p.Coke.AshComposition.Fe * 72.0 / 56.0 - p.DustKgPerTHm * dustFeOPct);
            var oxygenTotal = 0.3 * mFe2O3 + 0.22 * mFeO;
            var gasDen = 0.01 * (100.0 - p.TopGas.CO - p.TopGas.CO2 - p.TopGas.H2);
            if (gasDen <= 1e-12) throw new InvalidOperationException();
            var gas1 = p.Blast.FlowM3Min * (1.0 - 0.01 * p.Blast.OxygenPct) / gasDen;
            var blastPerT = p.Blast.FlowM3Min * 24.0 * 60.0 / p.ProductivityTDay;
            var gas2 = gas1 * 24.0 * 60.0 / p.ProductivityTDay;
            var limestone = p.Fluxes.FirstOrDefault(x => x.Name.Contains("извест", StringComparison.OrdinalIgnoreCase));
            var co2FromLimestone = limestone == null ? 0.0 : 0.51 * limestone.Amount * limestone.Composition.LossOnIgnition;
            var co2Indirect = 0.01 * (gas2 * p.TopGas.CO2 - co2FromLimestone);
            var oFe2O3 = 0.1 * mFe2O3;
            var vCo2Fe2O3 = 1.4 * oFe2O3;
            var oFeOIndirect = 0.71 * (co2Indirect - vCo2Fe2O3);
            var totalH2 = 0.00124 * blastPerT * p.Blast.HumidityGm3 + 2.0 * p.Blast.NaturalGasM3PerTHm;
            var coUse = p.TopGas.CO2 / (p.TopGas.CO + p.TopGas.CO2) * 100.0;
            var h2Use = 0.88 * coUse + 0.1;
            var oH2 = 0.357 * h2Use / 100.0 * totalH2;
            if (oxygenTotal > 0 && ((oxygenTotal - oFe2O3 - oFeOIndirect - oH2) / oxygenTotal < 0.05 || (oxygenTotal - oFe2O3 - oFeOIndirect - oH2) / oxygenTotal > 0.95)) trace?.Add("REFERENCE_RD_CLAMP", "Степень восстановления ограничена 0.05..0.95 по эталону.");
            if (oxygenTotal <= 0) trace?.Add("REFERENCE_DIRECT_REDUCTION_DEFAULT", "Неположительный кислородный баланс: эталонное rd=0.5.");
            return oxygenTotal <= 0 ? 0.5 : Math.Clamp((oxygenTotal - oFe2O3 - oFeOIndirect - oH2) / oxygenTotal, 0.05, 0.95);
        }
        catch
        {
            trace?.Add("REFERENCE_DIRECT_REDUCTION_FALLBACK", "Газовый баланс не выполнен; использовано эталонное линейное приближение rd с пределами 0.05..0.95.");
            return Math.Clamp(0.57 - 0.00214 * p.Blast.NaturalGasM3PerTHm, 0.05, 0.95);
        }
    }

    static double CorrectionToFeO(double t, double feo)
    {
        double N0(double x) => -9823578.36305627 + 39552.662550826 * x - 63.5985033088085 * x * x + 0.0510559620817881 * Math.Pow(x, 3) - 0.0000204653316764588 * Math.Pow(x, 4) + 0.00000000327711172748048 * Math.Pow(x, 5);
        double N6(double x) => 4179857.61038147 - 16269.1284356325 * x + 25.3410714651335 * x * x - 0.0197433681552487 * Math.Pow(x, 3) + 0.00000769351694786231 * Math.Pow(x, 4) - 0.00000000119950202073373 * Math.Pow(x, 5);
        double N12(double x) => 7424351.45741831 - 29061.4309088903 * x + 45.5063458286928 * x * x - 0.0356300356637368 * Math.Pow(x, 3) + 0.0000139487239077747 * Math.Pow(x, 4) - 0.00000000218425147420428 * Math.Pow(x, 5);
        const double a = 0.0, b = 6.0, c = 12.0;
        var y1 = N0(t); var y2 = N6(t); var y3 = N12(t);
        var b3 = ((y1 - y3) / (a - c) - (y1 - y2) / (a - b)) / (c - b);
        var b2 = ((y1 - y2) - b3 * (a * a - b * b)) / (a - b);
        var b1 = y1 - b2 * a - b3 * a * a;
        return b1 + b2 * feo + b3 * feo * feo;
    }
}

internal static class LegacyPeriodCalculator
{
    public static PeriodCalculationResult CalculateBase(PeriodData p, DiagnosticLimits limits, ReferenceTrace? trace = null)
    {
        var first = ChargeCalculator.CalculateSlagByBalance(p, 0, trace: trace);
        var ti = ChargeCalculator.TitaniumDistributionFromBase(p, first);
        var balance = ChargeCalculator.CalculateSlagByBalance(p, ti, trace: trace);
        var props = SlagCalculator.Calculate(p, p.Slag, trace: trace);
        var primary = PrimarySlagCalculator.Calculate(p, balance, props, limits.DustFeOPct, trace);
        return new PeriodCalculationResult(balance, CloneSlag(p.Slag), props, primary, Diagnose(props, limits));
    }

    public static PeriodCalculationResult CalculateProject(PeriodData b, PeriodData p, FactorCoefficients coeffs, DiagnosticLimits limits, PeriodCalculationResult baseResult, ReferenceTrace? trace = null)
    {
        // Нулевая возмущающая переменная: для совпадающих исходных данных
        // базовый и проектный варианты являются одним физическим режимом.
        // Этот граничный случай проверяется ДО эмпирических пофакторных
        // поправок и не наследует их возможные остаточные численные сдвиги.
        if (BaselineProject.HasNoInputChanges(b, p))
        {
            trace?.Add("REFERENCE_UNCHANGED_PROJECT", "Неизменённый проект: эталонная ветка возвращает результат базы.");
            p.Coke.RateKgPerTHm = b.Coke.RateKgPerTHm;
            p.ProductivityTDay = b.ProductivityTDay;
            p.SlagRateKgPerTHm = b.SlagRateKgPerTHm;
            p.Blast.FlowM3Min = b.Blast.FlowM3Min;
            p.TopGas = new TopGasComposition { CO = b.TopGas.CO, CO2 = b.TopGas.CO2, H2 = b.TopGas.H2 };
            p.HotMetal.S = b.HotMetal.S;
            p.HotMetal.Ti = b.HotMetal.Ti;
            p.Slag = CloneSlag(b.Slag);
            return baseResult;
        }

        var tech = TechEconomicCalculator.Calculate(b, p, coeffs);
        if (!double.IsFinite(tech.CokeRate) || tech.CokeRate <= 0 || !double.IsFinite(tech.Productivity) || tech.Productivity <= 0) trace?.Add("REFERENCE_TECH_PREDICTION_RETAINED", "Неположительный/нечисловой прогноз кокса или производительности: соответствующее начальное значение сохранено по эталону.");
        if (double.IsFinite(tech.CokeRate) && tech.CokeRate > 0) p.Coke.RateKgPerTHm = tech.CokeRate;
        if (double.IsFinite(tech.Productivity) && tech.Productivity > 0) p.ProductivityTDay = tech.Productivity;

        // В исходном Project/PrjRd расход дутья и состав колошникового газа проектного периода
        // не вводятся пользователем, а прогнозируются относительно базового периода.
        PredictProjectBlastAndTopGas(b, p, limits.DustFeOPct, trace);

        var balance = ChargeCalculator.CalculateSlagByBalance(p, baseResult.Balance.TitaniumDistributionToHotMetal, b.HotMetal.S, trace);
        var corr = CorrectProjectSlag(baseResult, balance, trace);
        var preliminary = SlagCalculator.Calculate(p, corr, trace: trace);

        // Натурно-модельная корректировка коэффициента распределения серы по исходному Delphi-коду.
        var baseProps = baseResult.FinalSlag;
        // В последнем члене исходный код использует выход шлака по балансу CaO:
        // Prj_U_CaO - base_U, где base_U рассчитан с фактическим CaO базового шлака.
        var baseCaOMass = baseResult.Balance.SlagMass * baseResult.Balance.Slag.CaO / 100.0;
        var projectCaOMass = balance.SlagMass * balance.Slag.CaO / 100.0;
        var baseUCaO = baseCaOMass / Math.Max(1e-12, b.Slag.CaO / 100.0);
        var projectUCaO = projectCaOMass / Math.Max(1e-12, corr.CaO / 100.0);

        var ratioLog = 7.324 * SafeLog10(preliminary.GeneralizedBasicity / baseProps.GeneralizedBasicity, trace)
                     + 0.0004194 * (preliminary.SlagTemperature - baseProps.SlagTemperature)
                     - 0.184 * SafeLog10(preliminary.EtaAtSlagTemperature / baseProps.EtaAtSlagTemperature, trace)
                     + 1.153 * SafeLog10((preliminary.SulfurActivityCoefficient / baseProps.SulfurActivityCoefficient) / Math.Max(1e-12, preliminary.Pco / baseProps.Pco), trace)
                     + 0.0002683 * (projectUCaO - baseUCaO);
        var ls = Math.Pow(10.0, ratioLog) * baseProps.SulfurDistributionCoefficient;

        if (baseResult.Balance.SulfurInputKgPerTHm > 1e-12 && b.HotMetal.S > 0)
        {
            var s = ((balance.SulfurInputKgPerTHm - baseResult.Balance.SulfurInputKgPerTHm) / baseResult.Balance.SulfurInputKgPerTHm
                    - (0.001 * ((ls - baseProps.SulfurDistributionCoefficient) * baseResult.Balance.SlagMass
                    + (balance.SlagMass - baseResult.Balance.SlagMass) * baseProps.SulfurDistributionCoefficient)
                    / (1.0 + 0.001 * baseProps.SulfurDistributionCoefficient * baseResult.Balance.SlagMass))) * b.HotMetal.S + b.HotMetal.S;
            if (s < 0.0001) trace?.Add("REFERENCE_HOT_METAL_S_FLOOR", "Применён эталонный нижний предел S чугуна 0.0001 %.");
            p.HotMetal.S = Math.Max(0.0001, s);
            corr.S = p.HotMetal.S * ls;
        }

        var props = SlagCalculator.Calculate(p, corr, ls, trace);
        var primary = PrimarySlagCalculator.Calculate(p, balance, props, limits.DustFeOPct, trace);
        return new PeriodCalculationResult(balance, corr, props, primary, Diagnose(props, limits));
    }

    static SlagComposition CorrectProjectSlag(PeriodCalculationResult b, MaterialBalanceResult p, ReferenceTrace? trace = null)
    {
        // Старая программа: project_correct = base_fact + project_calc - base_calc.
        if (b.EffectiveSlag.CaO + p.Slag.CaO - b.Balance.Slag.CaO < 0 || b.EffectiveSlag.SiO2 + p.Slag.SiO2 - b.Balance.Slag.SiO2 < 0 || b.EffectiveSlag.Al2O3 + p.Slag.Al2O3 - b.Balance.Slag.Al2O3 < 0 || b.EffectiveSlag.MgO + p.Slag.MgO - b.Balance.Slag.MgO < 0 || b.EffectiveSlag.TiO2 + p.Slag.TiO2 - b.Balance.Slag.TiO2 < 0) trace?.Add("REFERENCE_SLG_COMPOSITION_FLOOR", "Отрицательные скорректированные оксиды ограничены нулём по эталонному правилу.");
        return new SlagComposition
        {
            CaO = Math.Max(0, b.EffectiveSlag.CaO + p.Slag.CaO - b.Balance.Slag.CaO),
            SiO2 = Math.Max(0, b.EffectiveSlag.SiO2 + p.Slag.SiO2 - b.Balance.Slag.SiO2),
            Al2O3 = Math.Max(0, b.EffectiveSlag.Al2O3 + p.Slag.Al2O3 - b.Balance.Slag.Al2O3),
            MgO = Math.Max(0, b.EffectiveSlag.MgO + p.Slag.MgO - b.Balance.Slag.MgO),
            TiO2 = Math.Max(0, b.EffectiveSlag.TiO2 + p.Slag.TiO2 - b.Balance.Slag.TiO2),
            MnO = Math.Max(0, p.Slag.MnO), FeO = Math.Max(0, p.Slag.FeO), S = Math.Max(0, p.Slag.S)
        };
    }

    static void PredictProjectBlastAndTopGas(PeriodData b, PeriodData p, double dustFeOPct, ReferenceTrace? trace = null)
    {
        if (b.Blast.FlowM3Min <= 0 || b.ProductivityTDay <= 0 || p.ProductivityTDay <= 0 || b.TopGas.CO <= 0 || b.TopGas.CO2 <= 0)
        {
            trace?.Add("REFERENCE_GAS_PREDICTION_SKIPPED", "Недостаточно базового газа/дутья: эталон сохраняет исходные проектные газ и расход дутья.");
            return;
        }
        try
        {
            var bw = ChargeCalculator.WeightedComposition(b.IronOreMaterials);
            var pw = ChargeCalculator.WeightedComposition(p.IronOreMaterials);
            var baseActualOre = b.IronOreMaterials.Where(x => x.Amount > 0).Sum(x => x.Amount);
            var baseBal = 94.0 * 1000.0 / Math.Max(1e-12, bw.Fe);
            var projectBal = 94.0 * 1000.0 / Math.Max(1e-12, pw.Fe);
            var baseMod = baseBal / 0.99 + 2.0 * b.DustKgPerTHm;
            var projectMod = projectBal / 0.99 + 2.0 * p.DustKgPerTHm;
            var projectCalcOre = baseActualOre > 10.0 ? baseActualOre - (baseMod - projectMod) : projectMod;

            var baseSpecificBlast = b.Blast.FlowM3Min * 24.0 * 60.0 / b.ProductivityTDay;
            p.Blast.FlowM3Min = baseSpecificBlast * p.ProductivityTDay / (24.0 * 60.0);

            double Fe2O3(ChemicalComposition o) => 1.43 * (o.Fe - 0.78 * o.FeO);
            var baseMFe2O3 = Fe2O3(bw) * 0.01 * (baseActualOre > 10.0 ? baseActualOre : baseMod);
            var projectMFe2O3 = Fe2O3(pw) * 0.01 * projectCalcOre;
            var baseVCo2Fe2O3 = 1.4 * (0.1 * baseMFe2O3);
            var projectVCo2Fe2O3 = 1.4 * (0.1 * projectMFe2O3);

            var n2Den = 0.01 * (100.0 - b.TopGas.CO - b.TopGas.CO2 - b.TopGas.H2);
            if (n2Den <= 1e-12) { trace?.Add("REFERENCE_GAS_PREDICTION_SKIPPED", "Неположительный баланс азота: исходный газ сохранён по эталону."); return; }
            var topGasPerMinute = p.Blast.FlowM3Min * (1.0 - 0.01 * p.Blast.OxygenPct) / n2Den;
            var topGasPerT = topGasPerMinute * 24.0 * 60.0 / p.ProductivityTDay;
            if (topGasPerT <= 1e-12) { trace?.Add("REFERENCE_GAS_PREDICTION_SKIPPED", "Неположительный удельный газ: исходный состав сохранён по эталону."); return; }

            var limestone = p.Fluxes.FirstOrDefault(x => x.Name.Contains("извест", StringComparison.OrdinalIgnoreCase));
            var limestoneCo2Term = limestone == null ? 0.0 : 0.51 * limestone.Amount * limestone.Composition.LossOnIgnition;
            var projectCo2Volume = 0.01 * (topGasPerT * b.TopGas.CO2 - limestoneCo2Term) + projectVCo2Fe2O3 - baseVCo2Fe2O3;
            var projectCoVolume = topGasPerT * b.TopGas.CO / 100.0 + baseVCo2Fe2O3 - projectVCo2Fe2O3;

            if (projectCoVolume < 0 || projectCo2Volume < 0) trace?.Add("REFERENCE_GAS_ZERO_FLOOR", "Отрицательные CO/CO2 ограничены нулём по эталону.");
            p.TopGas.CO = Math.Max(0.0, projectCoVolume / topGasPerT * 100.0);
            p.TopGas.CO2 = Math.Max(0.0, projectCo2Volume / topGasPerT * 100.0);
            p.TopGas.H2 = b.TopGas.H2;
        }
        catch
        {
            trace?.Add("REFERENCE_GAS_PREDICTION_FALLBACK", "Прогноз газа не выполнен; сохранён эталонный резервный путь rd/эмпирической оценки.");
            // При неполных исходных данных сохраняется резервный путь PrjRd/эмпирическая оценка.
        }
    }

    static double SafeLog10(double x, ReferenceTrace? trace = null)
    {
        if (x < 1e-12) trace?.Add("REFERENCE_LOG_ARGUMENT_FLOOR", "Аргумент логарифма ограничен 1e-12 по эталону.");
        return Math.Log10(Math.Max(1e-12, x));
    }
    static SlagComposition CloneSlag(SlagComposition s) => new() { CaO = s.CaO, SiO2 = s.SiO2, Al2O3 = s.Al2O3, MgO = s.MgO, S = s.S, TiO2 = s.TiO2, MnO = s.MnO, FeO = s.FeO };

    static string Diagnose(SlagProperties s, DiagnosticLimits l)
    {
        var messages = new List<string>();
        if (s.Eta1450 > l.MaxViscosity1450) messages.Add($"Вязкость шлака при 1450 °C превышает {l.MaxViscosity1450:0.##} пуаз. Возможны затруднения выпуска и загромождение горна.");
        else if (s.Eta1450 < l.MinViscosity1450) messages.Add($"Вязкость шлака при 1450 °C ниже {l.MinViscosity1450:0.##} пуаз. Возможна повышенная агрессивность шлака к футеровке.");
        else if (s.Eta1450 > l.NormalViscosity1450) messages.Add("Вязкость шлака повышена, но находится в допустимом диапазоне.");
        if (Math.Abs(s.ViscosityGradient) > l.MaxGradient7To25) messages.Add("Повышен градиент вязкости в диапазоне 25–7 пуаз: шлак имеет выраженный короткий характер.");
        if (Math.Abs(s.Gradient1400To1500) > l.MaxGradient1400To1500) messages.Add("Повышено изменение вязкости между 1400 и 1500 °C.");
        return messages.Count == 0 ? "Параметры шлакового режима находятся в заданных диагностических пределах." : string.Join(Environment.NewLine, messages);
    }
}
