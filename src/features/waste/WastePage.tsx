import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, Archive, Minus, PackageOpen, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyState, LoadingState, Notice } from '../../components/Feedback';
import { WorkPageHeading } from '../../components/PageTitle';
import { MenuPicker, SegmentedChoice } from '../../components/MenuPicker';
import { PhotoAttachmentsPicker } from '../../components/PhotoAttachmentsPicker';
import { DraftStatus } from '../../components/DraftStatus';
import { formatBusinessDate, businessDateNow } from '../../lib/dates';
import { formatFoodVariant, formatQuantity } from '../../lib/format';
import { attachPrivatePhotos, signPrivatePhotos } from '../../lib/photoAttachments';
import { requireSupabase } from '../../lib/supabase';
import { readLocalDraft, useLocalDraft } from '../../lib/localDrafts';
import { useAuth } from '../auth/AuthContext';
import { isReadOnlyDemo } from '../auth/permissions';
import { useI18n } from '../../lib/i18n';
import { allocateFifo, getStockRecordMode, type FifoSlice, type StockRecordMode } from './workflow';
import { useUnclosedDays } from '../closing/useUnclosedDays';
import { daysBlockedByLaterWaste } from '../../lib/unclosedDays';

interface StockRow { id: string; menu_id: string | null; menu_name: string; production_date: string; expiry_date: string; quantity_remaining: number; created_at?: string | null; }
interface Reason { id: string; name: string; active: boolean; counts_as_waste?: boolean; }
interface BatchName { menu_name_snapshot: string; meat_options: { name: string } | null; production_date: string; }
interface WasteRow { id: string; quantity: number; reason: string; notes: string | null; waste_date: string; photo_url: string | null; deleted_at: string | null; stock_ledger_preserved_on_archive: boolean; archive_review_status: 'unverified' | 'verified_waste'; waste_record_photos?: { file_path: string }[]; photoUrls?: string[]; production_batches: BatchName | null; }
interface StockOutRow { id: string; quantity: number; reason: string; notes: string | null; removal_date: string; deleted_at: string | null; production_batches: BatchName | null; }

type RecordMode = StockRecordMode;
type CurrentDayStatus = 'open' | 'closed' | 'unknown';
interface WasteFormDraft { batchId: string; quantity: string; reason: string; notes: string; removalDate: string; }

const NO_MEAT = '__no-meat__';
interface StockMeat { id: string; name: string; rows: StockRow[]; }
interface StockMenu { key: string; name: string; earliestExpiry: string; meats: StockMeat[]; }

/** The stock view labels a batch "Menu · Meat"; split it so staff pick the menu, then the meat. */
function splitStockName(label: string): { menu: string; meat: string | null } {
  const index = label.lastIndexOf(' · ');
  return index < 0 ? { menu: label, meat: null } : { menu: label.slice(0, index), meat: label.slice(index + 3) };
}

function stockMenuKey(row: StockRow): string { return row.menu_id ?? `name:${splitStockName(row.menu_name).menu}`; }

/** Group batches that still have stock by menu, then meat. Batches stay oldest made date first. */
function groupStock(rows: StockRow[]): StockMenu[] {
  const menus = new Map<string, StockMenu>();
  for (const row of [...rows].sort((a, b) => a.production_date.localeCompare(b.production_date) || a.expiry_date.localeCompare(b.expiry_date))) {
    const { menu, meat } = splitStockName(row.menu_name);
    const key = stockMenuKey(row);
    const entry = menus.get(key) ?? { key, name: menu, earliestExpiry: row.expiry_date, meats: [] };
    const meatId = meat ?? NO_MEAT;
    const group = entry.meats.find((item) => item.id === meatId) ?? entry.meats[entry.meats.push({ id: meatId, name: meat ?? '', rows: [] }) - 1]!;
    group.rows.push(row);
    if (row.expiry_date < entry.earliestExpiry) entry.earliestExpiry = row.expiry_date;
    menus.set(key, entry);
  }
  return [...menus.values()];
}

/** After a save the chosen batch may be used up: stay on the same food, then on any food. */
function fallbackBatchId(available: StockRow[], last: { menuKey: string; meatId: string }): string {
  const menus = groupStock(available);
  const menu = menus.find((item) => item.key === last.menuKey);
  const meat = menu?.meats.find((item) => item.id === last.meatId) ?? menu?.meats[0];
  return (meat ?? menus[0]?.meats[0])?.rows[0]?.id ?? '';
}

async function readClosingSnapshot(businessDate: string): Promise<{ currentStatus: CurrentDayStatus; latestClosedDate: string | null; error: string }> {
  const db = requireSupabase();
  const [currentResult, latestResult] = await Promise.all([
    db.from('daily_closings').select('status, version').eq('business_date', businessDate).order('version', { ascending: false }).limit(1).maybeSingle(),
    db.from('daily_closings').select('business_date').eq('status', 'closed').order('business_date', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const error = currentResult.error?.message ?? latestResult.error?.message ?? '';
  return {
    currentStatus: error ? 'unknown' : currentResult.data?.status === 'closed' ? 'closed' : 'open',
    latestClosedDate: latestResult.data?.business_date ?? null,
    error,
  };
}

function isWasteFormDraft(value: unknown): value is WasteFormDraft {
  if (!value || typeof value !== 'object') return false;
  const draft = value as Record<string, unknown>;
  return ['batchId', 'quantity', 'reason', 'notes', 'removalDate'].every((key) => typeof draft[key] === 'string');
}

export function WastePage({ embedded = false }: { embedded?: boolean }) {
  const { member } = useAuth();
  const { t } = useI18n();
  const canEdit = member?.role === 'admin' || member?.role === 'front';
  const isAuditor = isReadOnlyDemo(member?.role);
  const showWriteControls = canEdit || isAuditor;
  const { overdue } = useUnclosedDays(canEdit);
  const [orderWarning, setOrderWarning] = useState<{ days: string[]; ids: string[] | null } | null>(null);
  const [confirmExpiredAll, setConfirmExpiredAll] = useState(false);
  const [params] = useSearchParams();
  const [historyMode, setHistoryMode] = useState<RecordMode>('waste');
  const [currentBusinessDate, setCurrentBusinessDate] = useState(businessDateNow());
  const [currentDayStatus, setCurrentDayStatus] = useState<CurrentDayStatus>('unknown');
  const [stock, setStock] = useState<StockRow[]>([]);
  const [waste, setWaste] = useState<WasteRow[]>([]);
  const [stockOuts, setStockOuts] = useState<StockOutRow[]>([]);
  const [wasteReasons, setWasteReasons] = useState<Reason[]>([]);
  const [stockOutReasons, setStockOutReasons] = useState<Reason[]>([]);
  const [latestClosedDate, setLatestClosedDate] = useState<string | null>(null);
  const [batchId, setBatchId] = useState(params.get('batch') ?? '');
  // A batch chosen on purpose (a link from Stock) is used first; picking another menu or meat clears it.
  const [pinnedBatchId, setPinnedBatchId] = useState(params.get('batch') ?? '');
  const lastSelection = useRef({ menuKey: '', meatId: '' });
  const savingRef = useRef(false);
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [removalDate, setRemovalDate] = useState(businessDateNow());
  const [photos, setPhotos] = useState<File[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [statusError, setStatusError] = useState('');
  const [success, setSuccess] = useState('');
  const mode: RecordMode = canEdit
    ? getStockRecordMode(currentDayStatus === 'closed' ? 'closed' : null)
    : historyMode;
  const draftKey = `canteen.draft.waste:${member?.user_id ?? 'local'}:${mode}`;
  const { status: draftStatus, clearDraft } = useLocalDraft<WasteFormDraft>(draftKey, { batchId, quantity, reason, notes, removalDate }, (stored) => {
    if (!isWasteFormDraft(stored) || stored.removalDate !== currentBusinessDate) return;
    if (!params.get('batch')) setBatchId(stored.batchId);
    setQuantity(stored.quantity); setReason(stored.reason); setNotes(stored.notes); setRemovalDate(stored.removalDate);
  }, (value) => Boolean(value.quantity.trim() || value.notes.trim()));

  async function load() {
    setBusy(true); setError(''); setStatusError('');
    const db = requireSupabase();
    const [stockResult, wasteResult, wasteReasonResult, stockOutReasonResult, stockOutResult, closingSnapshot] = await Promise.all([
      db.from('v_stock_by_batch').select('id, menu_id, menu_name, production_date, expiry_date, quantity_remaining, created_at').gt('quantity_remaining', 0).order('expiry_date'),
      db.from('waste_records').select('id, quantity, reason, notes, waste_date, photo_url, deleted_at, stock_ledger_preserved_on_archive, archive_review_status, production_batches(menu_name_snapshot, meat_options(name), production_date), waste_record_photos(file_path)').order('waste_date', { ascending: false }).limit(60),
      db.from('waste_reasons').select('id, name, active').eq('active', true).order('name'),
      db.from('stock_out_reasons').select('id, name, active, counts_as_waste').eq('active', true).order('name'),
      db.from('post_close_stock_outs').select('id, quantity, reason, notes, removal_date, deleted_at, production_batches(menu_name_snapshot, meat_options(name), production_date)').order('removal_date', { ascending: false }).limit(60),
      readClosingSnapshot(currentBusinessDate),
    ]);
    const firstError = [stockResult, wasteResult, wasteReasonResult, stockOutReasonResult, stockOutResult].find((result) => result.error)?.error;
    if (firstError) setError(firstError.message);
    setStatusError(closingSnapshot.error);
    const available = (stockResult.data ?? []) as StockRow[];
    const records = (wasteResult.data ?? []) as unknown as WasteRow[];
    const pathsByRecord = records.map((record) => [...new Set([...(record.waste_record_photos ?? []).map((photo) => photo.file_path), ...(record.photo_url ? [record.photo_url] : [])])]);
    const signedUrls = await signPrivatePhotos(db, pathsByRecord.flat());
    setStock(available);
    setWaste(records.map((record, index) => ({ ...record, photoUrls: pathsByRecord[index]!.map((path) => signedUrls[path]).filter(Boolean) })));
    setWasteReasons((wasteReasonResult.data ?? []) as Reason[]);
    setStockOutReasons((stockOutReasonResult.data ?? []) as Reason[]);
    setStockOuts((stockOutResult.data ?? []) as unknown as StockOutRow[]);
    setLatestClosedDate(closingSnapshot.latestClosedDate);
    setCurrentDayStatus(closingSnapshot.currentStatus);
    setRemovalDate((current) => closingSnapshot.latestClosedDate && current < closingSnapshot.latestClosedDate ? closingSnapshot.latestClosedDate : current);
    setBatchId((current) => available.some((row) => row.id === current) ? current : fallbackBatchId(available, lastSelection.current));
    setBusy(false);
  }
  useEffect(() => { void load(); }, [currentBusinessDate]);

  useEffect(() => {
    let active = true;
    const refreshDayStatus = async () => {
      if (document.visibilityState === 'hidden') return;
      const date = businessDateNow();
      setCurrentBusinessDate(date);
      const snapshot = await readClosingSnapshot(date);
      if (!active) return;
      setCurrentDayStatus(snapshot.currentStatus);
      setLatestClosedDate(snapshot.latestClosedDate);
      setStatusError(snapshot.error);
    };
    const onVisibilityChange = () => { if (!document.hidden) void refreshDayStatus(); };
    const timer = window.setInterval(() => { void refreshDayStatus(); }, 30_000);
    window.addEventListener('focus', refreshDayStatus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshDayStatus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const selectedBatch = stock.find((row) => row.id === batchId);
  const stockMenus = useMemo(() => groupStock(stock), [stock]);
  const selectedMenu = selectedBatch ? stockMenus.find((menu) => menu.key === stockMenuKey(selectedBatch)) : undefined;
  const selectedMeatId = selectedBatch ? (splitStockName(selectedBatch.menu_name).meat ?? NO_MEAT) : '';
  const selectedMeat = selectedMenu?.meats.find((meat) => meat.id === selectedMeatId);
  if (selectedMenu) lastSelection.current = { menuKey: selectedMenu.key, meatId: selectedMeatId };
  // Older batches may have no meat; keep them reachable when the same menu also has meat batches.
  const menuHasMeat = (selectedMenu?.meats ?? []).some((meat) => meat.id !== NO_MEAT);
  const meatChoices = menuHasMeat ? (selectedMenu?.meats ?? []).map((meat) => ({ id: meat.id, name: meat.id === NO_MEAT ? t('No meat') : meat.name })) : [];
  const expiringMenus = [...stockMenus].sort((a, b) => a.earliestExpiry.localeCompare(b.earliestExpiry) || a.name.localeCompare(b.name)).slice(0, 6);
  // Picking a menu or meat selects its oldest batch; saving takes boxes oldest first and moves on to newer batches when needed.
  function chooseMenu(key: string) {
    setPinnedBatchId('');
    const menu = stockMenus.find((item) => item.key === key);
    const meat = menu?.meats.find((item) => item.id === selectedMeatId) ?? menu?.meats[0];
    if (meat?.rows[0]) setBatchId(meat.rows[0].id);
  }
  function chooseMeat(meatId: string) {
    setPinnedBatchId('');
    const meat = selectedMenu?.meats.find((item) => item.id === meatId);
    if (meat?.rows[0]) setBatchId(meat.rows[0].id);
  }
  const requestedQuantity = Number(quantity);
  const selectedAvailability = (selectedMeat?.rows ?? []).reduce((sum, row) => sum + Number(row.quantity_remaining), 0);
  const quantityExceedsStock = quantity.trim() !== '' && Number.isFinite(requestedQuantity) && requestedQuantity > selectedAvailability;
  const activeReasons = mode === 'waste' ? wasteReasons : stockOutReasons;
  const selectedReasonIsOther = reason.trim().toLowerCase() === 'other';
  const reasonCountsAsWaste = mode === 'stock-out' && Boolean(activeReasons.find((item) => item.name === reason)?.counts_as_waste);
  const previousMode = useRef(mode);
  const previousBusinessDate = useRef(currentBusinessDate);

  useEffect(() => {
    if (previousBusinessDate.current === currentBusinessDate) return;
    previousBusinessDate.current = currentBusinessDate;
    setQuantity('');
    setNotes('');
    setPhotos([]);
    setRemovalDate(currentBusinessDate);
    setShowArchived(false);
  }, [currentBusinessDate]);

  useEffect(() => {
    if (previousMode.current === mode) return;
    previousMode.current = mode;
    setShowArchived(false);
    setPhotos([]);
    const savedDraft = readLocalDraft<unknown>(draftKey);
    if (isWasteFormDraft(savedDraft) && savedDraft.removalDate === currentBusinessDate) {
      if (!params.get('batch')) setBatchId(savedDraft.batchId);
      setQuantity(savedDraft.quantity);
      setReason(savedDraft.reason);
      setNotes(savedDraft.notes);
      setRemovalDate(savedDraft.removalDate);
      return;
    }
    setQuantity('');
    setNotes('');
    setReason(activeReasons[0]?.name ?? '');
  }, [mode, draftKey, currentBusinessDate, activeReasons, params]);

  useEffect(() => {
    if (activeReasons.length && !activeReasons.some((item) => item.name === reason)) setReason(activeReasons[0]!.name);
  }, [mode, activeReasons, reason]);

  useEffect(() => {
    if (currentDayStatus === 'closed') setRemovalDate(currentBusinessDate);
  }, [currentDayStatus, currentBusinessDate]);

  /** Re-read stock for the chosen menu and meat, then split the quantity over its batches, oldest first. */
  async function planFifo(db: ReturnType<typeof requireSupabase>): Promise<{ slices: FifoSlice[] } | { error: string }> {
    const pool = selectedMeat?.rows ?? [];
    const { data, error: balanceError } = await db.from('v_stock_by_batch').select('id, quantity_remaining').in('id', pool.map((row) => row.id));
    if (balanceError) return { error: t('Stock changed while you were recording. Refresh the batch and enter no more than the available quantity.') };
    const fresh = new Map((data ?? []).map((row) => [row.id as string, Number(row.quantity_remaining)]));
    const live = pool.map((row) => ({ ...row, quantity_remaining: fresh.get(row.id) ?? 0 }));
    const slices = allocateFifo(live, requestedQuantity, batchId === pinnedBatchId ? pinnedBatchId : null);
    if (slices) return { slices };
    setStock((current) => current.filter((row) => !fresh.has(row.id) || fresh.get(row.id)! > 0).map((row) => fresh.has(row.id) ? { ...row, quantity_remaining: fresh.get(row.id)! } : row));
    return { error: live.some((row) => row.quantity_remaining > 0) ? t('Requested quantity cannot exceed the available stock.') : t('This batch has no stock available.') };
  }

  const stockChangedMessage = (message: string) => message.includes('negative stock') || message.includes('boxes remain')
    ? t('Stock changed while you were recording. Refresh the batch and enter no more than the available quantity.')
    : message;

  // A ref, not state, so a fast double tap cannot start a second save before the next render.
  async function guardedSave(save: () => Promise<void>) {
    if (savingRef.current) return;
    savingRef.current = true;
    try { await save(); } finally { savingRef.current = false; }
  }

  function recordWaste(event: FormEvent<HTMLFormElement> | null, force = false) {
    event?.preventDefault();
    return guardedSave(() => saveWaste(force));
  }

  async function saveWaste(force: boolean) {
    setError(''); setSuccess(''); setSaving(true);
    if (!canEdit) { setSaving(false); return; }
    if (currentDayStatus !== 'open' || mode !== 'waste') {
      setError(currentDayStatus === 'unknown' ? t('Could not confirm whether today has been closed. Refresh and try again.') : t('This day is closed. Record a post-close removal instead.'));
      setSaving(false); return;
    }
    const db = requireSupabase();
    if (!selectedMeat || !Number.isInteger(requestedQuantity) || requestedQuantity < 1) {
      setError(t('Enter a whole number of boxes above zero.')); setSaving(false); return;
    }
    const plan = await planFifo(db);
    if ('error' in plan) { setError(plan.error); setSaving(false); return; }
    if (!force) {
      const blocked = daysBlockedByLaterWaste(overdue, plan.slices.map((slice) => slice.productionDate));
      if (blocked.length) { setOrderWarning({ days: blocked, ids: null }); setSaving(false); return; }
    }
    setOrderWarning(null);
    // One request, so a split over several batches is saved completely or not at all.
    const { data, error: insertError } = await db.from('waste_records').insert(
      plan.slices.map((slice) => ({ production_batch_id: slice.batchId, quantity: slice.quantity, reason, notes: notes.trim() || null })),
    ).select('id');
    if (insertError) { setError(stockChangedMessage(insertError.message)); setSaving(false); return; }
    let photoError = '';
    const firstRecordId = data?.[0]?.id;
    if (photos.length && firstRecordId) {
      try { await attachPrivatePhotos(db, 'waste', firstRecordId, photos); }
      catch (uploadError) { photoError = `Waste was saved, but its photos could not be attached: ${uploadError instanceof Error ? uploadError.message : 'unknown error'}`; }
    }
    const batchNote = plan.slices.length > 1 ? ` (${plan.slices.length} ${t('batches')}, ${t('oldest first')})` : '';
    if (photoError) setError(photoError); else setSuccess(`${quantity} ${Number(quantity) === 1 ? 'box' : 'boxes'} recorded as waste: ${reason}.${batchNote}`);
    setQuantity(''); setNotes(''); setPhotos([]); clearDraft(); await load(); setSaving(false);
  }

  function recordExpired(ids: string[], force = false) {
    return guardedSave(() => saveExpired(ids, force));
  }

  async function saveExpired(ids: string[], force: boolean) {
    setError(''); setSuccess('');
    if (!canEdit || currentDayStatus !== 'open' || mode !== 'waste') return;
    const expiredReason = wasteReasons.find((item) => item.name.trim().toLowerCase() === 'expired');
    const rows = stock.filter((row) => ids.includes(row.id) && row.expiry_date < currentBusinessDate && row.quantity_remaining > 0);
    if (!expiredReason || rows.length === 0) return;
    if (!force) {
      const blocked = daysBlockedByLaterWaste(overdue, rows.map((row) => row.production_date));
      if (blocked.length) { setOrderWarning({ days: blocked, ids }); return; }
    }
    setOrderWarning(null); setConfirmExpiredAll(false); setSaving(true);
    const { error: insertError } = await requireSupabase().from('waste_records').insert(rows.map((row) => ({ production_batch_id: row.id, quantity: row.quantity_remaining, reason: expiredReason.name, notes: null })));
    if (insertError) setError(insertError.message.includes('negative stock') || insertError.message.includes('boxes remain') ? t('Stock changed while you were recording. Refresh the batch and enter no more than the available quantity.') : insertError.message);
    else setSuccess(`${rows.length} ${t(rows.length === 1 ? 'batch' : 'batches')} · ${t('expired food recorded as waste.')}`);
    await load(); setSaving(false);
  }

  function recordStockOut(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return guardedSave(saveStockOut);
  }

  async function saveStockOut() {
    setError(''); setSuccess(''); setSaving(true);
    if (!canEdit) { setSaving(false); return; }
    if (currentDayStatus !== 'closed' || mode !== 'stock-out') {
      setError(currentDayStatus === 'unknown' ? t('Could not confirm whether today has been closed. Refresh and try again.') : t('Close this day before recording a post-close removal.'));
      setSaving(false); return;
    }
    const db = requireSupabase();
    if (!selectedMeat || !Number.isInteger(requestedQuantity) || requestedQuantity < 1) {
      setError(t('Enter a whole number of boxes above zero.')); setSaving(false); return;
    }
    const plan = await planFifo(db);
    if ('error' in plan) { setError(plan.error); setSaving(false); return; }
    const { error: insertError } = await db.from('post_close_stock_outs').insert(
      plan.slices.map((slice) => ({ production_batch_id: slice.batchId, quantity: slice.quantity, reason, notes: notes.trim() || null, removal_date: removalDate })),
    );
    if (insertError) setError(stockChangedMessage(insertError.message));
    else { setSuccess(`${quantity} ${Number(quantity) === 1 ? 'box' : 'boxes'} ${reasonCountsAsWaste ? 'recorded as waste after closing. It is counted in waste totals.' : 'removed from stock. It is excluded from waste totals.'}`); setQuantity(''); setNotes(''); clearDraft(); await load(); }
    setSaving(false);
  }

  async function archiveWaste(record: WasteRow) {
    if (!canEdit) return;
    if (record.deleted_at && record.stock_ledger_preserved_on_archive) {
      setError(t('This stock-preserving correction cannot be restored from Waste history.'));
      return;
    }
    if (!record.deleted_at && !window.confirm('Archive this waste record? Its boxes will be returned to the batch and the change will be audited.')) return;
    const { error: updateError } = await requireSupabase().from('waste_records').update({ deleted_at: record.deleted_at ? null : new Date().toISOString() }).eq('id', record.id);
    if (updateError) setError(updateError.message); else { setError(''); setSuccess(record.deleted_at ? 'Waste record restored.' : 'Waste record archived and stock returned.'); await load(); }
  }

  async function archiveStockOut(record: StockOutRow) {
    if (!canEdit) return;
    if (!record.deleted_at && !window.confirm('Archive this removal? Its quantity will be returned to current stock and the change will be audited.')) return;
    const { error: updateError } = await requireSupabase().from('post_close_stock_outs').update({ deleted_at: record.deleted_at ? null : new Date().toISOString() }).eq('id', record.id);
    if (updateError) setError(updateError.message); else { setError(''); setSuccess(record.deleted_at ? 'Removal restored and deducted from current stock again.' : 'Removal archived and returned to current stock.'); await load(); }
  }

  const visibleWaste = showWriteControls ? waste.filter((row) => Boolean(row.deleted_at) === showArchived) : waste;
  useEffect(() => { setOrderWarning((current) => (current && current.ids === null ? null : current)); }, [batchId, quantity, reason]);
  const expiredReason = wasteReasons.find((item) => item.name.trim().toLowerCase() === 'expired');
  const expiredRows = stock.filter((row) => row.expiry_date < currentBusinessDate && row.quantity_remaining > 0).sort((a, b) => a.expiry_date.localeCompare(b.expiry_date) || a.menu_name.localeCompare(b.menu_name));
  const expiredBoxes = expiredRows.reduce((sum, row) => sum + row.quantity_remaining, 0);
  const visibleStockOuts = showWriteControls ? stockOuts.filter((row) => Boolean(row.deleted_at) === showArchived) : stockOuts;
  const historyEmpty = mode === 'waste' ? visibleWaste.length === 0 : visibleStockOuts.length === 0;

  return <>
    {!embedded && <WorkPageHeading title="Waste & stock out" note={canEdit ? undefined : isAuditor ? 'View-only demo: changes are disabled.' : 'Review waste and after-close stock removal records. This account cannot change them.'} />}
    {error && <Notice>{error}</Notice>}{statusError && <Notice>{statusError}</Notice>}{success && <Notice tone="success">{success}</Notice>}
    {canEdit ? <section className={`record-day-status ${currentDayStatus}`} aria-live="polite">
      <span className="record-day-status-icon">{mode === 'stock-out' ? <PackageOpen size={20} /> : <Trash2 size={20} />}</span>
      <div className="record-day-status-copy">
        <span className="eyebrow">{t(currentDayStatus === 'closed' ? 'DAY CLOSED' : currentDayStatus === 'open' ? 'DAY OPEN' : 'CHECKING DAY STATUS')}</span>
        <h2>{t(mode === 'waste' ? 'Food discarded' : 'Taken after closing')}</h2>
        <p>{t(currentDayStatus === 'closed' ? 'This day is closed. Record food taken out here.' : currentDayStatus === 'open' ? 'Record discarded food during the open day.' : 'Checking the day status before allowing a stock change.')}</p>{currentDayStatus === 'closed' && <p className="field-help">{t('Cooked or counted more after closing?')} <Link to="/closing">{t('Reopen today in Daily closing')}</Link></p>}
      </div>
      <span className="record-day-date">{formatBusinessDate(currentBusinessDate)}</span>
    </section> : <section className="record-mode-selector" aria-labelledby="record-mode-title">
      <div className="record-mode-heading">
        <span className="eyebrow">{t('RECORD HISTORY')}</span>
        <h2 id="record-mode-title">{t('Choose a record type to review.')}</h2>
      </div>
      <div className="record-mode-options" role="group" aria-label={t('Choose a stock record type')}>
        <button type="button" aria-pressed={mode === 'waste'} className={`record-mode-option waste${mode === 'waste' ? ' active' : ''}`} onClick={() => { setHistoryMode('waste'); setShowArchived(false); }}>
          <span className="record-mode-icon"><Trash2 size={20} /></span>
          <span className="record-mode-copy"><strong>{t('Food discarded')}</strong><small>{t('Waste history')}</small><span className="record-mode-impact">{t('Counts as waste')}</span></span>
          <span className="record-mode-check" aria-hidden="true">{mode === 'waste' ? '✓' : ''}</span>
        </button>
        <button type="button" aria-pressed={mode === 'stock-out'} className={`record-mode-option stock-out${mode === 'stock-out' ? ' active' : ''}`} onClick={() => { setHistoryMode('stock-out'); setShowArchived(false); }}>
          <span className="record-mode-icon"><PackageOpen size={20} /></span>
          <span className="record-mode-copy"><strong>{t('Taken after closing')}</strong><small>{t('After-close removals')}</small><span className="record-mode-impact">{t('Stock out, not waste')}</span></span>
          <span className="record-mode-check" aria-hidden="true">{mode === 'stock-out' ? '✓' : ''}</span>
        </button>
      </div>
    </section>}
    {orderWarning && <section className="order-warning" role="alert"><AlertTriangle size={20} aria-hidden="true" /><div><strong>{t('Close earlier days first?')}</strong><p>{t('These days are not closed yet')}: {orderWarning.days.map((day) => formatBusinessDate(day)).join(', ')}. {t('Recording waste now can stop those days from being closed with a lower count.')}</p><div className="order-warning-actions"><Link className="button button-primary" to={`/closing?date=${orderWarning.days[0]}`}>{t('Close the oldest day first')}</Link><button type="button" className="button button-quiet" disabled={saving} onClick={() => void (orderWarning.ids ? recordExpired(orderWarning.ids, true) : recordWaste(null, true))}>{t('Record anyway')}</button></div></div></section>}
    {canEdit && currentDayStatus === 'open' && mode === 'waste' && expiredReason && expiredRows.length > 0 && <section className="panel expired-panel" aria-labelledby="expired-title">
      <div className="panel-head"><div><span className="eyebrow">{t('PAST BEST-BEFORE')}</span><h2 id="expired-title">{t('Expired food still in stock')}</h2></div><span className="today-total">{formatQuantity(expiredBoxes)} {t('boxes')} · {expiredRows.length} {t(expiredRows.length === 1 ? 'batch' : 'batches')}</span></div>
      <ul className="expired-list">{expiredRows.map((row) => <li key={row.id} className="expired-item"><div className="expired-item-copy"><strong>{row.menu_name}</strong><small>{t('Best before')} {formatBusinessDate(row.expiry_date)} · {formatQuantity(row.quantity_remaining)} {t('left')}</small></div><button type="button" className="button button-quiet" disabled={saving} onClick={() => void recordExpired([row.id])}><Trash2 size={16} /> {t('Record as waste')} · {formatQuantity(row.quantity_remaining)} {t('boxes')}</button></li>)}</ul>
      {expiredRows.length > 1 && <div className="expired-actions">{confirmExpiredAll ? <><span>{t('Record all expired batches as waste?')}</span><button type="button" className="button button-primary" disabled={saving} onClick={() => void recordExpired(expiredRows.map((row) => row.id))}>{t('Yes, record all')}</button><button type="button" className="button button-quiet" disabled={saving} onClick={() => setConfirmExpiredAll(false)}>{t('Cancel')}</button></> : <button type="button" className="button button-primary" disabled={saving} onClick={() => setConfirmExpiredAll(true)}>{t('Record all')} ({expiredRows.length})</button>}</div>}
    </section>}
    <div className="workflow-grid two-panel-grid">
      {showWriteControls && <section className="panel workflow-form-panel"><div className="panel-head"><div><span className="eyebrow">{t(mode === 'waste' ? 'CONFIRM WHAT WAS DISCARDED' : 'RECORD FOOD LEAVING STOCK')}</span><h2>{t(mode === 'waste' ? 'What went to waste?' : 'What was taken after closing?')}</h2></div><span className={`form-panel-icon ${mode === 'waste' ? 'peach' : 'green'}`}>{mode === 'waste' ? <Trash2 size={20} /> : <PackageOpen size={20} />}</span></div>
        {busy ? <LoadingState label="Checking available batches…" /> : canEdit && currentDayStatus === 'unknown' ? <EmptyState title={t('Could not confirm day status')} detail={t('Reconnect and refresh before recording a stock change.')} /> : stock.length === 0 ? <EmptyState title="No stock to record against" detail="Once food has been produced, you can record a batch-specific stock change here." /> : mode === 'stock-out' && !latestClosedDate ? <EmptyState title="Close a day first" detail="After the first daily closing, staff can record food taken from stock without changing that closing count." /> : <form className="data-form" onSubmit={mode === 'waste' ? recordWaste : recordStockOut}>
          <div className="production-choice">
            <div className="field-group"><span className="field-label" id="waste-menu-label">{t('Menu')}</span>
              <MenuPicker items={stockMenus.map((menu) => ({ id: menu.key, name: menu.name }))} value={selectedMenu?.key ?? ''} disabled={!canEdit} labelledBy="waste-menu-label" onChange={chooseMenu} />
              {canEdit && expiringMenus.length > 1 && <div className="recent-menus" role="group" aria-label={t('Best before soonest')}><span className="recent-menus-label">{t('Best before soonest')}</span><div className="recent-menus-list">{expiringMenus.map((menu) => <button key={menu.key} type="button" className="recent-menu-chip" aria-pressed={menu.key === selectedMenu?.key} onClick={() => chooseMenu(menu.key)}>{menu.name}</button>)}</div></div>}
            </div>
            {meatChoices.length > 0 && <div className="field-group"><span className="field-label" id="waste-meat-label">{t('Meat option')}</span>
              {meatChoices.length <= 5 ? <SegmentedChoice options={meatChoices} value={selectedMeatId} disabled={!canEdit} labelledBy="waste-meat-label" onChange={chooseMeat} /> : <select aria-labelledby="waste-meat-label" required value={selectedMeatId} disabled={!canEdit} onChange={(event) => chooseMeat(event.target.value)}>{meatChoices.map((meat) => <option key={meat.id} value={meat.id}>{meat.name}</option>)}</select>}
              <small className="field-help">{t('Only options with stock are shown.')}</small>
            </div>}
            {pinnedBatchId && selectedBatch?.id === pinnedBatchId && (selectedMeat?.rows.length ?? 0) > 1 && <p className="field-help pinned-batch-note">{t('Using the batch made')} {formatBusinessDate(selectedBatch.production_date)} · {selectedBatch.quantity_remaining} {t('left')}. {t('If it runs out, older boxes are used next.')} <button type="button" className="link-button" onClick={() => setPinnedBatchId('')}>{t('Use oldest first')}</button></p>}
          </div>
          <div className="field-group"><span className="field-label" id="waste-quantity-label">{t(mode === 'waste' ? 'Boxes discarded' : 'Boxes taken')}</span><div className="qty-stepper"><button type="button" className="qty-step" aria-label={t('Decrease boxes')} disabled={!canEdit || (Number(quantity) || 0) <= 1} onClick={() => setQuantity(String(Math.max(1, (Number(quantity) || 0) - 1)))}><Minus size={20} /></button><input aria-labelledby="waste-quantity-label" required type="number" min="1" max={selectedAvailability || undefined} step="1" inputMode="numeric" placeholder={t('e.g. 2')} value={quantity} disabled={!canEdit} aria-invalid={quantityExceedsStock} onChange={(event) => setQuantity(event.target.value)} /><button type="button" className="qty-step" aria-label={t('Increase boxes')} disabled={!canEdit || (Number(quantity) || 0) >= selectedAvailability} onClick={() => setQuantity(String(Math.min(selectedAvailability, (Number(quantity) || 0) + 1)))}><Plus size={20} /></button></div><small className="field-help">{t('Available:')} {formatQuantity(selectedAvailability)} {t('boxes')} · {t('Oldest boxes are used first.')}</small>{quantityExceedsStock && <small className="field-error" role="alert">{t('Requested quantity cannot exceed the available stock.')}</small>}</div>
          <label>{t('Reason')}<select required value={reason} disabled={!canEdit} onChange={(event) => setReason(event.target.value)}>{activeReasons.map((item) => <option key={item.id} value={item.name}>{t(item.name)}</option>)}</select>{mode === 'stock-out' && <small className="field-help">{t(reasonCountsAsWaste ? 'Counted as waste in reports.' : 'Not counted as waste.')}</small>}</label>
          {mode === 'stock-out' && <label>{t('Date removed')}<input type="date" required min={latestClosedDate ?? undefined} max={currentBusinessDate} value={removalDate} disabled={!canEdit} onChange={(event) => setRemovalDate(event.target.value)} /><small className="field-help">{t('Use today for a late pickup today. Earlier dates than the latest closing are blocked to protect completed counts.')}</small></label>}
          <label>{t('Note')} {selectedReasonIsOther ? <span className="required-label">{t('REQUIRED FOR OTHER')}</span> : <span className="optional-label">{t('OPTIONAL')}</span>}<textarea rows={2} required={selectedReasonIsOther} placeholder={t(mode === 'waste' ? 'Add context if it would help the next shift' : 'For example, owner’s friend picked up a meal box')} value={notes} disabled={!canEdit} onChange={(event) => setNotes(event.target.value)} /></label>
          {mode === 'waste' && <PhotoAttachmentsPicker files={photos} onChange={setPhotos} disabled={!canEdit} label={photos.length ? `${photos.length} ${t('photos selected')}` : t('Add photos')} hint={t('Optional · private · compressed before upload')} />}
          {canEdit && <DraftStatus status={draftStatus} photosNotSaved={mode === 'waste'} />}
          <button className="button button-primary" disabled={!canEdit || saving || !selectedBatch || !reason || quantityExceedsStock || (mode === 'stock-out' && !latestClosedDate)}>{mode === 'waste' ? <Trash2 size={17} /> : <PackageOpen size={17} />}{saving ? t('Saving…') : t(mode === 'waste' ? 'Record waste' : 'Record stock removal')}</button>
        </form>}
      </section>}
      <section className="panel"><div className="panel-head"><div><span className="eyebrow">{t('THE STOCK RECORD')}</span><h2>{t(!showWriteControls ? mode === 'waste' ? 'Waste history' : 'After-close removals' : mode === 'waste' ? showArchived ? 'Archived waste' : 'Waste history' : showArchived ? 'Archived removals' : 'After-close removals')}</h2></div>{showWriteControls && <button className="button button-quiet button-small" onClick={() => setShowArchived(!showArchived)}>{showArchived ? <RotateCcw size={14} /> : <Archive size={14} />}{t(showArchived ? 'Show active' : 'Show archived')}</button>}</div>
        {busy ? <LoadingState label="Loading stock records…" /> : historyEmpty ? <EmptyState title={t(showArchived ? 'Nothing archived' : mode === 'waste' ? 'No waste records yet' : 'No after-close removals')} detail={t(showArchived ? 'Archived records can be restored here.' : mode === 'waste' ? 'Food discarded by the team will appear here.' : 'Owner, friend, or guest pickups after closing will appear here, separate from actual waste.')} /> : mode === 'waste' ? <div className="waste-history-list">{visibleWaste.map((row) => <div className={`waste-history-row${row.deleted_at ? ' row-archived' : ''}`} key={row.id}><span className="waste-history-icon"><Trash2 size={16} /></span><span><strong>{formatFoodVariant(row.production_batches?.menu_name_snapshot, row.production_batches?.meat_options?.name)}</strong><small>{t(row.reason)} · {formatBusinessDate(row.waste_date)}{row.notes ? ` · ${row.notes}` : ''}{row.archive_review_status === 'verified_waste' ? ` · ${t('Verified as waste')}` : !canEdit && row.deleted_at ? ` · ${t('Archived')}` : ''}</small>{Boolean(row.photoUrls?.length) && <div className="attachment-links">{row.photoUrls!.map((url, index) => <a href={url} key={url} target="_blank" rel="noreferrer">{t('Photo')} {index + 1}</a>)}</div>}</span><span className="waste-amount">−{formatQuantity(row.quantity)}<small>{t('boxes')}</small></span>{showWriteControls && <button className="icon-button" aria-label={t(row.deleted_at ? 'Restore waste record' : 'Archive waste record')} title={t(row.deleted_at ? 'Restore waste record' : 'Archive waste record')} disabled={!canEdit || Boolean(row.deleted_at && row.stock_ledger_preserved_on_archive)} onClick={() => void archiveWaste(row)}>{row.deleted_at ? <RotateCcw size={15} /> : <Archive size={15} />}</button>}</div>)}</div> : <div className="waste-history-list">{visibleStockOuts.map((row) => <div className={`waste-history-row stock-out-history-row${row.deleted_at ? ' row-archived' : ''}`} key={row.id}><span className="waste-history-icon stock-out-history-icon"><PackageOpen size={16} /></span><span><strong>{formatFoodVariant(row.production_batches?.menu_name_snapshot, row.production_batches?.meat_options?.name)}</strong><small>{t(row.reason)} · {formatBusinessDate(row.removal_date)}{row.notes ? ` · ${row.notes}` : ''}{!canEdit && row.deleted_at ? ` · ${t('Archived')}` : ''}</small></span><span className="waste-amount">−{formatQuantity(row.quantity)}<small>{t('boxes')}</small></span>{showWriteControls && <button className="icon-button" aria-label={t(row.deleted_at ? 'Restore stock removal' : 'Archive stock removal')} title={t(row.deleted_at ? 'Restore stock removal' : 'Archive stock removal')} disabled={!canEdit} onClick={() => void archiveStockOut(row)}>{row.deleted_at ? <RotateCcw size={15} /> : <Archive size={15} />}</button>}</div>)}</div>}
      </section>
    </div>
    <div className="stock-disclaimer"><span className="soft-chip"><span className="live-dot" /> {t('STOCK LEDGER')}</span><span>{t('Each record changes only its selected batch. Post-close removals lower current stock and stay out of the waste rate.')}</span></div>
  </>;
}
