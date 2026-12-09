import { useEffect, useState, type FormEvent } from 'react';
import { useDialogFocus } from '../../lib/useDialogFocus';
import { Link } from 'react-router-dom';
import { Trash2, X } from 'lucide-react';
import { MenuPicker, SegmentedChoice } from '../../components/MenuPicker';
import { formatDate, formatFoodVariant, formatQuantity } from '../../lib/format';
import { useI18n } from '../../lib/i18n';

interface Option { id: string; name: string; }
export interface BatchDialogBatch { id: string; menu_id: string | null; meat_option_id: string | null; menu_name_snapshot: string; production_date: string; quantity_produced: number; meat_options?: { name: string } | null; }

interface BatchDialogProps {
  batch: BatchDialogBatch;
  menus: Option[];
  meatOptions: Option[];
  canChange: boolean;
  canRemove: boolean;
  /** Offer a shortcut to the Waste page with this batch already chosen. */
  canWaste: boolean;
  /** Admins must give a reason; Front removes a mistaken entry from today without one. */
  needsReason: boolean;
  saving: boolean;
  error: string;
  onSave: (change: { menuId: string; meatId: string; quantity: number }) => void;
  onRemove: (reason: string) => void;
  onClose: () => void;
}

/** One batch: change its menu, meat or number of boxes, or remove it. */
export function BatchDialog({ batch, menus, meatOptions, canChange, canRemove, canWaste, needsReason, saving, error, onSave, onRemove, onClose }: BatchDialogProps) {
  const { t } = useI18n();
  const panelRef = useDialogFocus<HTMLElement>();
  const [menuId, setMenuId] = useState(batch.menu_id ?? '');
  const [meatId, setMeatId] = useState(batch.meat_option_id ?? '');
  const [quantity, setQuantity] = useState(String(batch.quantity_produced));
  const [removing, setRemoving] = useState(false);
  const [reason, setReason] = useState('');
  const amount = Number(quantity);
  const validAmount = Number.isInteger(amount) && amount >= 1;
  const changed = menuId !== (batch.menu_id ?? '') || meatId !== (batch.meat_option_id ?? '') || amount !== batch.quantity_produced;
  const menuChoices = batch.menu_id && !menus.some((menu) => menu.id === batch.menu_id) ? [...menus, { id: batch.menu_id, name: batch.menu_name_snapshot }] : menus;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !saving) onClose(); };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', closeOnEscape);
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener('keydown', closeOnEscape); };
  }, [onClose, saving]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!canChange || saving || !changed || !validAmount || !menuId || !meatId) return;
    onSave({ menuId, meatId, quantity: amount });
  }

  return <div className="menu-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose(); }}>
    <section ref={panelRef} tabIndex={-1} className="menu-create-dialog batch-dialog" role="dialog" aria-modal="true" aria-labelledby="batch-dialog-title">
      <header className="menu-create-dialog-head">
        <div><h2 id="batch-dialog-title">{formatFoodVariant(batch.menu_name_snapshot, batch.meat_options?.name)}</h2><p>{formatDate(batch.production_date)} · {formatQuantity(batch.quantity_produced)} {t('boxes')}</p></div>
        <button type="button" className="icon-button" aria-label={t('Close')} onClick={onClose} disabled={saving}><X size={18} /></button>
      </header>
      {error && <div className="notice notice-error" role="alert"><span>{error}</span></div>}
      {!canChange && !canRemove && <p className="field-help">{t('This entry can no longer be changed from here.')}</p>}
      {(canChange || canRemove) && !removing && <form className="data-form batch-dialog-form" onSubmit={submit}>
        <div className="field-group"><span className="field-label" id="batch-menu-label">{t('Menu')}</span><MenuPicker items={menuChoices} value={menuId} disabled={!canChange || saving} labelledBy="batch-menu-label" onChange={setMenuId} /></div>
        <div className="field-group"><span className="field-label" id="batch-meat-label">{t('Meat option')}</span>
          {meatOptions.length <= 5 ? <SegmentedChoice options={meatOptions} value={meatId} disabled={!canChange || saving} labelledBy="batch-meat-label" onChange={setMeatId} /> : <select aria-labelledby="batch-meat-label" value={meatId} disabled={!canChange || saving} onChange={(event) => setMeatId(event.target.value)}>{meatOptions.map((meat) => <option key={meat.id} value={meat.id}>{meat.name}</option>)}</select>}
        </div>
        <label>{t('Boxes prepared')}<input required type="number" min="1" step="1" inputMode="numeric" value={quantity} disabled={!canChange || saving} onChange={(event) => setQuantity(event.target.value)} /></label>
        <p className="field-help">{t('Changes work only while nothing has been sold, wasted or counted from this batch and its day is still open.')}</p>
        {canWaste && <Link className="button button-quiet batch-dialog-waste" to={`/waste?batch=${batch.id}`}>{t('Record waste from this batch')}</Link>}
        <div className="batch-dialog-actions">
          {canRemove && <button type="button" className="button button-danger-quiet" disabled={saving} onClick={() => setRemoving(true)}><Trash2 size={16} />{t('Remove this batch')}</button>}
          <button className="button button-primary" disabled={!canChange || saving || !changed || !validAmount || !menuId || !meatId}>{saving ? t('Saving…') : t('Save changes')}</button>
        </div>
      </form>}
      {removing && <div className="batch-dialog-remove">
        <p>{t('Its')} {formatQuantity(batch.quantity_produced)} {t('boxes are removed from stock and the removal is saved in the activity log. This cannot be undone.')}</p>
        {needsReason && <label className="data-form">{t('Why is this batch wrong?')}<textarea rows={2} required minLength={3} maxLength={500} value={reason} disabled={saving} placeholder={t('For example: test entry, wrong menu, entered twice')} onChange={(event) => setReason(event.target.value)} /></label>}
        <div className="batch-dialog-actions">
          <button type="button" className="button button-quiet" disabled={saving} onClick={() => setRemoving(false)}>{t('Back')}</button>
          <button type="button" className="button button-danger" disabled={saving || (needsReason && reason.trim().length < 3)} onClick={() => onRemove(reason.trim())}><Trash2 size={16} />{saving ? t('Removing…') : t('Remove batch')}</button>
        </div>
      </div>}
    </section>
  </div>;
}
