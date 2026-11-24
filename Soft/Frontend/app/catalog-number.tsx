import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import './catalog-number.css';

const compactNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

export type NumberPopup = { id: string; source: 'hover' | 'focus' | 'pointer' };
type CatalogNumberProps = {
  value?: number | null;
  label: string;
  active: boolean;
  openNumber: NumberPopup | null;
  setOpenNumber: Dispatch<SetStateAction<NumberPopup | null>>;
};

export function CatalogNumber({ value, label, active, openNumber, setOpenNumber }: CatalogNumberProps) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const exactInput = useRef<HTMLInputElement>(null);
  const hideTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [copyStatus, setCopyStatus] = useState('');
  const valid = typeof value === 'number' && Number.isFinite(value);
  const expanded = active && openNumber?.id === id && valid;
  const exact = Object.is(value, -0) ? '-0' : String(value);
  const close = useCallback(() => setOpenNumber(current => current?.id === id ? null : current), [id, setOpenNumber]);

  useEffect(() => {
    return () => {
      clearTimeout(hideTimeout.current);
      close();
    };
  }, [active, close, valid]);

  useLayoutEffect(() => {
    const anchor = trigger.current;
    const panel = popup.current;
    if (!expanded || !anchor || !panel) return;
    panel.showPopover();

    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !anchor?.contains(event.target) && !panel?.contains(event.target)) {
        close();
      }
    }

    function position() {
      if (!anchor || !panel) return;
      const rect = anchor.getBoundingClientRect();
      const viewportWidth = document.documentElement.clientWidth;
      const viewportHeight = document.documentElement.clientHeight;
      const table = anchor.closest('.table-scroll')?.getBoundingClientRect();
      if (rect.bottom <= 0 || rect.top >= viewportHeight || (table && (rect.right <= table.left ||
        rect.left >= table.right || rect.bottom <= table.top || rect.top >= table.bottom))) {
        close();
        return;
      }
      const { offsetWidth, offsetHeight } = panel;
      const left = Math.max(8, Math.min(rect.left, viewportWidth - offsetWidth - 8));
      const top = rect.bottom + offsetHeight + 12 <= viewportHeight ? rect.bottom + 4 : rect.top - offsetHeight - 4;
      panel.style.left = `${left}px`;
      panel.style.top = `${Math.max(8, top)}px`;
    }

    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    document.addEventListener('pointerdown', closeOutside);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      observer.disconnect();
      panel.hidePopover();
      document.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [close, expanded]);

  function reveal(source: NumberPopup['source']) {
    clearTimeout(hideTimeout.current);
    if (!expanded) setCopyStatus('');
    setOpenNumber(current => source === 'hover' && current?.source === 'focus' ? current : { id, source });
  }

  function scheduleHide() {
    clearTimeout(hideTimeout.current);
    hideTimeout.current = setTimeout(() => {
      const focused = document.activeElement;
      if (focused !== trigger.current && !popup.current?.contains(focused)) close();
    }, 200);
  }

  async function copy() {
    try {
      if (!navigator.clipboard) throw new Error();
      await navigator.clipboard.writeText(exact);
      setCopyStatus('Скопировано.');
      return;
    } catch {
      const field = exactInput.current;
      if (!field) return;
      field.focus();
      field.select();
      let copied = false;
      try {
        copied = document.execCommand('copy');
      } catch {
        // The selection is available for manual copying.
      }
      setCopyStatus(copied ? 'Скопировано.' : 'Скопируйте выделенное значение вручную.');
    }
  }

  if (!valid) return '—';
  const compact = compactNumber.format(value);

  return <div className="catalog-number" onFocus={event => {
    const anchor = trigger.current;
    reveal(anchor && event.nativeEvent.target === anchor && !anchor.matches(':focus-visible') ? 'pointer' : 'focus');
  }} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) close();
  }} onKeyDown={event => {
    if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      event.stopPropagation();
      trigger.current?.focus();
      close();
    }
  }}>
    <button className="catalog-number-trigger" type="button" ref={trigger} aria-expanded={expanded}
      aria-controls={expanded ? id : undefined} aria-label={`${label}, ${compact}`}
      onPointerEnter={event => { if (event.pointerType !== 'touch') reveal('hover'); }}
      onPointerLeave={event => { if (event.pointerType !== 'touch') scheduleHide(); }}
      onClick={event => reveal(event.detail === 0 && event.currentTarget.matches(':focus-visible') ? 'focus' : 'pointer')}>{compact}</button>
    {expanded && <div className="catalog-number-popup" id={id} ref={popup} popover="manual"
      role="group" aria-label={label} onPointerEnter={() => clearTimeout(hideTimeout.current)} onPointerLeave={scheduleHide}>
      <label>Полное значение, %
        <input ref={exactInput} type="text" readOnly value={exact} />
      </label>
      <button type="button" onClick={() => void copy()}>Копировать</button>
      {copyStatus && <p role="status">{copyStatus}</p>}
    </div>}
  </div>;
}
