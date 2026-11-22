import type { AgloSummary } from '../lib/aglo-api';
import { HistoryTree } from './history-tree';

const utcTime = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' });

function AgloRecordDetails({ item }: { item: AgloSummary }) {
  return <small>
    <time dateTime={item.createdAt}>{utcTime.format(new Date(item.createdAt))} UTC</time>
    {' · '}Владелец {item.userId} · № {item.id}
    {item.parentId !== null && ` · Родитель № ${item.parentId}`}
  </small>;
}

export function AgloRecord({ item, selected, onSelect }: {
  item: AgloSummary;
  selected: boolean;
  onSelect: (id: number, trigger: HTMLButtonElement) => void;
}) {
  return (
    <button className="record" type="button" aria-current={selected ? 'true' : undefined}
      onClick={event => onSelect(item.id, event.currentTarget)}>
      <strong>{item.name}</strong>
      <AgloRecordDetails item={item} />
    </button>
  );
}

export function AgloTree({ items, selectedId, onSelect }: {
  items: AgloSummary[];
  selectedId?: number;
  onSelect: (id: number) => void;
}) {
  return <HistoryTree items={items} label="Дерево расчётов аглошихты" selectedId={selectedId}
    onSelect={onSelect} details={item => <AgloRecordDetails item={item} />} />;
}
