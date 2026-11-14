import { agloTree, type AgloSummary } from '../lib/aglo-api';

const utcTime = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'UTC' });

export function AgloRecord({ item, onSelect }: { item: AgloSummary; onSelect: (id: number) => void }) {
  return (
    <button className="record" type="button" onClick={() => onSelect(item.id)}>
      <strong>{item.name}</strong>
      <small>
        <time dateTime={item.createdAt}>{utcTime.format(new Date(item.createdAt))} UTC</time>
        {' · '}Владелец {item.userId} · № {item.id}
        {item.parentId !== null && ` · Родитель № ${item.parentId}`}
      </small>
    </button>
  );
}

export function AgloTree({ items, onSelect }: { items: AgloSummary[]; onSelect: (id: number) => void }) {
  return (
    <ul className="aglo-tree">
      {agloTree(items).map(({ item, depth }) => (
        <li key={item.id} style={{ marginInlineStart: `min(${depth * 1.5}rem, 38%)` }}>
          <AgloRecord item={item} onSelect={onSelect} />
        </li>
      ))}
    </ul>
  );
}
