import { draftCalcDate, fieldValue, operationError, type FieldIssue, type SlagTab } from './slag-draft';
import { chemistry, oreChemistry, slagOxides, type Preset, type SlagSnapshot } from './slag-types';
import { requestErrorCode } from './request-error';

type Field = { label: string; unit?: string; description?: string; min?: number; max?: number };

const percent = (label: string, unit = 'мас. %'): Field => ({ label, unit, min: 0, max: 100 });

const fields: Record<string, Field> = {
  variantName: { label: 'Название записи' },
  bfId: { label: 'Доменная печь' },
  calcDate: { label: 'Дата расчёта, UTC' },
  name: { label: 'Название периода' },
  userComment: { label: 'Комментарий' },
  productivityTDay: { label: 'Производительность', unit: 'т/сут', min: 0 },
  slagRateKgPerTHm: { label: 'Выход шлака', unit: 'кг/т чугуна', min: 0 },
  dustKgPerTHm: { label: 'Вынос пыли', unit: 'кг/т чугуна', min: 0 },
  hotMetalTemperatureC: { label: 'Температура чугуна', unit: '°C', min: 0 },
  flowM3Min: { label: 'Расход дутья', unit: 'м³/мин', min: 0 },
  pressureAti: { label: 'Давление дутья', unit: 'ати', min: 0, description: 'Основа единицы требует проверки.' },
  temperatureC: { label: 'Температура дутья', unit: '°C', min: 0 },
  humidityGm3: { label: 'Влажность дутья', unit: 'г/м³', min: 0 },
  oxygenPct: percent('Кислород дутья', 'об. %'),
  naturalGasM3PerTHm: { label: 'Природный газ', unit: 'м³/т чугуна', min: 0 },
  co: percent('CO', 'об. %'), co2: percent('CO₂', 'об. %'), h2: percent('H₂', 'об. %'),
  rateKgPerTHm: { label: 'Расход кокса', unit: 'кг/т чугуна', min: 0 },
  ashPct: percent('Зольность'), sulfurPct: percent('Сера кокса'), volatilesPct: percent('Летучие'),
  durabilityM25: percent('Прочность M25', '%'), abrasionM10: percent('Истираемость M10', '%'),
  hotStrength: percent('Горячая прочность CSR', '%'), reactivity: percent('Реакционная способность CRI', '%'),
  fractionOver80: percent('Фракция >80 мм', '%'),
  fe: percent('Fe'), feO: percent('FeO'), fe2O3: percent('Fe₂O₃'), siO2: percent('SiO₂'),
  al2O3: percent('Al₂O₃'), caO: percent('CaO'), mgO: percent('MgO'), mnO: percent('MnO'),
  tiO2: percent('TiO₂'), p: percent('P'), s: percent('S'), zn: percent('Zn'), znO: percent('ZnO'),
  lossOnIgnition: percent('Потери при прокаливании'), h2O: percent('H₂O'), cr: percent('Cr'),
  si: percent('Si'), mn: percent('Mn'), c: percent('C'), ti: percent('Ti'),
  amount: { label: 'Расход', unit: 'кг/т чугуна', min: 0 },
  moisturePct: percent('Влажность'), reducibility: percent('Восстановимость', '%'),
  minViscosity1450: { label: 'Минимальная вязкость при 1450 °C', unit: 'пуаз', min: 0 },
  normalViscosity1450: { label: 'Нормальная вязкость при 1450 °C', unit: 'пуаз', min: 0 },
  maxViscosity1450: { label: 'Максимальная вязкость при 1450 °C', unit: 'пуаз', min: 0 },
  maxGradient7To25: { label: 'Максимальный градиент 7–25 пуаз', unit: 'пуаз/°C', min: 0 },
  maxGradient1400To1500: { label: 'Максимальная разность вязкостей 1400–1500 °C', unit: 'пуаз', min: 0 },
  dustFeOPct: percent('FeO пыли')
};

const knownKeys = new Map(Object.keys(fields).map(key => [key.toLowerCase(), key]));
export const limitKeys = ['minViscosity1450', 'normalViscosity1450', 'maxViscosity1450', 'maxGradient7To25', 'maxGradient1400To1500', 'dustFeOPct'] as const;

export function hasStoredReferenceSettings(snapshot: SlagSnapshot) {
  // The v1 schema requires two groups of 14 coefficients. The calculator
  // checks their exact keys, so the browser needs no second key catalog.
  return [snapshot.coefficients.coke, snapshot.coefficients.productivity].every(group =>
    group.length === 14 && new Set(group.map(row => row.key.trim().toLowerCase())).size === group.length
    && group.every(row => row.key.trim() && Number.isFinite(row.value)))
    && limitKeys.every(key => Number.isFinite(fieldValue(snapshot, `limits.${key}`)));
}
export const materialGroups = { ironOreMaterials: 'Железорудные материалы', fluxes: 'Флюсы' };
export const baselineGroups = {
  baseline: ['productivityTDay', 'slagRateKgPerTHm', 'dustKgPerTHm', 'hotMetalTemperatureC'],
  'baseline.blast': ['flowM3Min', 'pressureAti', 'temperatureC', 'humidityGm3', 'oxygenPct', 'naturalGasM3PerTHm'],
  'baseline.topGas': ['co', 'co2', 'h2'],
  'baseline.hotMetal': ['si', 's', 'mn', 'c', 'p', 'ti', 'cr'],
  'baseline.slag': slagOxides,
  'baseline.coke': ['rateKgPerTHm', 'ashPct', 'sulfurPct', 'volatilesPct', 'durabilityM25', 'abrasionM10', 'hotStrength', 'reactivity', 'fractionOver80'],
  'baseline.coke.ashComposition': chemistry
};
const requiredBase = [
  'productivityTDay', 'dustKgPerTHm', 'hotMetalTemperatureC', 'blast.pressureAti', 'blast.humidityGm3',
  'blast.oxygenPct', 'blast.naturalGasM3PerTHm', 'hotMetal.si', 'hotMetal.s', 'hotMetal.mn', 'hotMetal.c',
  'hotMetal.p', 'hotMetal.ti', 'slag.caO', 'slag.siO2', 'slag.al2O3', 'slag.mgO', 'slag.s', 'slag.tiO2',
  'coke.rateKgPerTHm', 'coke.ashPct', 'coke.sulfurPct', 'coke.volatilesPct'
];
const fluxChemistry = ['caO', 'siO2', 'al2O3', 'mgO', 'mnO', 'tiO2', 's'] as const;
const positive = ['baseline.productivityTDay', 'baseline.hotMetalTemperatureC', 'baseline.coke.rateKgPerTHm'];

export function materialChemistry(group: keyof typeof materialGroups, name: string) {
  if (group === 'ironOreMaterials') return oreChemistry;
  return name.toLowerCase().includes('извест') ? [...fluxChemistry, 'lossOnIgnition'] as const : fluxChemistry;
}

export function fieldDefinition(path: string, snapshot?: SlagSnapshot, preset?: Preset): Field | undefined {
  if (path.endsWith('.name') && /\.(ironOreMaterials|fluxes)\./.test(path)) return { label: 'Название материала' };
  const coefficient = path.match(/^coefficients\.(coke|productivity)\.(\d+)\.value$/);
  if (coefficient) {
    const [, group, index] = coefficient;
    const key = fieldValue(snapshot, `coefficients.${group}.${index}.key`);
    const item = preset?.coefficientCatalog.find(entry => entry.group.toLowerCase() === group
      && entry.key.toLowerCase() === String(key).toLowerCase());
    return item ?? { label: String(key), unit: 'коэффициент эталона' };
  }
  const field = path.split('.').at(-1)?.toLowerCase() ?? '';
  return fields[knownKeys.get(field) ?? ''];
}

export function displayField(path: string, snapshot: SlagSnapshot, preset?: Preset) {
  const label = fieldDefinition(path, snapshot, preset)?.label;
  const row = path.match(/(?:ironOreMaterials|fluxes)(?:\.(\d+)|\[([^\]]+)\])/i);
  if (!row) {
    if (path.toLowerCase() === 'baseline') return 'Базовый период';
    if (path === 'baseline.ironOreMaterials') return materialGroups.ironOreMaterials;
    if (path.toLowerCase().includes('.ashcomposition.') && label) return `${label} в золе кокса`;
    if (path.toLowerCase().includes('.hotmetal.') && label) return `${label} в чугуне`;
    if (path.toLowerCase().includes('.slag.') && label) return `${label} в шлаке`;
    return label ?? path;
  }
  const materials = /fluxes/i.test(row[0]) ? snapshot.baseline.fluxes : snapshot.baseline.ironOreMaterials;
  const name = row[1] === undefined ? materials.find(material => material.rowId === row[2])?.name : materials[Number(row[1])]?.name;
  return `${name?.trim() || (row[1] === undefined ? row[2] : `Строка ${Number(row[1]) + 1}`)}${label ? ` — ${label}` : ''}`;
}

function invalidNumber(field: Field, value: number) {
  if (field.max !== undefined && (value < 0 || value > field.max)) return `Укажите число от 0 до ${field.max}.`;
  if (field.min !== undefined && value < field.min) return 'Укажите неотрицательное число.';
  return undefined;
}

export function validateSlag(tab: SlagTab, snapshot: SlagSnapshot, action: 'calculate' | 'save'): FieldIssue[] {
  const issues = new Map(Object.entries(tab.invalidFields));
  const requireNumber = (path: string, required: boolean) => {
    if (issues.has(path)) return;
    const value: unknown = fieldValue(snapshot, path);
    const field = fieldDefinition(path);
    if (value == null) {
      if (required) issues.set(path, 'Заполните поле.');
    } else if (typeof value !== 'number' || !Number.isFinite(value)) {
      issues.set(path, 'Введите конечное число.');
    } else if (field) {
      const message = invalidNumber(field, value);
      if (message) issues.set(path, message);
    }
  };
  for (const [prefix, keys] of Object.entries(baselineGroups)) {
    for (const key of keys) requireNumber(`${prefix}.${key}`, false);
  }
  for (const key of limitKeys) requireNumber(`limits.${key}`, false);

  if (action === 'save') {
    if (!tab.title.trim()) issues.set('variantName', 'Введите название записи.');
    if (tab.draft?.kind === 'new') {
      if (!Number.isInteger(tab.draft.bfId)) issues.set('bfId', 'Выберите доменную печь.');
      if (!draftCalcDate(tab.draft.date)) issues.set('calcDate', 'Введите дату расчёта.');
    }
  }

  const calculation = action === 'calculate';
  if (calculation) {
    for (const path of requiredBase) requireNumber(`baseline.${path}`, true);
    for (const path of positive) {
      if (!issues.has(path) && fieldValue(snapshot, path) === 0) issues.set(path, 'Укажите число больше нуля.');
    }
    if ((snapshot.baseline.coke.ashPct ?? 0) > 0) {
      for (const oxide of ['fe', 'caO', 'siO2', 'al2O3', 'mgO']) requireNumber(`baseline.coke.ashComposition.${oxide}`, true);
    }
    for (const key of limitKeys) requireNumber(`limits.${key}`, true);
  }

  for (const group of ['ironOreMaterials', 'fluxes'] as const) {
    snapshot.baseline[group].forEach((row, index) => {
      const prefix = `baseline.${group}.${index}`;
      for (const key of ['amount', 'moisturePct', 'reducibility']) requireNumber(`${prefix}.${key}`, false);
      for (const key of chemistry) requireNumber(`${prefix}.composition.${key}`, false);
      if (!row.name.trim()) issues.set(`${prefix}.name`, 'Введите название материала.');
      if (!calculation) return;
      requireNumber(`${prefix}.amount`, true);
      if ((row.amount ?? 0) <= 0) return;

      for (const oxide of materialChemistry(group, row.name)) requireNumber(`${prefix}.composition.${oxide}`, true);
    });
  }
  if (calculation && snapshot.baseline.ironOreMaterials.every(row => row.amount != null)
    && snapshot.baseline.ironOreMaterials.reduce((total, row) => total + (row.amount ?? 0), 0) === 0) {
    issues.set('baseline.ironOreMaterials', 'Суммарный расход должен быть положительным.');
  }

  return Array.from(issues, ([path, message]) => ({ path, message }));
}

export function slagOperationIssues(error: unknown, snapshot: SlagSnapshot): FieldIssue[] {
  const message = operationError(error);
  if (requestErrorCode(error) !== 'VALIDATION_FAILED') return [{ message }];

  const match = message.match(/^([A-Za-z0-9_.\[\]]+):\s+([\s\S]+)$/);
  if (!match) return [{ message }];
  const rawPath = match[1].replace(/^snapshot\./i, '').replace(/\[(\d+)\]/g, '.$1');
  const coefficient = rawPath.match(/^coefficients\.(coke|productivity)\.(.+)$/i);
  if (coefficient) {
    const group = coefficient[1].toLowerCase() as 'coke' | 'productivity';
    const index = snapshot.coefficients[group].findIndex(row => row.key.toLowerCase() === coefficient[2].toLowerCase());
    if (index !== -1) return [{ path: `coefficients.${group}.${index}.value`, message: match[2] }];
  }
  const path = rawPath.split('.').reduce((prefix, segment) => {
    const parent = prefix ? fieldValue(snapshot, prefix) : snapshot;
    const key = parent && typeof parent === 'object'
      ? Object.keys(parent).find(item => item.toLowerCase() === segment.toLowerCase()) : undefined;
    const actual = key ?? knownKeys.get(segment.toLowerCase()) ?? segment;
    return prefix ? `${prefix}.${actual}` : actual;
  }, '');
  if (fieldDefinition(path, snapshot)) return [{ path, message: match[2] }];
  if (path.startsWith('coefficients')) return [{ message: 'Сервер отклонил коэффициенты расчёта. ' + match[2] }];
  if (path === 'limits') return [{ message: 'Для расчёта нужна последовательность границ вязкости: минимальная, нормальная, максимальная.' }];
  if (path === 'baseline.ironOreMaterials') return [{ message: 'Суммарный расход железорудных материалов должен быть положительным.' }];
  return [{ message: match[2] }];
}
