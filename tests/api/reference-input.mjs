import { readFileSync } from 'node:fs';

// Inputs/settings originate in the independent original-Core golden fixture.
const golden = JSON.parse(readFileSync(new URL('../fixtures/ref05/reference-golden.json', import.meta.url), 'utf8'));
const camel = name => ({ CO: 'co', CO2: 'co2' })[name] ?? name[0].toLowerCase() + name.slice(1);
const convert = value => Array.isArray(value) ? value.map(convert)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [camel(k), convert(v)]))
  : value;
export function referenceInput(caseId = 'historical-json/gas-plus-10') {
  const source = golden.cases.find(item => item.caseId === caseId);
  if (!source) throw new Error(`Unknown reference case ${caseId}`);
  const baseline = convert(source.inputBase);
  const project = convert(source.inputProject);
  delete baseline.hotMetal.fe;
  delete project.hotMetal.fe;
  delete baseline.slag.basicity;
  for (const [kind, rows] of [['ore', baseline.ironOreMaterials], ['flux', baseline.fluxes], ['ore', project.ironOreMaterials], ['flux', project.fluxes]]) {
    rows.forEach((row, index) => { row.rowId = `${kind}:${index}`; row.componentGuideId = null; });
  }
  const { s: predictedS, ...hotMetal } = project.hotMetal;
  const { rateKgPerTHm: predictedCoke, ...coke } = project.coke;
  const { flowM3Min: predictedBlast, ...blast } = project.blast;
  return {
    schemaVersion: 1, periodKind: 'PROJECT', oreAmountMode: 'FRACTION', baseline,
    projectInputs: { dustKgPerTHm: project.dustKgPerTHm, hotMetalTemperatureC: project.hotMetalTemperatureC,
      blast, hotMetal, coke, ironOreMaterials: project.ironOreMaterials, fluxes: project.fluxes },
    coefficients: { version: 'historical-control',
      coke: Object.entries(source.coefficients.Coke).map(([key, value]) => ({ key, value })),
      productivity: Object.entries(source.coefficients.Productivity).map(([key, value]) => ({ key, value })) },
    limits: convert(source.limits), source: { kind: 'manual', description: 'Independent original-Core control input' }, values: [], userComment: null,
  };
}
export const referenceCalculation = `mutation($input:ScenarioSnapshotV1Input!){calculatePeriodPair(input:$input){
  modelVersion inputHash resultJson calculatedProjectHotMetalFe
  inputSnapshot { periodKind oreAmountMode baseline { name topGas { co co2 h2 } } }
  base { balance { oreRate slagMass } finalSlag { eta1450 polytherm { temperatureC viscosityPoise } }
    primarySlag { startMeltingTemperature meltingTemperature lowerCohesiveZoneTemperature cohesiveZoneHeight directReductionDegree polytherm { temperatureC viscosityPoise } } }
  project { balance { oreRate slagMass } finalSlag { eta1450 tempAt7Poise tempAt25Poise polytherm { temperatureC viscosityPoise } }
    primarySlag { startMeltingTemperature meltingTemperature lowerCohesiveZoneTemperature cohesiveZoneHeight directReductionDegree polytherm { temperatureC viscosityPoise } } }
  calculatedProject { coke { rateKgPerTHm } productivityTDay hotMetal { s ti cr } blast { flowM3Min } topGas { co co2 h2 }
    ironOreMaterials { rowId componentGuideId } }
  deltas { path unit baseValue projectValue delta } diagnostics { severity code path message }
}}`;
