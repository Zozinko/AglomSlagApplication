import type { Furnace, Variant } from './workspace-api';

export type CalculationSnapshot = { modelVersion: string; inputHash: string; resultJson: string };
export type LegacyColumns = Partial<Record<
  'cokeConsumption' | 'cokeSContent' | 'cokeAshAmount' | 'cokeAshCaOContent' | 'cokeAshSiO2Content' |
  'cokeAshAl2O3Content' | 'cokeAshMgOContent' | 'slagSContent' | 'slagCaOContent' | 'slagSiO2Content' |
  'slagTiO2Content' | 'slagAl2O3Content' | 'slagMgOContent' | 'ciTemperature' | 'ciSiContent' |
  'ciSContent' | 'ciMnContent' | 'ciCContent' | 'ciTiContent' | 'ciCrContent', number | null
>>;

type LegacyMaterial = { componentId: number; componentName: string; consumption: number } &
  Record<'feContent' | 'siO2Content' | 'al2O3Content' | 'caOContent' | 'mgOContent' | 'sContent' | 'mnOContent' | 'tiO2Content', number>;

export type SlagVariant = Variant & LegacyColumns & {
  snapshotJson: string | null;
  calculation: CalculationSnapshot | null;
  blastFurnace: Furnace | null;
  parent: Variant | null;
  children: Variant[];
  componentVariants: LegacyMaterial[];
};

export const chemistry = ['fe', 'feO', 'fe2O3', 'siO2', 'al2O3', 'caO', 'mgO', 'mnO', 'tiO2', 'p', 's', 'zn', 'lossOnIgnition', 'h2O', 'cr'] as const;
export const oreChemistry = ['fe', 'feO', 'siO2', 'al2O3', 'caO', 'mgO', 's', 'mnO', 'tiO2'] as const;
export const slagOxides = ['caO', 'siO2', 'al2O3', 'mgO', 's', 'tiO2', 'mnO', 'feO'] as const;

type Numbers<K extends string> = Partial<Record<K, number | null>>;
type Chemistry = Numbers<typeof chemistry[number]>;
type HotMetal = Numbers<'si' | 's' | 'mn' | 'c' | 'p' | 'ti' | 'cr'>;
type Blast = Numbers<'flowM3Min' | 'pressureAti' | 'temperatureC' | 'humidityGm3' | 'oxygenPct' | 'naturalGasM3PerTHm'>;
type Coke = Numbers<'rateKgPerTHm' | 'ashPct' | 'sulfurPct' | 'volatilesPct' | 'durabilityM25' | 'abrasionM10' | 'hotStrength' | 'reactivity' | 'fractionOver80'> &
  { ashComposition: Chemistry };
type SlagComposition = Numbers<typeof slagOxides[number]>;
export type Material = Numbers<'amount' | 'moisturePct' | 'reducibility'> & {
  rowId: string; componentGuideId?: number | null; name: string; composition: Chemistry;
};
type MaterialGroups = { ironOreMaterials: Material[]; fluxes: Material[] };
export type Baseline = Numbers<'productivityTDay' | 'slagRateKgPerTHm' | 'dustKgPerTHm' | 'hotMetalTemperatureC'> & MaterialGroups & {
  name: string; blast: Blast; topGas: Numbers<'co' | 'co2' | 'h2'>; hotMetal: HotMetal; slag: SlagComposition; coke: Coke;
};
type ProjectInputs = Numbers<'dustKgPerTHm' | 'hotMetalTemperatureC'> & MaterialGroups & {
  blast: Omit<Blast, 'flowM3Min'>;
  hotMetal: Omit<HotMetal, 's'>;
  coke: Omit<Coke, 'rateKgPerTHm'>;
};

export type Coefficient = { key: string; value?: number | null };
export type Coefficients = { version?: string | null; coke: Coefficient[]; productivity: Coefficient[] };
export type Limits = Numbers<'minViscosity1450' | 'normalViscosity1450' | 'maxViscosity1450' | 'maxGradient7To25' | 'maxGradient1400To1500' | 'dustFeOPct'>;
export type Preset = {
  id: string; description: string; modelVersion: string; coefficients: Coefficients; limits: Limits;
  coefficientCatalog: { group: string; key: string; label: string; unit: string; description: string }[];
};

export type Source = {
  kind: string; sourceId?: string | null; batchId?: string | null; period?: string | null;
  datePrecision?: string | null; templateVersion?: string | null; fileName?: string | null; fileSha256?: string | null;
  description?: string | null; sourceVariantId?: number | null; sourceRevision?: number | null;
  comparisonBaseVariantId?: number | null; comparisonBaseRevision?: number | null;
};
export type Provenance = { path: string; origin: string | number; value?: number | null; reason?: string | null };
export type SlagSnapshot = {
  schemaVersion: number;
  periodKind: 'base' | 'project' | 'BASE' | 'PROJECT' | 0 | 1;
  oreAmountMode: 'kgPerTHm' | 'fraction' | 'KG_PER_T_HM' | 'FRACTION' | 0 | 1;
  baseline: Baseline;
  projectInputs?: ProjectInputs | null;
  coefficients: Coefficients;
  limits: Limits;
  source: Source;
  values: Provenance[];
  userComment?: string | null;
};

export type SlagSaveInput = {
  bfId: number; calcDate: string; variantName: string; snapshot: SlagSnapshot; calculation?: CalculationSnapshot;
};

export type PolythermPoint = { temperatureC: number; viscosityPoise: number };
type SlagProperties = Numbers<
  'basicity' | 'generalizedBasicity' | 'basicityCaOMgOToSiO2' | 'basicityCaOMgOToSiO2Al2O3' |
  'eta1400' | 'eta1450' | 'eta1500' | 'tempAt7Poise' | 'tempAt25Poise' | 'slagTemperature' |
  'etaAtSlagTemperature' | 'viscosityGradient' | 'gradient1400To1500' | 'sulfurActivityCoefficient' | 'sulfurDistributionCoefficient'
> & { polytherm?: PolythermPoint[] };
type PrimarySlag = Numbers<'startMeltingTemperature' | 'meltingTemperature' | 'lowerCohesiveZoneTemperature' |
  'meanProductsTemperature' | 'cohesiveZoneHeight' | 'directReductionDegree' | 'viscosityAtStart' |
  'viscosityAtLowerBoundary' | 'crystallizationTemperature'> & {
    startComposition?: SlagComposition; lowerComposition?: SlagComposition; polytherm?: PolythermPoint[];
  };
export type PeriodResult = {
  balance?: Numbers<'oreRate' | 'slagMass' | 'sulfurInputKgPerTHm'>;
  effectiveSlag?: SlagComposition;
  finalSlag?: SlagProperties;
  primarySlag?: PrimarySlag;
};
export type SlagCalculation = CalculationSnapshot & {
  inputSnapshot?: SlagSnapshot;
  base: PeriodResult;
  project?: PeriodResult | null;
  diagnostics?: { severity: string; code: string; path: string; message: string }[];
};

export type ComponentGuide = {
  componentId: number; componentName: string; userId: number; feOContent: number | null;
} & Record<`${Exclude<typeof oreChemistry[number], 'feO'>}Content`, number>;

export type ComponentGuideInput = Omit<ComponentGuide, 'componentId' | 'feOContent'> & { feOContent?: number | null };
