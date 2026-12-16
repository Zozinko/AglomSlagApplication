import defaultCalculation from '../../../requests/examples/CalculateAglom.variables.json';

type NumericField<Key extends string = string> = {
  key: Key;
  label: string;
  max?: number;
};

function percentage<Key extends string>(key: Key, name: string): NumericField<Key> & { name: string } {
  return { key, name, label: `${name}, %`, max: 100 };
}

export const fluxFields = [
  percentage('caO', 'CaO'), percentage('siO2', 'SiO₂'),
  percentage('al2O3', 'Al₂O₃'), percentage('mgO', 'MgO')
];

export const cokeAshFields = [percentage('fe', 'Fe'), ...fluxFields, percentage('p', 'P')];

export const cokeFields = [
  { key: 'consumption', label: 'Расход коксика' },
  percentage('percentAsh', 'Зольность'), percentage('percentSulfur', 'Сера'),
  percentage('percentVolatiles', 'Летучие вещества')
] as const;

export const parameterFields = [
  { key: 'basicity', label: 'Основность CaO/SiO₂' }, percentage('feOinAgl', 'FeO в агломерате')
] as const;

export const chargeCompositionFields = [
  percentage('wet', 'Влажность'), percentage('pmpp', 'ПМПП'),
  percentage('fe', 'Fe'), percentage('feO', 'FeO'), ...fluxFields,
  percentage('tiO2', 'TiO₂'), percentage('s', 'S'), percentage('p', 'P'),
  percentage('cr', 'Cr'), percentage('zn', 'Zn'), percentage('mnO', 'MnO')
] as const;

export const chargeFields = [{ key: 'weight', label: 'Масса' }, ...chargeCompositionFields] as const;

export const fluxTypes = { LIMESTONE: 'Известняк', DOLOMITE: 'Доломит' } as const;

type FluxType = keyof typeof fluxTypes;
type Fields<Definitions extends readonly NumericField[], Value> = Record<Definitions[number]['key'], Value>;
export type ChargeComposition = Fields<typeof chargeCompositionFields, number>;
type AgloFields<Value> = {
  compositionOfCokeAsh: Fields<typeof cokeAshFields, Value>;
  compositionOfCoke: Fields<typeof cokeFields, Value>;
  fluxAdditions: Record<'limestone' | 'dolomite', Fields<typeof fluxFields, Value>>;
  aglomParameters: Fields<typeof parameterFields, Value> & { fluxType: FluxType };
};

export type AgloInput = AgloFields<number> & {
  chargeComponents: (Fields<typeof chargeFields, number> & { name: string })[];
};

export type AgloDraft = AgloFields<string> & {
  chargeComponents: (Fields<typeof chargeFields, string> & { name: string; rowId: number })[];
};

export type AgloInputErrors = Record<string, string>;

function draftFields<Key extends string>(
  fields: readonly NumericField<Key>[], values?: Record<Key, number>
): Record<Key, string> {
  return Object.fromEntries(fields.map(({ key }) => [key, values ? String(values[key]) : ''])) as Record<Key, string>;
}

export function chargeDraft(rowId: number, component?: AgloInput['chargeComponents'][number]): AgloDraft['chargeComponents'][number] {
  return { ...draftFields(chargeFields, component), name: component?.name ?? '', rowId };
}

export function applyChargeComponent(row: AgloDraft['chargeComponents'][number],
  component: Partial<Fields<typeof chargeCompositionFields, number | null>> & { name: string }) {
  const composition = Object.fromEntries(chargeCompositionFields.map(({ key }) => {
    const value = component[key] ?? 0;
    return [key, typeof value === 'number' ? (Object.is(value, -0) ? '-0' : String(value)) : 'Некорректное значение'];
  })) as Fields<typeof chargeCompositionFields, string>;
  return { ...row, ...composition, name: component.name };
}

// Use the published standard input without depending on a visible database record.
export function agloDraft(input: AgloInput = defaultCalculation.input as AgloInput): AgloDraft {
  return {
    compositionOfCokeAsh: draftFields(cokeAshFields, input.compositionOfCokeAsh),
    compositionOfCoke: draftFields(cokeFields, input.compositionOfCoke),
    fluxAdditions: {
      limestone: draftFields(fluxFields, input.fluxAdditions.limestone),
      dolomite: draftFields(fluxFields, input.fluxAdditions.dolomite)
    },
    aglomParameters: { ...draftFields(parameterFields, input.aglomParameters), fluxType: input.aglomParameters.fluxType },
    chargeComponents: input.chargeComponents.map((component, index) => chargeDraft(index, component))
  };
}

export function parseAgloDraft(draft: AgloDraft): { input: AgloInput; errors?: never } | { input?: never; errors: AgloInputErrors } {
  const errors: AgloInputErrors = {};

  function parseFields<Key extends string>(prefix: string, fields: readonly NumericField<Key>[], values: Record<Key, string>) {
    return Object.fromEntries(fields.map(({ key, max }) => {
      const value = values[key].trim().replace(',', '.');
      const number = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) ? Number(value) : NaN;
      const path = `${prefix}-${key}`;
      if (!Number.isFinite(number)) errors[path] = 'Введите число.';
      else if (max !== undefined && (number < 0 || number > max)) errors[path] = `Введите значение от 0 до ${max}.`;
      else if (number < 0) errors[path] = 'Введите неотрицательное число.';
      return [key, number];
    })) as Record<Key, number>;
  }

  const input: AgloInput = {
    compositionOfCokeAsh: parseFields('ash', cokeAshFields, draft.compositionOfCokeAsh),
    compositionOfCoke: parseFields('coke', cokeFields, draft.compositionOfCoke),
    fluxAdditions: {
      limestone: parseFields('limestone', fluxFields, draft.fluxAdditions.limestone),
      dolomite: parseFields('dolomite', fluxFields, draft.fluxAdditions.dolomite)
    },
    aglomParameters: { ...parseFields('parameters', parameterFields, draft.aglomParameters), fluxType: draft.aglomParameters.fluxType },
    chargeComponents: draft.chargeComponents.map(({ rowId, name, ...values }) => {
      if (!name.trim()) errors[`charge-${rowId}-name`] = 'Укажите название компонента.';
      return { ...parseFields(`charge-${rowId}`, chargeFields, values), name };
    })
  };
  const totalWeight = input.chargeComponents.reduce((sum, component) => sum + component.weight, 0);
  if (draft.chargeComponents.length === 0) errors.charge = 'Добавьте хотя бы один компонент шихты.';
  else if (draft.chargeComponents.every(({ rowId }) => !errors[`charge-${rowId}-weight`]) &&
      (!Number.isFinite(totalWeight) || totalWeight <= 0)) {
    errors.charge = 'Суммарная масса шихты должна быть конечной и положительной.';
  }
  return Object.keys(errors).length ? { errors } : { input };
}
