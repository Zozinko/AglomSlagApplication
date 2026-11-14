import { useId, useState, type ReactNode } from 'react';
import { bounds, fmt } from '../../AglomSlagServer/wwwroot/state.js';
import { calculationIsCurrent, fieldValue, type SlagTab } from '../lib/slag-draft';
import { fieldDefinition } from '../lib/slag-fields';
import { slagOxides, type Limits, type PolythermPoint } from '../lib/slag-types';

const resultFields = [
  ['balance.oreRate', 'Расход ЖРМ', 'кг/т чугуна'],
  ['balance.slagMass', 'Выход шлака по балансу', 'кг/т чугуна'],
  ['balance.sulfurInputKgPerTHm', 'Приход серы', 'кг/т чугуна'],
  ['finalSlag.basicity', 'Основность CaO/SiO₂', ''],
  ['finalSlag.generalizedBasicity', 'Обобщённая основность', ''],
  ['finalSlag.basicityCaOMgOToSiO2', '(CaO+MgO)/SiO₂', ''],
  ['finalSlag.basicityCaOMgOToSiO2Al2O3', '(CaO+MgO)/(SiO₂+Al₂O₃)', ''],
  ['finalSlag.eta1400', 'Вязкость при 1400 °C', 'пуаз'],
  ['finalSlag.eta1450', 'Вязкость при 1450 °C', 'пуаз'],
  ['finalSlag.eta1500', 'Вязкость при 1500 °C', 'пуаз'],
  ['finalSlag.tempAt7Poise', 'Температура при 7 пуаз', '°C'],
  ['finalSlag.tempAt25Poise', 'Температура при 25 пуаз', '°C'],
  ['finalSlag.slagTemperature', 'Рабочая температура шлака', '°C'],
  ['finalSlag.etaAtSlagTemperature', 'Вязкость в рабочей точке', 'пуаз'],
  ['finalSlag.viscosityGradient', 'Градиент вязкости 7–25', 'пуаз/°C'],
  ['finalSlag.gradient1400To1500', 'Разность вязкостей η(1400 °C) − η(1500 °C)', 'пуаз'],
  ['finalSlag.sulfurActivityCoefficient', 'Активность серы', ''],
  ['finalSlag.sulfurDistributionCoefficient', 'Распределение серы', ''],
  ['primarySlag.startMeltingTemperature', 'Начало плавления', '°C'],
  ['primarySlag.meltingTemperature', 'Температура плавления', '°C'],
  ['primarySlag.lowerCohesiveZoneTemperature', 'Низ зоны когезии', '°C'],
  ['primarySlag.meanProductsTemperature', 'Средняя температура продуктов', '°C'],
  ['primarySlag.cohesiveZoneHeight', 'Высота зоны когезии', 'м'],
  ['primarySlag.directReductionDegree', 'Прямое восстановление', 'доля'],
  ['primarySlag.viscosityAtStart', 'Вязкость в начале плавления', 'пуаз'],
  ['primarySlag.viscosityAtLowerBoundary', 'Вязкость на нижней границе', 'пуаз'],
  ['primarySlag.crystallizationTemperature', 'Кристаллизация', '°C']
] as const;

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function viscosityComment(eta?: number | null, limits?: Limits) {
  const { minViscosity1450: min, normalViscosity1450: normal, maxViscosity1450: max } = limits ?? {};
  if (!finite(eta) || !finite(min) || !finite(normal) || !finite(max) || min > normal || normal > max) {
    return 'Недостаточно данных, чтобы оценить вязкость при 1450 °C.';
  }
  if (eta > max) return `Вязкость шлака при 1450 °C выше верхней границы ${fmt(max)} пуаз.`;
  if (eta < min) return `Вязкость шлака при 1450 °C ниже нижней границы ${fmt(min)} пуаз.`;
  if (eta > normal) return 'Вязкость шлака при 1450 °C повышена, но находится в допустимом диапазоне.';
  return 'Вязкость шлака при 1450 °C находится в нормальном диапазоне.';
}

function ResultsTable({ title, rows }: { title: string; rows: readonly (readonly [string, string, unknown])[] }) {
  return (
    <div className="slag-result-table">
      <h3>{title}</h3>
      <div className="table-scroll">
        <table>
          <thead><tr><th>Показатель</th><th>Единица</th><th>Значение</th></tr></thead>
          <tbody>{rows.map(([label, unit, value]) => <tr key={label}><td>{label}</td><td>{unit || '—'}</td><td>{fmt(value)}</td></tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}

export function SlagResults({ tab, modelVersion }: { tab: SlagTab; modelVersion?: string }) {
  const { calculation } = tab;
  if (!calculation) return <div className="empty"><p>Расчёт ещё не выполнен.</p></div>;
  const current = calculationIsCurrent(tab, modelVersion);
  const { base } = calculation;
  const limits = calculation.inputSnapshot?.limits;
  const baseline = calculation.inputSnapshot?.baseline;
  const slag = base.finalSlag;
  const gradient = slag?.viscosityGradient;
  const difference = slag?.gradient1400To1500;
  const importantCodes = new Map([
    ['REFERENCE_PHASE_CHECK_UNAVAILABLE', 'Модель не проверяет фазовые границы шлака.'],
    ['REFERENCE_DIRECT_REDUCTION_FALLBACK', 'Для степени прямого восстановления использовано приближение из-за неполного или несогласованного газового баланса.'],
    ['REFERENCE_DIRECT_REDUCTION_DEFAULT', 'Степень прямого восстановления принята равной 0,5 из-за неположительного кислородного баланса.'],
    ['REFERENCE_PCO_FALLBACK', 'Парциальное давление CO оценено приближённо из-за неположительного содержания углерода у фурм.']
  ]);
  const limitations = new Set((calculation.diagnostics ?? []).flatMap(item => {
    const text = importantCodes.get(item.code);
    if (item.path.startsWith('project')) return [];
    if (text) return [text];
    return item.severity.toLowerCase() === 'error' ? [item.message] : [];
  }));
  const composition = (path: string) => slagOxides.map(key => [fieldDefinition(key)?.label ?? key, 'мас. %', fieldValue(base, `${path}.${key}`)] as const);

  return (
    <div className="slag-results">
      {!current && <p className="slag-warning" role="status">Результат относится к предыдущему вводу или версии модели. Выполните расчёт снова.</p>}
      {current && <p className="slag-comment">{viscosityComment(slag?.eta1450, limits)}</p>}
      {current && finite(gradient) && finite(limits?.maxGradient7To25) && Math.abs(gradient) > limits.maxGradient7To25 &&
        <p className="slag-warning">Градиент вязкости в диапазоне 7–25 пуаз превышает заданный предел.</p>}
      {current && finite(difference) && finite(limits?.maxGradient1400To1500) && Math.abs(difference) > limits.maxGradient1400To1500 &&
        <p className="slag-warning">Разность вязкостей при 1400 и 1500 °C превышает заданный предел.</p>}
      {[...limitations].map(message => <p className="slag-note" key={message}>{message}</p>)}
      <ResultsTable title="Режим и свойства шлака" rows={[
        ['Расход кокса', 'кг/т чугуна', baseline?.coke?.rateKgPerTHm],
        ['Производительность', 'т/сут', baseline?.productivityTDay],
        ...resultFields.map(([path, label, unit]) => [label, unit, fieldValue(base, path)] as const)
      ]} />
      <ResultsTable title="Рассчитанный состав конечного шлака" rows={composition('effectiveSlag')} />
      <ResultsTable title="Состав первичного шлака в начале плавления" rows={composition('primarySlag.startComposition')} />
      <ResultsTable title="Состав первичного шлака на нижней границе" rows={composition('primarySlag.lowerComposition')} />
    </div>
  );
}

const colors = ['#126e69', '#b96d26', '#537ac4', '#9c59a6', '#9e4a4a', '#658542'];

type Curve = {
  key: string; title: string; points: PolythermPoint[]; color: string;
  work?: PolythermPoint; t7?: number | null; t25?: number | null;
};
type Range = { x0: number; x1: number; y0: number; y1: number };

function point(temperatureC: unknown, viscosityPoise: unknown): PolythermPoint | undefined {
  if (finite(temperatureC) && finite(viscosityPoise)) return { temperatureC, viscosityPoise };
}

function Plot({ range, curves, primary }: { range: Range; curves: Curve[]; primary: boolean }) {
  const clip = useId();
  const width = 900, height = 400, left = 85, right = 40, top = 25, bottom = 65;
  const x = (value: number) => left + (value - range.x0) / (range.x1 - range.x0) * (width - left - right);
  const y = (value: number) => height - bottom - (value - range.y0) / (range.y1 - range.y0) * (height - bottom - top);
  const axisLabel = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

  return (
    <svg className="slag-plot" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Политерма вязкости ${primary ? 'первичного' : 'конечного'} шлака`}>
      <defs><clipPath id={clip}><rect x={left} y={top} width={width - left - right} height={height - top - bottom} /></clipPath></defs>
      {Array.from({ length: 6 }, (_, index) => {
        const xt = range.x0 + (range.x1 - range.x0) * index / 5;
        const yt = range.y0 + (range.y1 - range.y0) * index / 5;
        return <g key={index}>
          <path d={`M${left},${y(yt)}H${width - right} M${x(xt)},${top}V${height - bottom}`} stroke="#dce5e9" />
          <text x={left - 12} y={y(yt) + 4} textAnchor="end">{axisLabel.format(yt)}</text>
          <text x={x(xt)} y={height - bottom + 25} textAnchor="middle">{axisLabel.format(xt)}</text>
        </g>;
      })}
      <path d={`M${left},${top}V${height - bottom}H${width - right}`} stroke="#637587" fill="none" />
      <text x={width / 2} y={height - 12} textAnchor="middle">Температура, °C</text>
      <text x={left} y={16}>Вязкость, пуаз</text>
      <g clipPath={`url(#${clip})`}>
        {!primary && [7, 25].map(level => <g key={level}>
          <path d={`M${left},${y(level)}H${width - right}`} stroke="#93a5b0" strokeDasharray="5 5" />
          <text x={left + 5} y={y(level) - 5}>{level} пуаз</text>
        </g>)}
        {curves.map(({ key, title, points, color, work, t7, t25 }) => (
          <g key={key}>
            <polyline points={points.map(p => `${x(p.temperatureC)},${y(p.viscosityPoise)}`).join(' ')} fill="none" stroke={color} strokeWidth={2.5} />
            {points.length === 1 && <circle cx={x(points[0].temperatureC)} cy={y(points[0].viscosityPoise)} r={3} fill={color} />}
            {work && <circle cx={x(work.temperatureC)} cy={y(work.viscosityPoise)} r={5} fill={color} stroke="white">
              <title>{title} · {fmt(work.temperatureC)} °C · {fmt(work.viscosityPoise)} пуаз</title>
            </circle>}
            {([ [t7, 7], [t25, 25] ] as const).map(([temperature, level]) => finite(temperature) &&
              <path key={level} d={`M${x(temperature) - 4},${y(level) - 4}l8,8m-8,0l8,-8`} stroke={color} strokeWidth={2} />)}
          </g>
        ))}
      </g>
    </svg>
  );
}

export function SlagCharts({ tabs, modelVersion }: { tabs: SlagTab[]; modelVersion?: string }) {
  const [primary, setPrimary] = useState(false);
  const [hidden, setHidden] = useState(new Set<string>());
  const [zoom, setZoom] = useState<Range | null>(null);
  const [zoomError, setZoomError] = useState('');
  const curves = tabs.flatMap((tab, index): Curve[] => {
    if (!calculationIsCurrent(tab, modelVersion) || !tab.calculation) return [];
    const { finalSlag, primarySlag } = tab.calculation.base;
    const data = primary ? primarySlag : finalSlag;
    if (!data) return [];
    return [{
      key: tab.key, title: tab.title, color: colors[index % colors.length],
      points: (data.polytherm ?? []).filter(p => finite(p.temperatureC) && finite(p.viscosityPoise)),
      work: primary
        ? point(primarySlag?.startMeltingTemperature, primarySlag?.viscosityAtStart)
        : point(finalSlag?.slagTemperature, finalSlag?.etaAtSlagTemperature),
      t7: primary ? undefined : finalSlag?.tempAt7Poise, t25: primary ? undefined : finalSlag?.tempAt25Poise
    }];
  });
  const visible = curves.filter(curve => !hidden.has(curve.key));
  const automatic = bounds(visible.map(curve => ({ points: [
    ...curve.points, ...[curve.work, point(curve.t7, 7), point(curve.t25, 25)].filter(Boolean)
  ] })));
  const range = zoom ?? automatic;
  const renderValue = (value: ReactNode) => value ?? '—';

  return (
    <div className="slag-results">
      <h3>Политермы вязкости</h3>
      <p className="slag-note">На графике показаны актуальные расчёты открытых вкладок.</p>
      <div className="slag-toolbar">
        <label>Шлак
          <select value={primary ? 'primary' : 'final'} onChange={event => {
            setPrimary(event.target.value === 'primary'); setZoom(null); setZoomError('');
          }}>
            <option value="final">Конечный</option><option value="primary">Первичный</option>
          </select>
        </label>
        <button type="button" onClick={() => { setZoom(null); setZoomError(''); }}>Автомасштаб</button>
      </div>
      {automatic && range && <form className="slag-zoom slag-toolbar" key={JSON.stringify(range)} onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const values = ['x0', 'x1', 'y1'].map(key => {
          const raw = String(data.get(key) ?? '').trim();
          return raw === '' ? NaN : Number(raw);
        });
        const [x0, x1, y1] = values;
        if (values.every(finite) && x1 > x0 && y1 > 0) {
          setZoom({ x0, x1, y0: 0, y1 }); setZoomError('');
        } else setZoomError('Укажите возрастающий интервал температур и положительную верхнюю границу вязкости.');
      }}>
        <label>От, °C<input name="x0" type="number" step="any" defaultValue={range.x0} /></label>
        <label>До, °C<input name="x1" type="number" step="any" defaultValue={range.x1} /></label>
        <label>Максимум, пуаз<input name="y1" type="number" step="any" defaultValue={range.y1} /></label>
        <button type="submit">Приблизить</button>
      </form>}
      {zoomError && <p className="error" role="alert">{zoomError}</p>}
      <div className="slag-chart-legend">
        {curves.map(curve => <label key={curve.key}>
          <input type="checkbox" checked={!hidden.has(curve.key)} onChange={event => {
            const next = new Set(hidden);
            if (event.target.checked) next.delete(curve.key);
            else next.add(curve.key);
            setHidden(next); setZoom(null); setZoomError('');
          }} />
          <span aria-hidden="true" style={{ background: curve.color }} />{curve.title}
        </label>)}
      </div>
      {automatic && range ? <>
        <Plot range={range} curves={visible} primary={primary} />
        <div className="table-scroll"><table>
          <thead><tr><th>Вариант</th>{!primary && <><th>T₇, °C</th><th>T₂₅, °C</th></>}<th>Температура, °C</th><th>Вязкость, пуаз</th></tr></thead>
          <tbody>{visible.map(curve => <tr key={curve.key}><td>{curve.title}</td>
            {!primary && <><td>{fmt(curve.t7)}</td><td>{fmt(curve.t25)}</td></>}
            <td>{renderValue(curve.work && fmt(curve.work.temperatureC))}</td><td>{renderValue(curve.work && fmt(curve.work.viscosityPoise))}</td>
          </tr>)}</tbody>
        </table></div>
      </> : <div className="empty"><p>Нет актуальных точек политермы для выбранных вариантов.</p></div>}
    </div>
  );
}
