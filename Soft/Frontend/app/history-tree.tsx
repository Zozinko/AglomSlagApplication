import { useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import './history-tree.css';

type RecordInfo = { id: number; parentId: number | null; name: string };
type Node<T> = { record: T; children: Node<T>[] };

function buildTree<T extends RecordInfo>(items: readonly T[]) {
  const ids = new Set(items.map(item => item.id));
  const children = new Map<number, T[]>();
  const roots: T[] = [];
  for (const item of items) {
    if (item.parentId === null || !ids.has(item.parentId)) roots.push(item);
    else {
      const siblings = children.get(item.parentId) ?? [];
      siblings.push(item);
      children.set(item.parentId, siblings);
    }
  }

  const tree: Node<T>[] = [];
  const visited = new Set<number>();
  let maxDepth = 0;
  for (const root of [...roots, ...items]) {
    // Keep metadata visible even if an unexpected cyclic relation has no root.
    const stack = [{ record: root, branch: tree, depth: 0 }];
    while (stack.length > 0) {
      const { record, branch, depth } = stack.pop()!;
      if (visited.has(record.id)) continue;
      visited.add(record.id);
      const node: Node<T> = { record, children: [] };
      branch.push(node);
      maxDepth = Math.max(maxDepth, depth);
      const descendants = children.get(record.id) ?? [];
      for (let index = descendants.length - 1; index >= 0; index--) {
        stack.push({ record: descendants[index], branch: node.children, depth: depth + 1 });
      }
    }
  }
  return { tree, maxDepth, ids };
}

export function HistoryTree<T extends RecordInfo>({ items, label, onSelect, selectedId, details }: {
  items: readonly T[];
  label: string;
  onSelect: (id: number) => void;
  selectedId?: number;
  details: (record: T, externalParent: number | null) => ReactNode;
}) {
  const prefix = useId();
  const { tree, maxDepth, ids } = useMemo(() => buildTree(items), [items]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(() => new Set());

  function toggle(id: number) {
    setCollapsed(current => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function renderBranch(branch: Node<T>[]): ReactNode {
    return branch.map(({ record, children }) => {
      const branchId = `${prefix}-${record.id}`;
      const expanded = !collapsed.has(record.id);
      const externalParent = record.parentId !== null && !ids.has(record.parentId) ? record.parentId : null;
      return <li key={record.id}>
        <div className="history-tree-row">
          {children.length > 0 && <button type="button" className="history-tree-toggle"
            aria-label={`Ветвь «${record.name}», № ${record.id}`} aria-expanded={expanded} aria-controls={branchId}
            onClick={() => toggle(record.id)}><span aria-hidden="true" /></button>}
          <button type="button" className="record" aria-current={selectedId === record.id ? 'true' : undefined}
            onClick={() => onSelect(record.id)}>
            <strong>{record.name}</strong>
            {details(record, externalParent)}
          </button>
        </div>
        {children.length > 0 && <ul role="list" id={branchId} hidden={!expanded}>{expanded && renderBranch(children)}</ul>}
      </li>;
    });
  }

  return <ul className="history-tree" role="list" aria-label={label}
    style={{ '--tree-depth': Math.max(1, maxDepth) } as CSSProperties}>{renderBranch(tree)}</ul>;
}
