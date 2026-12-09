import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Pencil, Plus, Search, X } from 'lucide-react';
import { filterMenus } from '../lib/menuSearch';
import { useI18n } from '../lib/i18n';
import { useDialogFocus } from '../lib/useDialogFocus';

export interface PickerItem { id: string; name: string; }

interface MenuPickerProps {
  items: PickerItem[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  /** Offered when nothing matches the search. */
  onAdd?: () => void;
  /** When given, each row gets a small pencil to fix the name of that item. */
  onRename?: (id: string) => void;
  labelledBy?: string;
}

/**
 * Choose one item from a long list. A field opens a search dialog: a centred panel on
 * large screens, a full-screen sheet on tablets and phones. Type to filter, or scroll A-Z.
 */
export function MenuPicker({ items, value, onChange, disabled, onAdd, onRename, labelledBy }: MenuPickerProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const sheetRef = useDialogFocus<HTMLElement>(open);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const selected = items.find((item) => item.id === value);
  const results = useMemo(() => filterMenus(items, query), [items, query]);
  const searching = query.trim().length > 0;

  function close(restoreFocus = true) {
    setOpen(false); setQuery('');
    if (restoreFocus) window.setTimeout(() => trigger.current?.focus(), 0);
  }
  function choose(id: string) { onChange(id); close(); }
  function show() {
    setOpen(true); setQuery('');
    setActive(Math.max(0, filterMenus(items, '').findIndex((item) => item.id === value)));
  }

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => input.current?.focus(), 0);
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } };
    window.addEventListener('keydown', onKey, true);
    return () => { document.body.style.overflow = previousOverflow; window.clearTimeout(focusTimer); window.removeEventListener('keydown', onKey, true); };
  }, [open]);

  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => { if (open) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, open, listId]);

  function onInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive((index) => Math.min(index + 1, results.length - 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
    else if (event.key === 'Enter') { event.preventDefault(); const item = results[active]; if (item) choose(item.id); }
  }

  let previousLetter = '';
  return <>
    <button ref={trigger} type="button" className="menu-picker-trigger" disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-labelledby={labelledBy} onClick={show}>
      <Search size={18} aria-hidden="true" />
      <span className={selected ? 'menu-picker-value' : 'menu-picker-placeholder'}>{selected ? selected.name : t('Choose a menu')}</span>
      <ChevronDown size={18} aria-hidden="true" />
    </button>
    {open && createPortal(
      <div className="picker-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
        <section ref={sheetRef} tabIndex={-1} className="picker-sheet" role="dialog" aria-modal="true" aria-label={t('Choose a menu')}>
          <header className="picker-search">
            <Search size={18} aria-hidden="true" />
            <input ref={input} type="search" role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={results[active] ? `${listId}-${active}` : undefined} aria-label={t('Search menus…')} placeholder={t('Search menus…')} autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="go" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={onInputKeyDown} />
            <button type="button" className="picker-close" aria-label={t('Close menu list')} onClick={() => close()}><X size={20} /></button>
          </header>
          <p className="picker-count" aria-live="polite">{searching ? `${results.length} ${t('of')} ${items.length} ${t('menus')}` : `${items.length} ${t('menus')}`}</p>
          <div className="picker-list" role="listbox" id={listId} aria-label={t('All menus')}>
            {results.map((item, index) => {
              const letter = searching ? '' : item.name.charAt(0).toUpperCase();
              const heading = letter && letter !== previousLetter ? letter : '';
              if (letter) previousLetter = letter;
              return <div key={item.id} role="presentation">
                {heading && <div className="picker-letter" aria-hidden="true">{heading}</div>}
                <div id={`${listId}-${index}`} role="option" aria-selected={item.id === value} className={`picker-option${index === active ? ' active' : ''}`} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(item.id)} onMouseMove={() => { if (index !== active) setActive(index); }}>
                  <span>{item.name}</span>{item.id === value && <Check size={18} aria-hidden="true" />}{onRename && <button type="button" className="picker-rename" aria-label={`${t('Rename menu')}: ${item.name}`} onMouseDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); close(false); onRename(item.id); }}><Pencil size={15} aria-hidden="true" /></button>}
                </div>
              </div>;
            })}
            {results.length === 0 && <div className="picker-empty"><p>{t('No menu matches')} “{query.trim()}”</p>{onAdd && <button type="button" className="button button-quiet" onClick={() => { close(false); onAdd(); }}><Plus size={16} /> {t('Add a menu')}</button>}</div>}
          </div>
          {onAdd && results.length > 0 && <footer className="picker-footer"><button type="button" className="button button-quiet" onClick={() => { close(false); onAdd(); }}><Plus size={16} /> {t('Add a menu')}</button></footer>}
        </section>
      </div>,
      document.body,
    )}
  </>;
}

interface SegmentedChoiceProps {
  options: PickerItem[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  labelledBy?: string;
}

/** A few mutually exclusive choices, all visible as large buttons. */
export function SegmentedChoice({ options, value, onChange, disabled, labelledBy }: SegmentedChoiceProps) {
  return <div className="segmented" role="radiogroup" aria-labelledby={labelledBy}>
    {options.map((option) => <button key={option.id} type="button" role="radio" aria-checked={option.id === value} className="segmented-option" disabled={disabled} onClick={() => onChange(option.id)}>{option.name}</button>)}
  </div>;
}
