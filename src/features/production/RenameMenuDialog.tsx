import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { useDialogFocus } from '../../lib/useDialogFocus';
import { findDuplicateMenu, type NamedMenu } from '../../lib/menuName';
import { useI18n } from '../../lib/i18n';

interface RenameMenuDialogProps {
  menu: NamedMenu;
  menus: readonly NamedMenu[];
  saving: boolean;
  error: string;
  onSave: (name: string) => void;
  onClose: () => void;
}

/** Fix the spelling of a menu name. Old batches of the menu show the new name too. */
export function RenameMenuDialog({ menu, menus, saving, error, onSave, onClose }: RenameMenuDialogProps) {
  const { t } = useI18n();
  const panelRef = useDialogFocus<HTMLElement>();
  const [name, setName] = useState(menu.name);
  const trimmed = name.trim();
  const duplicate = findDuplicateMenu(menus, trimmed, menu.id);
  const unchanged = trimmed === menu.name.trim();
  const valid = trimmed.length >= 1 && trimmed.length <= 100 && !duplicate && !unchanged;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !saving) onClose(); };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', closeOnEscape);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener('keydown', closeOnEscape); };
  }, [onClose, saving]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (valid && !saving) onSave(trimmed);
  }

  return <div className="menu-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <section ref={panelRef} tabIndex={-1} className="menu-create-dialog" role="dialog" aria-modal="true" aria-labelledby="rename-menu-title">
      <header className="menu-create-dialog-head">
        <div><h2 id="rename-menu-title">{t('Rename menu')}</h2><p>{t('Use this to fix a typo. Batches already recorded for this menu show the new name too.')}</p></div>
        <button type="button" className="icon-button" aria-label={t('Close')} onClick={onClose} disabled={saving}><X size={18} /></button>
      </header>
      {error && <div className="notice notice-error" role="alert"><span>{error}</span></div>}
      <form className="data-form" onSubmit={submit}>
        <label>{t('Menu name')}<input autoFocus required maxLength={100} value={name} disabled={saving} onChange={(event) => setName(event.target.value)} aria-invalid={duplicate ? true : undefined} />
          {duplicate && <small className="field-error" role="alert">{t('A menu with this name already exists')}: <strong>{duplicate.name}</strong></small>}
        </label>
        <div className="batch-dialog-actions">
          <button type="button" className="button button-quiet" disabled={saving} onClick={onClose}>{t('Cancel')}</button>
          <button className="button button-primary" disabled={!valid || saving}>{saving ? t('Saving…') : t('Save name')}</button>
        </div>
      </form>
    </section>
  </div>;
}
