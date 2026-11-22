import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { bounds, fmt } from '../../AglomSlagServer/wwwroot/state.js';
import { calculationIsCurrent, fieldValue, type SlagTab } from '../lib/slag-draft';
import { fieldDefinition } from '../lib/slag-fields';
import { slagOxides, type Limits, type PolythermPoint } from '../lib/slag-types';
import './slag-charts.css';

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
const dashes = ['', '8 4', '3 4', '10 4 3 4', '15 5', '4 3 4 7', '12 4 4 4'];
const axisLabel = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

type Curve = {
  key: string; title: string; points: PolythermPoint[]; color: string; dash: string;
  work?: PolythermPoint; t7?: number | null; t25?: number | null;
};
type Range = { x0: number; x1: number; y0: number; y1: number };
type Position = { x: number; y: number };
type PlotPoint = PolythermPoint & Position;
type PlotCurve = Curve & { line: PlotPoint[]; samples: PlotPoint[] };
type Selection = { key: string; index: number; source: 'hover' | 'pointer' | 'keyboard' };

function point(temperatureC: unknown, viscosityPoise: unknown): PolythermPoint | undefined {
  if (finite(temperatureC) && finite(viscosityPoise)) return { temperatureC, viscosityPoise };
}

function curvePoints(curve: Curve) {
  return [...curve.points, curve.work, point(curve.t7, 7), point(curve.t25, 25)].filter(p => p !== undefined);
}

function distanceToSegment(pointer: Position, start: Position, end: Position) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const scale = dx || dy
    ? Math.min(1, Math.max(0, ((pointer.x - start.x) * dx + (pointer.y - start.y) * dy) / (dx * dx + dy * dy)))
    : 0;
  return Math.hypot(pointer.x - start.x - scale * dx, pointer.y - start.y - scale * dy);
}

function hitsAt(pointer: Position, curves: PlotCurve[]) {
  const hits: { key: string; index: number; distance: number }[] = [];
  for (const curve of curves) {
    if (!curve.samples.length) continue;
    let index = 0;
    let distance = Infinity;
    for (const [i, sample] of curve.samples.entries()) {
      const candidate = Math.hypot(pointer.x - sample.x, pointer.y - sample.y);
      if (candidate >= distance) continue;
      index = i;
      distance = candidate;
    }
    // A line segment can be selected between samples. The tooltip always resolves to a stored point.
    const closest = curve.line.slice(1).reduce((best, end, i) =>
      Math.min(best, distanceToSegment(pointer, curve.line[i], end)), distance);
    if (closest <= 18) hits.push({ key: curve.key, index, distance: closest });
  }
  return hits.sort((a, b) => a.distance - b.distance);
}

function Plot({ range, curves, primary }: { range: Range; curves: Curve[]; primary: boolean }) {
  const clip = useId();
  const hint = useId();
  const canvas = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [selection, setSelection] = useState<Selection | null>(null);
  const compact = width < 520;
  const height = compact ? 310 : 400;
  const left = compact ? 52 : 75;
  const right = width - (compact ? 24 : 40);
  const top = 29;
  const bottom = height - 59;
  const x = (value: number) => left + (value - range.x0) / (range.x1 - range.x0) * (right - left);
  const y = (value: number) => bottom - (value - range.y0) / (range.y1 - range.y0) * (bottom - top);
  const tickCount = compact ? 3 : 5;
  const chartLabel = `Политерма вязкости ${primary ? 'первичного' : 'конечного'} шлака`;

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(220, Math.round(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const plotted = useMemo(() => {
    const project = (p: PolythermPoint): PlotPoint => ({ ...p, x: x(p.temperatureC), y: y(p.viscosityPoise) });
    return curves.map((curve): PlotCurve => {
      const seen = new Set<string>();
      const samples = curvePoints(curve).filter(p => {
        const key = `${p.temperatureC},${p.viscosityPoise}`;
        if (p.temperatureC < range.x0 || p.temperatureC > range.x1 ||
          p.viscosityPoise < range.y0 || p.viscosityPoise > range.y1 || seen.has(key)) return false;
        seen.add(key);
        return true;
      }).sort((a, b) => a.temperatureC - b.temperatureC).map(project);
      return { ...curve, line: curve.points.map(project), samples };
    });
  }, [curves, range, width]);

  const activeCurve = plotted.find(curve => curve.key === selection?.key);
  const activePoint = selection && activeCurve?.samples[selection.index];
  const labels = plotted.flatMap(curve => {
    const anchor = curve.samples.at(-1);
    return anchor ? [{ curve, anchor }] : [];
  }).sort((a, b) => a.anchor.y - b.anchor.y);
  const labelStep = Math.min(18, (bottom - top - 20) / Math.max(1, labels.length));
  const labelLimit = Math.max(10, Math.floor((right - left) * 0.72 / 8));
  const labelEndLength = Math.floor(labelLimit / 3);
  let previousLabel = top + 12 - labelStep;

  function selectAt(event: PointerEvent<SVGSVGElement>, source: 'hover' | 'pointer') {
    if (source === 'hover' && event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
    const rect = event.currentTarget.getBoundingClientRect();
    const pointer = { x: (event.clientX - rect.left) * width / rect.width, y: (event.clientY - rect.top) * height / rect.height };
    const hits = pointer.x >= left - 8 && pointer.x <= right + 8 && pointer.y >= top - 8 && pointer.y <= bottom + 8
      ? hitsAt(pointer, plotted) : [];
    setSelection(current => {
      if (!hits.length) return null;
      const match = hits.findIndex(hit => current?.key === hit.key && current.index === hit.index);
      if (source === 'hover' && current?.source === 'pointer' && match >= 0) return current;
      const choice = source === 'pointer' && current?.source === 'pointer' && match >= 0
        ? hits[(match + 1) % hits.length]
        : source === 'pointer' && match >= 0 ? hits[match] : hits[0];
      if (current?.key === choice.key && current.index === choice.index && (current.source === source || source === 'hover')) {
        return current;
      }
      return { key: choice.key, index: choice.index, source };
    });
  }

  function startKeyboard() {
    const curve = plotted.find(item => item.samples.length);
    if (curve) setSelection({ key: curve.key, index: 0, source: 'keyboard' });
  }

  function moveKeyboard(event: KeyboardEvent<SVGSVGElement>) {
    const key = event.key;
    if (key === 'Escape') {
      setSelection(null);
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    if (!activeCurve || !activePoint || !selection) {
      startKeyboard();
      return;
    }
    let curve = activeCurve;
    let index = selection.index;
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const available = plotted.filter(item => item.samples.length);
      const direction = key === 'ArrowUp' ? -1 : 1;
      curve = available[(available.indexOf(activeCurve) + direction + available.length) % available.length];
      index = curve.samples.reduce((best, sample, i) =>
        Math.abs(sample.x - activePoint.x) < Math.abs(curve.samples[best].x - activePoint.x) ? i : best, 0);
    } else if (key === 'Home' || key === 'End') {
      index = key === 'Home' ? 0 : curve.samples.length - 1;
    } else {
      index = Math.max(0, Math.min(curve.samples.length - 1, index + (key === 'ArrowLeft' ? -1 : 1)));
    }
    setSelection({ key: curve.key, index, source: 'keyboard' });
  }

  return (
    <div className="slag-plot-canvas" ref={canvas}>
      <p className="slag-plot-hint" id={hint}>Выберите точку наведением или касанием. Повторное нажатие на пересечении переключает кривую. Стрелки ← → выбирают точку, ↑ ↓ меняют кривую.</p>
      <div className="slag-plot-frame" onPointerLeave={() => setSelection(current => current?.source === 'hover' ? null : current)}>
        <svg className="slag-plot" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={chartLabel}
          aria-describedby={hint} tabIndex={0} onKeyDown={moveKeyboard}
          onFocus={event => {
            if (event.currentTarget.matches(':focus-visible') && !activePoint) startKeyboard();
          }}
          onBlur={() => setSelection(current => current?.source === 'keyboard' ? null : current)}
          onPointerMove={event => selectAt(event, 'hover')} onPointerUp={event => {
            if (event.button === 0) selectAt(event, 'pointer');
          }}>
          <defs><clipPath id={clip}><rect x={left} y={top} width={right - left} height={bottom - top} /></clipPath></defs>
          {Array.from({ length: tickCount + 1 }, (_, index) => {
            const xt = range.x0 + (range.x1 - range.x0) * index / tickCount;
            const yt = range.y0 + (range.y1 - range.y0) * index / tickCount;
            return <g key={index}>
              <path d={`M${left},${y(yt)}H${right} M${x(xt)},${top}V${bottom}`} stroke="#dce5e9" />
              <text x={left - 7} y={y(yt) + 4} textAnchor="end">{axisLabel.format(yt)}</text>
              <text x={x(xt)} y={bottom + 24} textAnchor={index === tickCount && compact ? 'end' : 'middle'}>{axisLabel.format(xt)}</text>
            </g>;
          })}
          <path d={`M${left},${top}V${bottom}H${right}`} stroke="#637587" fill="none" />
          <text x={width / 2} y={height - 12} textAnchor="middle">Температура, °C</text>
          <text x={left} y={16}>Вязкость, пуаз</text>
          <g clipPath={`url(#${clip})`}>
            {!primary && [7, 25].map(level => <g key={level}>
              <path d={`M${left},${y(level)}H${right}`} stroke="#93a5b0" strokeDasharray="5 5" />
              <text x={left + 5} y={y(level) - 5}>{level} пуаз</text>
            </g>)}
            {plotted.map(({ key, line, color, dash, work, t7, t25 }) => (
              <g key={key} className="slag-plot-series" data-selected={activeCurve?.key === key && !!activePoint}>
                <polyline points={line.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke={color} strokeDasharray={dash || undefined} />
                {line.length === 1 && <circle cx={line[0].x} cy={line[0].y} r={3} fill={color} />}
                {work && <circle cx={x(work.temperatureC)} cy={y(work.viscosityPoise)} r={5} fill={color} stroke="white" />}
                {([ [t7, 7], [t25, 25] ] as const).map(([temperature, level]) => finite(temperature) &&
                  <path key={level} d={`M${x(temperature) - 4},${y(level) - 4}l8,8m-8,0l8,-8`} stroke={color} strokeWidth={2} />)}
              </g>
            ))}
          </g>
          {labels.map(({ curve, anchor }, index) => {
            const textY = Math.max(previousLabel + labelStep, Math.min(anchor.y - 9, bottom - 6 - (labels.length - 1 - index) * labelStep));
            previousLabel = textY;
            const title = Array.from(curve.title);
            return <g key={curve.key}>
              <title>{curve.title}</title>
              <text className="slag-plot-series-label" x={right - 5} y={textY} textAnchor="end" style={{ fill: curve.color }}>
                {title.length > labelLimit
                  ? `${title.slice(0, labelLimit - labelEndLength - 1).join('')}…${title.slice(-labelEndLength).join('')}`
                  : curve.title}
              </text>
            </g>;
          })}
          {activePoint && activeCurve && <circle className="slag-plot-selected-point" cx={activePoint.x} cy={activePoint.y} r={6}
            fill={activeCurve.color} stroke="white" strokeWidth={2} />}
        </svg>
        {activePoint && activeCurve && <div className="slag-plot-tooltip" role="tooltip"
          style={{ '--curve-color': activeCurve.color, left: `${activePoint.x / width * 100}%`, top: `${activePoint.y / height * 100}%` } as CSSProperties}
          data-side={activePoint.x < width / 2 ? 'right' : 'left'} data-below={activePoint.y < height / 2}>
          <strong>{activeCurve.title}</strong>
          <span>{activePoint.temperatureC} °C</span>
          <span>{activePoint.viscosityPoise} пуаз</span>
        </div>}
      </div>
      <span className="slag-plot-announcement" role="status">{activePoint && activeCurve && selection?.source === 'keyboard'
        ? `${activeCurve.title}, ${activePoint.temperatureC} °C, ${activePoint.viscosityPoise} пуаз` : ''}</span>
    </div>
  );
}

export function SlagCharts({ tabs, modelVersion }: { tabs: SlagTab[]; modelVersion?: string }) {
  const [primary, setPrimary] = useState(false);
  const [hidden, setHidden] = useState(new Set<string>());
  const [zoom, setZoom] = useState<Range | null>(null);
  const [zoomError, setZoomError] = useState('');
  const curves = useMemo(() => tabs.flatMap((tab, index): Curve[] => {
    if (!calculationIsCurrent(tab, modelVersion) || !tab.calculation) return [];
    const { finalSlag, primarySlag } = tab.calculation.base;
    const data = primary ? primarySlag : finalSlag;
    if (!data) return [];
    const curve: Curve = {
      key: tab.key, title: tab.title, color: colors[index % colors.length], dash: dashes[index % dashes.length],
      points: (data.polytherm ?? []).filter(p => finite(p.temperatureC) && finite(p.viscosityPoise)),
      work: primary
        ? point(primarySlag?.startMeltingTemperature, primarySlag?.viscosityAtStart)
        : point(finalSlag?.slagTemperature, finalSlag?.etaAtSlagTemperature),
      t7: primary ? undefined : finalSlag?.tempAt7Poise, t25: primary ? undefined : finalSlag?.tempAt25Poise
    };
    return curvePoints(curve).length ? [curve] : [];
  }), [tabs, primary, modelVersion]);
  const visible = useMemo(() => curves.filter(curve => !hidden.has(curve.key)), [curves, hidden]);
  const automatic = useMemo(() => bounds(visible.map(curve => ({ points: curvePoints(curve) }))), [visible]);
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
      {curves.length > 0 && <div className="slag-chart-legend" role="group" aria-label="Политермы открытых вариантов">
        {curves.map(curve => <label key={curve.key}>
          <input type="checkbox" checked={!hidden.has(curve.key)} onChange={event => {
            const next = new Set(hidden);
            if (event.target.checked) next.delete(curve.key);
            else next.add(curve.key);
            setHidden(next); setZoom(null); setZoomError('');
          }} />
          <svg aria-hidden="true" width="27" height="8">
            <path d="M0,4H27" stroke={curve.color} strokeWidth={2.5} strokeDasharray={curve.dash || undefined} />
          </svg>
          {curve.title}
        </label>)}
      </div>}
      {automatic && range ? <>
        <Plot key={JSON.stringify([primary, range, visible.map(curve => curve.key)])} range={range} curves={visible} primary={primary} />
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
