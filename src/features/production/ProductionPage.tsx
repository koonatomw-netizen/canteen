import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react';
import { Archive, ArrowRight, CalendarDays, Copy, Minus, PackagePlus, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { addCalendarDays, advanceIfStillCurrentDate } from '../../lib/dates';
import { useBusinessDate } from '../../lib/useBusinessDate';
import { formatDate, formatFoodVariant, formatQuantity } from '../../lib/format';
import { requireSupabase } from '../../lib/supabase';
import { readAll } from '../../lib/pagination';
import { MenuPicker, SegmentedChoice } from '../../components/MenuPicker';
import { RECENT_MENU_DAYS, recentMenuIds } from '../../lib/recentMenus';
import { summarizeToday, type TodayBatchRow } from '../../lib/todaySummary';
import { lastQuantityFor } from '../../lib/lastQuantity';
import { mealOf } from '../../lib/meal';
import { productionHint, type HintAmount, type HintProduction } from '../../lib/productionHint';
import { EmptyState, LoadingState, Notice } from '../../components/Feedback';
import { WorkPageHeading } from '../../components/PageTitle';
import { DraftStatus } from '../../components/DraftStatus';
import { useLocalDraft } from '../../lib/localDrafts';
import { useAuth } from '../auth/AuthContext';
import { isReadOnlyDemo } from '../auth/permissions';
import { useI18n } from '../../lib/i18n';
import { MenuItemsPage } from '../menus/MenuItemsPage';
import { DuplicateProductionDialog } from './DuplicateProductionDialog';

interface MenuItem { id: string; name: string; default_shelf_life_days: number; }
interface MeatOption { id: string; name: string; }
interface Batch { id: string; menu_id: string | null; meat_option_id: string | null; menu_name_snapshot: string; production_date: string; created_at: string; quantity_produced: number; expiry_date: string; notes: string | null; meat_options: { name: string } | null; }
interface ProductionDraft { menuId: string; meatOptionId: string; productionDate: string; quantity: string; expiryDate: string; notes: string; }
interface ProductionPreference { menuId: string; meatOptionId: string; }
interface PendingDuplicateBatch {
  foodName: string;
  productionDate: string;
  batch: { menu_id: string; meat_option_id: string; production_date: string; quantity_produced: number; expiry_date: string; notes: string | null };
}

function isProductionDraft(value: unknown): value is ProductionDraft {
  if (!value || typeof value !== 'object') return false;
  const draft = value as Record<string, unknown>;
  return ['menuId', 'meatOptionId', 'productionDate', 'quantity', 'expiryDate', 'notes'].every((key) => typeof draft[key] === 'string');
}

function readPreference(key: string): ProductionPreference | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? 'null') as unknown;
    if (value && typeof value === 'object' && typeof (value as Record<string, unknown>).menuId === 'string' && typeof (value as Record<string, unknown>).meatOptionId === 'string') return value as ProductionPreference;
  } catch { /* Recent selections are optional. */ }
  return null;
}

export function ProductionPage({ embedded = false }: { embedded?: boolean }) {
  const [searchParams] = useSearchParams();
  const requestedMenuId = searchParams.get('menu');
  const { member } = useAuth();
  const { t } = useI18n();
  const canEdit = member?.role === 'admin' || member?.role === 'front';
  const showWriteControls = canEdit || isReadOnlyDemo(member?.role);
  const isAdmin = member?.role === 'admin';
  const canArchiveBatch = isAdmin || member?.role === 'front';
  const showArchiveControls = canArchiveBatch || isReadOnlyDemo(member?.role);
  const today = useBusinessDate();
  const [menus, setMenus] = useState<MenuItem[]>([]);
  const [meatOptions, setMeatOptions] = useState<MeatOption[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [menuId, setMenuId] = useState(requestedMenuId ?? '');
  const [meatOptionId, setMeatOptionId] = useState('');
  const [recentMenuIdList, setRecentMenuIdList] = useState<string[]>([]);
  const [weekBatches, setWeekBatches] = useState<TodayBatchRow[]>([]);
  // Last 4 weeks of production, sales (from closings) and waste, so the form can say what usually sells.
  const [hintData, setHintData] = useState<{ production: HintProduction[]; sold: HintAmount[]; waste: HintAmount[] } | null>(null);
  const [productionDate, setProductionDate] = useState(today);
  const [quantity, setQuantity] = useState('');
  const [expiryDate, setExpiryDate] = useState(today);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const copyingRef = useRef(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showMenuDialog, setShowMenuDialog] = useState(false);
  const [archiveBatchId, setArchiveBatchId] = useState<string | null>(null);
  const [archiveReason, setArchiveReason] = useState('');
  const [editBatchId, setEditBatchId] = useState<string | null>(null);
  const [editMeatId, setEditMeatId] = useState('');
  const [editQuantity, setEditQuantity] = useState('');
  const [duplicatePrompt, setDuplicatePrompt] = useState<PendingDuplicateBatch | null>(null);
  const [selectingBatches, setSelectingBatches] = useState(false);
  const [showAllBatches, setShowAllBatches] = useState(false);
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const previousToday = useRef(today);
  const preferenceKey = `canteen.production-selection:${member?.user_id ?? 'local'}`;
  const draftKey = `canteen.draft.production:${member?.user_id ?? 'local'}`;
  const draftValue = { menuId, meatOptionId, productionDate, quantity, expiryDate, notes };
  const todayBatchIds = batches.filter((batch) => batch.production_date === today).map((batch) => batch.id);
  const allTodayBatchesSelected = todayBatchIds.length > 0 && todayBatchIds.every((id) => selectedBatchIds.includes(id));
  const { status: draftStatus, clearDraft } = useLocalDraft<ProductionDraft>(draftKey, draftValue, (stored) => {
    if (!isProductionDraft(stored)) return;
    setMenuId(requestedMenuId ?? stored.menuId); setMeatOptionId(stored.meatOptionId); setProductionDate(stored.productionDate);
    setQuantity(stored.quantity); setExpiryDate(stored.expiryDate); setNotes(stored.notes);
  }, (value) => Boolean(value.quantity.trim() || value.notes.trim()));

  async function load() {
    setBusy(true);
    const db = requireSupabase();
    const [menuResult, meatResult, batchResult, recentResult] = await Promise.all([
      db.from('menu_items').select('id, name, default_shelf_life_days').eq('active', true).is('deleted_at', null).order('name'),
      db.from('meat_options').select('id, name').eq('active', true).order('name'),
      db.from('production_batches').select('id, menu_id, meat_option_id, menu_name_snapshot, production_date, created_at, quantity_produced, expiry_date, notes, meat_options(name)').is('deleted_at', null).order('production_date', { ascending: false }).limit(30),
      // Separate from the 30-row history above, which can span fewer than 7 days.
      readAll<TodayBatchRow>((from, to) => db.from('production_batches').select('id, menu_id, meat_option_id, menu_name_snapshot, production_date, quantity_produced, created_at, meat_options(name)').is('deleted_at', null).gte('production_date', addCalendarDays(today, -(RECENT_MENU_DAYS - 1))).lte('production_date', today).order('id').range(from, to)),
    ]);
    if (menuResult.error || meatResult.error || batchResult.error) setError(menuResult.error?.message ?? meatResult.error?.message ?? batchResult.error?.message ?? 'Could not load production.');
    const availableMenus = (menuResult.data ?? []) as MenuItem[];
    const availableMeats = (meatResult.data ?? []) as MeatOption[];
    void loadHintData(db);
    const preference = readPreference(preferenceKey);
    setMenus(availableMenus);
    setMeatOptions(availableMeats);
    setBatches((batchResult.data ?? []) as unknown as Batch[]);
    setRecentMenuIdList(recentResult.error ? [] : recentMenuIds(recentResult.data, today));
    setWeekBatches(recentResult.error ? [] : (recentResult.data as unknown as TodayBatchRow[]));
    setMenuId((current) => availableMenus.some((menu) => menu.id === current) ? current : availableMenus.find((menu) => menu.id === preference?.menuId)?.id || (availableMenus.length === 1 ? availableMenus[0]!.id : ''));
    setMeatOptionId((current) => availableMeats.some((meat) => meat.id === current) ? current : availableMeats.find((meat) => meat.id === preference?.meatOptionId)?.id || (availableMeats.length === 1 ? availableMeats[0]!.id : ''));
    setBusy(false);
  }

  type FoodRef = { menu_id: string | null; meat_option_id: string | null };
  async function loadHintData(db: ReturnType<typeof requireSupabase>) {
    const since = addCalendarDays(today, -28);
    const [made, closings, wasted] = await Promise.all([
      readAll<FoodRef & { production_date: string; quantity_produced: number }>((from, to) => db.from('production_batches').select('menu_id, meat_option_id, production_date, quantity_produced').gte('production_date', since).lte('production_date', today).is('deleted_at', null).order('id').range(from, to)),
      readAll<{ closing_batch_counts: { calculated_sold_quantity: number; production_batches: FoodRef | null }[] }>((from, to) => db.from('daily_closings').select('id, closing_batch_counts(calculated_sold_quantity, production_batches(menu_id, meat_option_id))').eq('status', 'closed').gte('business_date', since).lte('business_date', today).order('id').range(from, to)),
      readAll<{ quantity: number; production_batches: FoodRef | null }>((from, to) => db.from('waste_records').select('quantity, production_batches(menu_id, meat_option_id)').gte('waste_date', since).lte('waste_date', today).is('deleted_at', null).order('id').range(from, to)),
    ]);
    // The hint is a bonus: if any read fails (for example a role without access), just show none.
    if (made.error || closings.error || wasted.error) { setHintData(null); return; }
    setHintData({
      production: made.data.map((row) => ({ menuId: row.menu_id, meatId: row.meat_option_id, date: row.production_date, quantity: Number(row.quantity_produced) })),
      sold: closings.data.flatMap((day) => day.closing_batch_counts).map((row) => ({ menuId: row.production_batches?.menu_id ?? null, meatId: row.production_batches?.meat_option_id ?? null, quantity: Number(row.calculated_sold_quantity) })),
      waste: wasted.data.map((row) => ({ menuId: row.production_batches?.menu_id ?? null, meatId: row.production_batches?.meat_option_id ?? null, quantity: Number(row.quantity) })),
    });
  }

  const todaySummary = summarizeToday(weekBatches, today);
  const hint = menuId && meatOptionId && hintData ? productionHint(hintData, menuId, meatOptionId) : null;
  const lastQuantity = menuId && meatOptionId ? lastQuantityFor(weekBatches, menuId, meatOptionId) : null;
  const suggestedQuantity = useRef<string | null>(null);
  const justSaved = useRef(false);
  const previousSelection = useRef('');
  // Suggest the last quantity for this menu and meat, but never overwrite what staff typed,
  // and leave the field empty right after saving (the saved batch becomes the new "last").
  useEffect(() => {
    const selection = `${menuId}|${meatOptionId}`;
    if (previousSelection.current !== selection) { previousSelection.current = selection; justSaved.current = false; }
    if (justSaved.current || !canEdit || !menuId || !meatOptionId) return;
    const suggestion = lastQuantity === null ? '' : String(lastQuantity);
    if (quantity === '' || quantity === suggestedQuantity.current) { suggestedQuantity.current = suggestion || null; setQuantity(suggestion); }
  }, [menuId, meatOptionId, lastQuantity]);
  const HISTORY_PREVIEW = 8;
const TODAY_MENU_LIMIT = 10;
  const recentMenus = recentMenuIdList.map((id) => menus.find((menu) => menu.id === id)).filter((menu): menu is MenuItem => Boolean(menu));

  useEffect(() => { void load(); }, [today]);
  useEffect(() => {
    if (previousToday.current === today) return;
    const previousDate = previousToday.current;
    previousToday.current = today;
    const hasUnsavedWork = Boolean(quantity.trim() || notes.trim());
    setProductionDate((current) => advanceIfStillCurrentDate(current, previousDate, today, hasUnsavedWork));
  }, [today, quantity, notes]);
  useEffect(() => {
    const menu = menus.find((item) => item.id === menuId);
    if (menu) setExpiryDate(addCalendarDays(productionDate, menu.default_shelf_life_days));
  }, [menus, menuId, productionDate]);

  async function addBatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit) return;
    setError(''); setSuccess(''); setSaving(true);
    try {
      const db = requireSupabase();
      const { data: duplicate, error: duplicateError } = await db.from('production_batches')
        .select('id').eq('menu_id', menuId).eq('meat_option_id', meatOptionId)
        .eq('production_date', productionDate).is('deleted_at', null).limit(1).maybeSingle();
      if (duplicateError) { setError(duplicateError.message); return; }
      if (duplicate) {
        const menuName = menus.find((menu) => menu.id === menuId)?.name ?? '';
        const meatName = meatOptions.find((meat) => meat.id === meatOptionId)?.name;
        const foodName = formatFoodVariant(menuName, meatName);
        setDuplicatePrompt({
          foodName,
          productionDate,
          batch: { menu_id: menuId, meat_option_id: meatOptionId, production_date: productionDate, quantity_produced: Number(quantity), expiry_date: expiryDate, notes: notes.trim() || null },
        });
        return;
      }
      const { error: saveError } = await db.from('production_batches').insert({
        menu_id: menuId, meat_option_id: meatOptionId, production_date: productionDate, quantity_produced: Number(quantity), expiry_date: expiryDate, notes: notes.trim() || null,
      });
      if (saveError) setError(saveError.message);
      else { setSuccess(t('Production batch recorded.')); justSaved.current = true; setQuantity(''); setNotes(''); clearDraft(); await load(); }
    } catch { setError(t('Could not check or save production. Check the connection and try again.')); }
    finally { setSaving(false); }
  }

  async function confirmDuplicateBatch() {
    if (!duplicatePrompt || saving) return;
    setError(''); setSuccess(''); setSaving(true);
    try {
      const { error: saveError } = await requireSupabase().from('production_batches').insert(duplicatePrompt.batch);
      if (saveError) { setError(t(saveError.message)); setDuplicatePrompt(null); return; }
      setDuplicatePrompt(null); setSuccess(t('Production batch recorded.')); justSaved.current = true; setQuantity(''); setNotes(''); clearDraft(); await load();
    } catch { setError(t('Could not save the production batch. Check the connection and try again.')); setDuplicatePrompt(null); }
    finally { setSaving(false); }
  }

  function startEditBatch(batch: Batch) {
    setError(''); setSuccess(''); setArchiveBatchId(null);
    setEditBatchId(batch.id); setEditMeatId(batch.meat_option_id ?? ''); setEditQuantity(String(batch.quantity_produced));
  }

  async function saveBatchCorrection(batch: Batch) {
    if (!canEdit || saving) return;
    const nextQuantity = Number(editQuantity);
    if (!editMeatId) { setError(t('Choose a meat option.')); return; }
    if (!Number.isInteger(nextQuantity) || nextQuantity < 1) { setError(t('Enter a whole number of boxes of 1 or more.')); return; }
    if (editMeatId === batch.meat_option_id && nextQuantity === batch.quantity_produced) { setEditBatchId(null); return; }
    const foodName = formatFoodVariant(batch.menu_name_snapshot, batch.meat_options?.name);
    if (!window.confirm(`${t('Correct')} ${foodName} (${formatDate(batch.production_date)})? ${t('Stock will be changed to match, and the change is saved in the activity log.')}`)) return;
    setError(''); setSuccess(''); setSaving(true);
    try {
      const { error: correctError } = await requireSupabase().rpc('correct_production_batch', { p_batch_id: batch.id, p_meat_option_id: editMeatId, p_quantity_produced: nextQuantity });
      if (correctError) setError(t(correctError.message));
      else { setSuccess(t('Production entry corrected.')); setEditBatchId(null); await load(); }
    } catch { setError(t('Could not correct this production entry. Check the connection and try again.')); }
    finally { setSaving(false); }
  }

  async function archiveBatch(batch: Batch) {
    if (!canArchiveBatch || saving) return;
    const isFront = member?.role === 'front';
    if (isFront && batch.production_date !== today) return;
    const reason = isFront ? 'Front removed an incorrect production entry' : archiveReason.trim();
    if (!isFront && reason.length < 3) { setError(t('Add a reason before archiving this batch.')); return; }
    const foodName = formatFoodVariant(batch.menu_name_snapshot, batch.meat_options?.name);
    const confirmMessage = isFront
      ? `${t('Remove')} ${foodName} (${formatDate(batch.production_date)}, ${formatQuantity(batch.quantity_produced)} ${t('boxes')})? ${t('This entry will be removed from today’s stock and saved in the activity log.')}`
      : `${t('Archive')} ${foodName} (${formatDate(batch.production_date)}, ${formatQuantity(batch.quantity_produced)} ${t('boxes')})? ${t('This cannot be undone; record the production again if needed.')}`;
    if (!window.confirm(confirmMessage)) return;
    setError(''); setSuccess(''); setSaving(true);
    try {
      const { error: archiveError } = await requireSupabase().rpc('archive_production_batch', { p_batch_id: batch.id, p_reason: reason });
      if (archiveError) setError(t(archiveError.message));
      else {
        setSuccess(t(isFront ? 'Incorrect production entry removed.' : 'Batch archived. Its boxes were removed from stock and the reason is in the activity log.'));
        setSelectedBatchIds((current) => current.filter((id) => id !== batch.id));
        setArchiveBatchId(null); setArchiveReason(''); await load();
      }
    } catch { setError(t('Could not remove this production entry. Check the connection and try again.')); }
    finally { setSaving(false); }
  }

  async function archiveSelectedBatches() {
    if (member?.role !== 'front' || saving || selectedBatchIds.length === 0) return;
    const selected = batches.filter((batch) => selectedBatchIds.includes(batch.id) && batch.production_date === today);
    if (selected.length !== selectedBatchIds.length) {
      setError(t('Selection changed. Refresh the list and select the batches again.'));
      setSelectedBatchIds([]);
      return;
    }
    const confirmMessage = `${t('Remove selected production entries?')} (${selected.length}) ${t('This removes them from today’s stock and keeps an activity record. This cannot be undone.')}`;
    if (!window.confirm(confirmMessage)) return;
    setError(''); setSuccess(''); setSaving(true);
    try {
      const { data, error: archiveError } = await requireSupabase().rpc('archive_production_batches', {
        p_batch_ids: selected.map((batch) => batch.id),
      });
      if (archiveError) setError(archiveError.code === 'PGRST202' ? t('Multiple production removal is not ready yet. The database update is required.') : t(archiveError.message));
      else {
        const removedCount = Number(data ?? selected.length);
        setSuccess(`${t('Removed selected production entries.')}: ${removedCount}`);
        setSelectedBatchIds([]); setSelectingBatches(false); await load();
      }
    } catch { setError(t('Could not remove the selected production entries. Check the connection and try again.')); }
    finally { setSaving(false); }
  }

  function toggleBatchSelection(batchId: string) {
    setSelectedBatchIds((current) => current.includes(batchId) ? current.filter((id) => id !== batchId) : [...current, batchId]);
  }

  function rememberSelection(nextMenuId: string, nextMeatOptionId: string) {
    try { window.localStorage.setItem(preferenceKey, JSON.stringify({ menuId: nextMenuId, meatOptionId: nextMeatOptionId })); } catch { /* Remembering selections is optional. */ }
  }

  async function copyYesterday() {
    // A ref, not state, so a fast double tap cannot start a second copy before re-render.
    if (!canEdit || copyingRef.current) return;
    copyingRef.current = true; setSaving(true);
    try {
      const db = requireSupabase();
      const yesterday = addCalendarDays(productionDate, -1);
      setError(''); setSuccess('');
      const [yesterdayResult, targetDayResult] = await Promise.all([
        db.from('production_batches').select('menu_id, meat_option_id, quantity_produced').eq('production_date', yesterday).is('deleted_at', null),
        db.from('production_batches').select('menu_id, meat_option_id').eq('production_date', productionDate).is('deleted_at', null),
      ]);
      const fetchError = yesterdayResult.error ?? targetDayResult.error;
      if (fetchError) { setError(fetchError.message); return; }
      const copied = (yesterdayResult.data ?? []).filter((row) => row.meat_option_id && menus.some((menu) => menu.id === row.menu_id) && meatOptions.some((meat) => meat.id === row.meat_option_id));
      if (copied.length === 0) { setError(`${t('No production was recorded on')} ${formatDate(yesterday)}.`); return; }
      const alreadyRecorded = new Set((targetDayResult.data ?? []).map((row) => `${row.menu_id}:${row.meat_option_id}`));
      const repeated = copied.filter((row) => alreadyRecorded.has(`${row.menu_id}:${row.meat_option_id}`)).length;
      if (repeated > 0 && !window.confirm(`${repeated} ${t(repeated === 1 ? 'menu row' : 'menu rows')} ${t('already has production on')} ${formatDate(productionDate)}. ${t('Copy yesterday again and add more batches?')}`)) return;
      const { error: saveError } = await db.from('production_batches').insert(copied.map((row) => {
        const menu = menus.find((item) => item.id === row.menu_id)!;
        return { menu_id: row.menu_id, meat_option_id: row.meat_option_id!, production_date: productionDate, quantity_produced: row.quantity_produced, expiry_date: addCalendarDays(productionDate, menu.default_shelf_life_days) };
      }));
      if (saveError) setError(saveError.message);
      else { setSuccess(`${t('Copied')} ${copied.length} ${t(copied.length === 1 ? 'menu row' : 'menu rows')} ${t('into new batches for')} ${formatDate(productionDate)}.`); await load(); }
    } finally {
      copyingRef.current = false; setSaving(false);
    }
  }

  return <>
    {!embedded && <WorkPageHeading title="Production" note={canEdit ? undefined : isReadOnlyDemo(member?.role) ? 'View-only demo: changes are disabled.' : 'Review production batches. This account cannot change records.'} />}
    {error && <Notice>{error}</Notice>}{success && <Notice tone="success">{success}</Notice>}
    <DuplicateProductionDialog open={Boolean(duplicatePrompt)} foodName={duplicatePrompt?.foodName ?? ''} productionDate={duplicatePrompt?.productionDate ?? ''} saving={saving} onConfirm={() => void confirmDuplicateBatch()} onDismiss={() => { if (!saving) setDuplicatePrompt(null); }} />
    <div className="workflow-grid production-grid">
      {showWriteControls && <section className="panel workflow-form-panel"><div className="panel-head"><div><span className="eyebrow">{t('NEW BATCH')}</span><h2>{t('What did you make?')}</h2></div><div className="production-panel-actions"><span className="form-panel-icon"><PackagePlus size={20} /></span>{embedded && <button type="button" className="button button-quiet button-small" onClick={() => setShowMenuDialog(true)}><Plus size={15} />{t('Add a menu')}</button>}</div></div>
        {menus.length === 0 && !busy ? <EmptyState title="Add a menu first" detail="Create a menu here, then record production." /> : meatOptions.length === 0 && !busy ? <EmptyState title="Add a meat option first" detail="Add a shared option such as beef, chicken, pork, or vegan in Manage." /> : <form className="data-form" onSubmit={addBatch}>
          <div className="production-choice">
            <div className="field-group"><span className="field-label" id="production-menu-label">{t('Menu')}</span>
              <MenuPicker items={menus} value={menuId} disabled={!canEdit} labelledBy="production-menu-label" onAdd={() => setShowMenuDialog(true)} onChange={(next) => { setMenuId(next); rememberSelection(next, meatOptionId); }} />
              {canEdit && recentMenus.length > 0 && <div className="recent-menus" role="group" aria-label={t('Made in the last 7 days')}><span className="recent-menus-label">{t('Made in the last 7 days')}</span><div className="recent-menus-list">{recentMenus.map((menu) => <button key={menu.id} type="button" className="recent-menu-chip" aria-pressed={menu.id === menuId} onClick={() => { setMenuId(menu.id); rememberSelection(menu.id, meatOptionId); }}>{menu.name}</button>)}</div></div>}
            </div>
            <div className="field-group"><span className="field-label" id="production-meat-label">{t('Meat option')}</span>
              {meatOptions.length <= 5 ? <SegmentedChoice options={meatOptions} value={meatOptionId} disabled={!canEdit} labelledBy="production-meat-label" onChange={(next) => { setMeatOptionId(next); rememberSelection(menuId, next); }} /> : <select aria-labelledby="production-meat-label" required value={meatOptionId} disabled={!canEdit} onChange={(event) => { const next = event.target.value; setMeatOptionId(next); rememberSelection(menuId, next); }}><option value="">{t('Choose')}</option>{meatOptions.map((meat) => <option key={meat.id} value={meat.id}>{meat.name}</option>)}</select>}
            </div>
          </div>
          <div className="form-two-cols"><div className="field-group"><span className="field-label" id="production-quantity-label">{t('Boxes prepared')}</span><div className="qty-stepper"><button type="button" className="qty-step" aria-label={t('Decrease boxes')} disabled={!canEdit || (Number(quantity) || 0) <= 1} onClick={() => setQuantity(String(Math.max(1, (Number(quantity) || 0) - 1)))}><Minus size={20} /></button><input aria-labelledby="production-quantity-label" required type="number" min="1" step="1" inputMode="numeric" placeholder={t('e.g. 20')} value={quantity} disabled={!canEdit} onChange={(event) => setQuantity(event.target.value)} /><button type="button" className="qty-step" aria-label={t('Increase boxes')} disabled={!canEdit} onClick={() => setQuantity(String((Number(quantity) || 0) + 1))}><Plus size={20} /></button></div>{lastQuantity !== null && <small className="field-help">{t('Last made')}: {formatQuantity(lastQuantity)} {t('boxes')}</small>}{hint && <small className="field-help production-hint-line">{t('Last 4 weeks, each time made')}: {hint.avgMade} {t('made')} · {hint.avgSold} {t('sold')}{hint.wastePercent === null ? '' : ` · ${hint.wastePercent}% ${t('wasted')}`}. {t('Suggested')}: <button type="button" className="link-button" disabled={!canEdit} onClick={() => setQuantity(String(hint.suggested))}>{hint.suggested} {t('boxes')}</button></small>}{hint && Number(quantity) > hint.comfortableMax && <small className="field-error" role="status">{t('More than recent sales support. Most of this could be wasted.')}</small>}</div><label>{t('Made on')}<span className="input-icon-wrap"><input required type="date" value={productionDate} disabled={!canEdit} onChange={(event) => setProductionDate(event.target.value)} /><CalendarDays size={16} /></span></label><label title={t('Suggested from this menu’s shelf life. Change it if this batch needs a different date.')}>{t('Best before')}<input required type="date" min={productionDate} value={expiryDate} disabled={!canEdit} onChange={(event) => setExpiryDate(event.target.value)} /></label></div>
          <label>{t('Note')} <span className="optional-label">{t('OPTIONAL')}</span><textarea rows={1} placeholder={t('Anything the next shift should know?')} value={notes} disabled={!canEdit} onChange={(event) => setNotes(event.target.value)} /></label>
          {canEdit && <DraftStatus status={draftStatus} />}
          {canEdit && (!menuId || !meatOptionId) && <p className="field-help production-hint">{t('Choose a menu and a meat option.')}</p>}
          <div className="form-buttons"><button className="button button-primary" disabled={!canEdit || saving || !menuId || !meatOptionId}><Plus size={17} /> {saving ? t('Saving batch…') : t('Record production')}</button><button type="button" className="button button-quiet" onClick={() => void copyYesterday()} disabled={!canEdit || saving || !menus.length || !meatOptions.length}><Copy size={16} /> {t('Copy yesterday')}</button></div>
          <p className="form-footnote"><span /> {t('Quantities are checked against stock before any future deduction.')}</p>
        </form>}
      </section>}
      {showWriteControls && <section className="panel today-panel" aria-labelledby="today-panel-title"><div className="panel-head"><div><span className="eyebrow">{t('TODAY')}</span><h2 id="today-panel-title">{t('Made today')}</h2></div>{todaySummary.batchCount > 0 && <span className="today-total">{formatQuantity(todaySummary.totalBoxes)} {t('boxes')} · {todaySummary.batchCount} {t(todaySummary.batchCount === 1 ? 'batch' : 'batches')}</span>}</div>
        {busy ? <LoadingState label="Loading batches…" /> : todaySummary.menus.length === 0 ? <p className="today-empty">{t('Nothing recorded yet today. Each batch you record appears here.')}</p> : <ul className="today-list">{todaySummary.menus.slice(0, TODAY_MENU_LIMIT).map((menu) => <li key={menu.key} className="today-item"><div className="today-item-head"><strong>{menu.name}</strong><span className="today-boxes">{formatQuantity(menu.boxes)} {t('boxes')}</span></div>{menu.meats.some((meat) => meat.name) && <p className="today-meats">{menu.meats.filter((meat) => meat.name).map((meat) => `${meat.name} ${formatQuantity(meat.boxes)}`).join(' · ')}</p>}</li>)}</ul>}
        {todaySummary.menus.length > TODAY_MENU_LIMIT && <p className="today-more">+ {todaySummary.menus.length - TODAY_MENU_LIMIT} {t('more menus. See Recent batches below.')}</p>}
      </section>}
      <section className="panel production-history"><div className="panel-head"><div><span className="eyebrow">{t('YOUR DAILY RECORD')}</span><h2>{t('Recent batches')}</h2></div><div className="production-history-actions"><span className="count-chip">{batches.length} {t('BATCHES')}</span>{member?.role === 'front' && todayBatchIds.length > 0 && (selectingBatches ? <div className="production-bulk-actions"><button type="button" className="button button-quiet button-small" disabled={saving} onClick={() => setSelectedBatchIds(allTodayBatchesSelected ? [] : todayBatchIds)}>{t(allTodayBatchesSelected ? 'Clear selection' : 'Select all shown today')}</button><button type="button" className="button button-small production-bulk-remove" disabled={saving || selectedBatchIds.length === 0} onClick={() => void archiveSelectedBatches()}><Trash2 size={14} />{t('Remove selected')} ({selectedBatchIds.length})</button><button type="button" className="icon-button" title={t('Close selection')} aria-label={t('Close selection')} disabled={saving} onClick={() => { setSelectingBatches(false); setSelectedBatchIds([]); }}><X size={15} /></button></div> : <button type="button" className="button button-quiet button-small" disabled={saving} onClick={() => setSelectingBatches(true)}>{t('Select multiple')}</button>)}</div></div>
        {selectingBatches && <p className="production-bulk-hint">{t('Select the visible batches made today to remove them together. The removal is all-or-nothing.')}</p>}
        {busy ? <LoadingState label="Loading batches…" /> : batches.length === 0 ? <EmptyState title={t('No batches recorded yet')} detail={t('Your production history will grow with every kitchen day.')} /> : <div className="batch-table-wrap"><table className="data-table data-table-stack"><thead><tr><th>{t('Food & batch')}</th><th>{t('Made')}</th><th>{t('Prepared')}</th><th>{t('Best before')}</th></tr></thead><tbody>{(showAllBatches ? batches : batches.slice(0, HISTORY_PREVIEW)).map((batch) => <Fragment key={batch.id}><tr><td>{selectingBatches && member?.role === 'front' && batch.production_date === today && <label className="production-batch-select"><input type="checkbox" checked={selectedBatchIds.includes(batch.id)} disabled={saving} onChange={() => toggleBatchSelection(batch.id)} /><span>{t('Select batch')}</span></label>}<strong>{formatFoodVariant(batch.menu_name_snapshot, batch.meat_options?.name)}</strong><small className="cell-subtle">{t(mealOf(batch.created_at) === 'lunch' ? 'Lunch' : 'Dinner')} · {t('Batch')} {batch.id.slice(0, 8).toUpperCase()}</small>{showArchiveControls && !selectingBatches && (isAdmin || batch.production_date === today) && archiveBatchId !== batch.id && <button type="button" className="batch-archive-link" disabled={!canArchiveBatch || saving} onClick={() => { setError(''); setSuccess(''); if (isAdmin) { setArchiveBatchId(batch.id); setArchiveReason(''); } else void archiveBatch(batch); }}>{isAdmin ? <Archive size={12} /> : <Trash2 size={12} />}{t(isAdmin ? 'Archive wrong entry' : 'Remove production entry')}</button>}{canEdit && !selectingBatches && (isAdmin || batch.production_date === today) && editBatchId !== batch.id && <button type="button" className="batch-archive-link" disabled={saving} onClick={() => startEditBatch(batch)}><Pencil size={12} />{t('Edit meat or quantity')}</button>}</td><td data-label={t('Made')}>{formatDate(batch.production_date)}</td><td data-label={t('Prepared')}><span className="quantity-cell">{formatQuantity(batch.quantity_produced)} {t('boxes')}</span></td><td data-label={t('Best before')}>{formatDate(batch.expiry_date)}</td></tr>
            {editBatchId === batch.id && <tr className="batch-archive-row"><td colSpan={4}><form className="reopen-reason-form batch-archive-form" onSubmit={(event) => { event.preventDefault(); void saveBatchCorrection(batch); }}>
              <p>{t('Fix the meat option or the number of boxes. This works only while nothing has been sold, wasted or counted from this batch and its day is still open.')}</p>
              <label>{t('Meat option')}<select required value={editMeatId} disabled={saving} onChange={(event) => setEditMeatId(event.target.value)}><option value="">{t('Choose')}</option>{meatOptions.map((meat) => <option key={meat.id} value={meat.id}>{meat.name}</option>)}</select></label>
              <label>{t('Boxes prepared')}<input required type="number" min="1" step="1" inputMode="numeric" value={editQuantity} disabled={saving} onChange={(event) => setEditQuantity(event.target.value)} /></label>
              <div className="reopen-reason-actions"><button type="button" className="button button-quiet" disabled={saving} onClick={() => setEditBatchId(null)}>{t('Cancel')}</button><button className="button button-primary" disabled={saving || !editMeatId || Number(editQuantity) < 1}><Pencil size={15} />{saving ? t('Saving…') : t('Save correction')}</button></div>
            </form></td></tr>}
            {archiveBatchId === batch.id && <tr className="batch-archive-row"><td colSpan={4}><form className="reopen-reason-form batch-archive-form" onSubmit={(event) => { event.preventDefault(); void archiveBatch(batch); }}>
              <p>{t('Use this only for a batch entered by mistake. Its')} {formatQuantity(batch.quantity_produced)} {t('boxes are removed from stock, and the reason is saved in the activity log.')}</p>
              <label>{t('Why is this batch wrong?')}<textarea rows={2} required minLength={3} maxLength={500} value={archiveReason} disabled={!isAdmin || saving} placeholder={t('For example: test entry, wrong menu, entered twice')} onChange={(event) => setArchiveReason(event.target.value)} /></label>
              <div className="reopen-reason-actions"><button type="button" className="button button-quiet" onClick={() => setArchiveBatchId(null)}>{t('Cancel')}</button><button className="button button-primary" disabled={!isAdmin || saving || archiveReason.trim().length < 3}><Archive size={15} />{saving ? t('Archiving…') : t('Archive batch')}</button></div>
            </form></td></tr>}</Fragment>)}</tbody></table>{batches.length > HISTORY_PREVIEW && <button type="button" className="button button-quiet history-toggle" onClick={() => setShowAllBatches((open) => !open)}>{showAllBatches ? t('Show fewer') : `${t('Show all')} ${batches.length}`}</button>}</div>}
      </section>
    </div>
    <section className="workflow-tip"><span className="tip-icon"><CalendarDays size={16} /></span><span><strong>{t('Carrying stock over?')}</strong> {t('Remaining stock carries over automatically. Record only newly prepared food; do not re-enter leftovers.')}</span><ArrowRight size={16} /></section>
    {showWriteControls && showMenuDialog && <MenuItemsPage dialog onClose={() => setShowMenuDialog(false)} onCreated={(menu) => {
      setMenus((current) => current.some((item) => item.id === menu.id) ? current : [...current, menu].sort((a, b) => a.name.localeCompare(b.name)));
      setMenuId(menu.id);
      setShowMenuDialog(false);
    }} />}
  </>;
}
