import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, CalendarCheck, CheckCircle2, ChevronRight, Circle, ClipboardCheck, LockKeyhole, RotateCcw, X } from 'lucide-react';
import { EmptyState, LoadingState, Notice } from '../../components/Feedback';
import { WorkPageHeading } from '../../components/PageTitle';
import { DraftStatus } from '../../components/DraftStatus';
import { advanceIfStillCurrentDate, formatBusinessDate } from '../../lib/dates';
import { useBusinessDate } from '../../lib/useBusinessDate';
import { RecordExpiredButton } from '../waste/RecordExpiredButton';
import { useDialogFocus } from '../../lib/useDialogFocus';
import { Link, useSearchParams } from 'react-router-dom';
import { CLOSING_CHANGED_EVENT } from '../../lib/unclosedDays';
import { formatFoodVariant, formatQuantity } from '../../lib/format';
import { readLocalDraft, removeLocalDraft, writeLocalDraft, type DraftSaveStatus } from '../../lib/localDrafts';
import { readAll } from '../../lib/pagination';
import { summarizeClosingLog, type ClosingLogLine, type LoggedChange, type LoggedCount } from '../../lib/closingLog';
import { calculateClosing, getBatchBalance, minimumClosingCount, type ClosingFifoBatch, type ClosingResult } from '../../lib/stock';
import { requireSupabase } from '../../lib/supabase';
import { useAuth } from '../auth/AuthContext';
import { isReadOnlyDemo } from '../auth/permissions';
import { useI18n } from '../../lib/i18n';

interface BatchRow { id: string; production_date: string; expiry_date: string; created_at: string; menu_name_snapshot: string; meat_option_id: string | null; meat_options: { name: string } | null; stock_movements: { business_date: string; quantity_delta: number }[]; }
interface LaterRow { id: string; stock_movements: { quantity_delta: number }[]; }
interface ClosingVariant { minimum_count: number; fifo: (ClosingFifoBatch & { production_date: string; created_at: string; id: string })[]; key: string; menu_name_snapshot: string; menu_name: string; meat_option_id: string | null; meat_name: string | null; quantity_available: number; recorded: ClosingResult | null; adjustment_reason: string | null; }
interface ClosingVariantResult extends ClosingVariant { calculation: ClosingResult | null; }
interface ClosingMenu { key: string; name: string; variants: ClosingVariantResult[]; }
interface Count { production_batch_id: string; expected_quantity: number; physical_remaining_quantity: number; calculated_sold_quantity: number; stock_adjustment_quantity: number; adjustment_reason: string | null; }
interface Closing { id: string; version: number; status: 'open' | 'closed' | 'reopened'; closed_at: string | null; note: string | null; reopen_reason: string | null; closing_batch_counts: Count[]; }
interface ClosingDraft { counts: Record<string, string>; reasons: Record<string, string>; note: string; }

function isClosingDraft(value: unknown): value is ClosingDraft {
  if (!value || typeof value !== 'object') return false;
  const draft = value as Record<string, unknown>;
  return Boolean(draft.counts && typeof draft.counts === 'object' && Object.values(draft.counts).every((item) => typeof item === 'string')
    && draft.reasons && typeof draft.reasons === 'object' && Object.values(draft.reasons).every((item) => typeof item === 'string')
    && typeof draft.note === 'string');
}

// Stored and sent in English (the database checks these exact values); only the label is translated.
const adjustmentReasons = ['Counting correction', 'Staff meal', 'Complimentary', 'Missing/unrecorded', 'Other'];

// Drafts saved before this fix could hold a translated label; drop it so staff pick again.
function validDraftReason(reason: string | undefined): string {
  return reason && adjustmentReasons.includes(reason) ? reason : '';
}

export function ClosingPage({ embedded = false }: { embedded?: boolean }) {
  const { member } = useAuth();
  const { t } = useI18n();
  const canEdit = member?.role === 'admin' || member?.role === 'front';
  const isAuditor = isReadOnlyDemo(member?.role);
  const showWriteControls = canEdit || isAuditor;
  const today = useBusinessDate();
  const [searchParams] = useSearchParams();
  const requestedDate = searchParams.get('date');
  const [businessDate, setBusinessDate] = useState(requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) && requestedDate <= today ? requestedDate : today);
  // Admin can reopen any closed day; Front only today (the database enforces the same rule).
  const canReopen = member?.role === 'admin' || (member?.role === 'front' && businessDate === today);
  const previousToday = useRef(today);
  const [stock, setStock] = useState<ClosingVariant[]>([]);
  // Batches past their best-before date that are still counted as stock: if nobody records them as waste, closing books them as sold.
  const [productionCount, setProductionCount] = useState<number | null>(null);
  const [expiredStock, setExpiredStock] = useState<{ name: string; boxes: number }[]>([]);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [selectedMenuKey, setSelectedMenuKey] = useState<string | null>(null);
  const [closing, setClosing] = useState<Closing | null>(null);
  const [previousRound, setPreviousRound] = useState<Map<string, ClosingLogLine>>(new Map());
  const [note, setNote] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [showReopenForm, setShowReopenForm] = useState(false);
  const [showSystemClose, setShowSystemClose] = useState(false);
  const [systemCloseReason, setSystemCloseReason] = useState('');
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [formLoadedDate, setFormLoadedDate] = useState('');
  const [draftStatus, setDraftStatus] = useState<DraftSaveStatus>('idle');
  const draftKey = `canteen.draft.closing:${member?.user_id ?? 'local'}:${businessDate}`;

  async function load() {
    setBusy(true); setError('');
    const db = requireSupabase();
    const [stockResult, laterResult, closingResult, productionCountResult] = await Promise.all([
      readAll<BatchRow>((from, to) => db.from('production_batches').select('id, production_date, expiry_date, created_at, menu_name_snapshot, meat_option_id, meat_options(name), stock_movements!inner(business_date, quantity_delta)').lte('production_date', businessDate).lte('stock_movements.business_date', businessDate).is('deleted_at', null).order('id').range(from, to)),
      // Waste and other movements recorded after this day still reduce the same batches.
      readAll<LaterRow>((from, to) => db.from('production_batches').select('id, stock_movements!inner(quantity_delta)').lte('production_date', businessDate).gt('stock_movements.business_date', businessDate).is('deleted_at', null).order('id').range(from, to)),
      db.from('daily_closings').select('id, version, status, closed_at, note, reopen_reason, closing_batch_counts(production_batch_id, expected_quantity, physical_remaining_quantity, calculated_sold_quantity, stock_adjustment_quantity, adjustment_reason, production_batches(menu_name_snapshot, meat_option_id))').eq('business_date', businessDate).order('version', { ascending: false }).limit(1).maybeSingle(),
      db.from('production_batches').select('id', { count: 'exact', head: true }).eq('production_date', businessDate).is('deleted_at', null),
    ]);
    if (stockResult.error || laterResult.error || closingResult.error) setError(stockResult.error ?? laterResult.error ?? closingResult.error?.message ?? 'Could not load the closing count.');
    const laterDelta = new Map(laterResult.data.map((row) => [row.id, row.stock_movements.reduce((sum, movement) => sum + Number(movement.quantity_delta), 0)]));
    const latest = (closingResult.data as unknown as Closing | null) ?? null;
    const savedDraft = latest?.status === 'closed' || isAuditor ? null : readLocalDraft<unknown>(draftKey);
    const draft = isClosingDraft(savedDraft) ? savedDraft : null;
    const recordedCounts = latest?.status === 'closed'
      ? new Map((latest.closing_batch_counts ?? []).map((row) => [row.production_batch_id, row]))
      : new Map<string, Count>();
    const variants = new Map<string, ClosingVariant>();
    const expired = new Map<string, number>();
    for (const batch of stockResult.data) {
      const recorded = recordedCounts.get(batch.id);
      if (latest?.status === 'closed' && !recorded) continue;
      const quantityAvailable = recorded?.expected_quantity ?? getBatchBalance(batch.stock_movements, businessDate);
      if (quantityAvailable <= 0 && !recorded) continue;
      if (!recorded && batch.expiry_date < businessDate) { const name = formatFoodVariant(batch.menu_name_snapshot, batch.meat_options?.name); expired.set(name, (expired.get(name) ?? 0) + quantityAvailable); }
      const key = JSON.stringify([batch.menu_name_snapshot, batch.meat_option_id]);
      const existing = variants.get(key);
      const fifoBatch = { id: batch.id, production_date: batch.production_date, created_at: batch.created_at, expected: quantityAvailable, laterDelta: laterDelta.get(batch.id) ?? 0 };
      const batchRecorded = recorded ? {
        expected: Number(recorded.expected_quantity),
        physical: Number(recorded.physical_remaining_quantity),
        sold: Number(recorded.calculated_sold_quantity),
        adjustment: Number(recorded.stock_adjustment_quantity),
        difference: Number(recorded.physical_remaining_quantity) - Number(recorded.expected_quantity),
      } : null;
      if (existing) {
        existing.quantity_available += quantityAvailable;
        existing.fifo.push(fifoBatch);
        if (batchRecorded && !existing.recorded) existing.recorded = { expected: 0, physical: 0, sold: 0, adjustment: 0, difference: 0 };
        if (batchRecorded && existing.recorded) {
          existing.recorded.expected += batchRecorded.expected;
          existing.recorded.physical += batchRecorded.physical;
          existing.recorded.sold += batchRecorded.sold;
          existing.recorded.adjustment += batchRecorded.adjustment;
          existing.recorded.difference += batchRecorded.difference;
        }
        existing.adjustment_reason ??= recorded?.adjustment_reason ?? null;
      } else {
        variants.set(key, {
          key,
          menu_name_snapshot: batch.menu_name_snapshot,
          menu_name: batch.menu_name_snapshot,
          meat_option_id: batch.meat_option_id,
          meat_name: batch.meat_options?.name ?? null,
          quantity_available: quantityAvailable,
          minimum_count: 0,
          fifo: [fifoBatch],
          recorded: batchRecorded,
          adjustment_reason: recorded?.adjustment_reason ?? null,
        });
      }
    }
    for (const variant of variants.values()) {
      // Same order the database uses when it assigns inferred sales to batches.
      variant.fifo.sort((a, b) => a.production_date.localeCompare(b.production_date) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
      variant.minimum_count = latest?.status === 'closed' ? 0 : minimumClosingCount(variant.fifo);
    }
    const variantRows = Array.from(variants.values()).sort((a, b) =>
      a.menu_name.localeCompare(b.menu_name) || (a.meat_name ?? '').localeCompare(b.meat_name ?? ''),
    );
    // After a reopen, keep the last counts in view so nobody has to remember them.
    let previous: ClosingLogLine[] = [];
    if (latest?.status === 'reopened' && latest.closed_at) {
      // Only admins and auditors can read the log; for others this returns no rows.
      const changes = await db.from('activity_logs').select('occurred_at, entity_type, entity_id, before_data').eq('entity_type', 'production_batches').gt('occurred_at', latest.closed_at);
      previous = summarizeClosingLog(latest.closing_batch_counts as unknown as LoggedCount[], latest.closed_at, (changes.data ?? []) as LoggedChange[], new Map());
    }
    setProductionCount(productionCountResult.error ? null : productionCountResult.count ?? null);
    setExpiredStock(latest?.status === 'closed' ? [] : [...expired].map(([name, boxes]) => ({ name, boxes })));
    setPreviousRound(new Map(previous.map((line) => [line.key, line])));
    setStock(variantRows);
    setClosing(latest);
    setCounts(Object.fromEntries(variantRows.map((variant) => [variant.key, variant.recorded ? String(variant.recorded.physical) : draft?.counts[variant.key] ?? ''])));
    setReasons(Object.fromEntries(variantRows.map((variant) => [variant.key, variant.adjustment_reason ?? validDraftReason(draft?.reasons[variant.key])])));
    setSelectedMenuKey(null);
    setNote(latest?.note ?? draft?.note ?? '');
    setFormLoadedDate(businessDate);
    setDraftStatus(draft && latest?.status !== 'closed' ? 'saved' : 'idle');
    setBusy(false);
  }
  const alreadyClosed = closing?.status === 'closed';
  useEffect(() => {
    if (previousToday.current === today) return;
    const previousDate = previousToday.current;
    previousToday.current = today;
    const hasUnsavedWork = Object.values(counts).some((value) => value !== '') || note.trim().length > 0;
    setBusinessDate((current) => advanceIfStillCurrentDate(current, previousDate, today, hasUnsavedWork));
  }, [today, counts, note]);
  useEffect(() => { void load(); }, [businessDate, isAuditor]);

  useEffect(() => {
    if (isAuditor || busy || formLoadedDate !== businessDate) return;
    const hasContent = Object.values(counts).some((value) => value !== '') || note.trim().length > 0;
    if (alreadyClosed || !hasContent) {
      removeLocalDraft(draftKey); setDraftStatus('idle'); return;
    }
    setDraftStatus('saving');
    const timer = window.setTimeout(() => {
      setDraftStatus(writeLocalDraft(draftKey, { counts, reasons, note }) ? 'saved' : 'idle');
    }, 450);
    return () => window.clearTimeout(timer);
  }, [businessDate, counts, reasons, note, alreadyClosed, busy, formLoadedDate, draftKey, isAuditor]);

  const results = useMemo(() => {
    return stock.map((variant) => {
      const calculation = alreadyClosed
        ? variant.recorded
        : counts[variant.key] === undefined || counts[variant.key] === ''
          ? null
          : calculateClosing(Number(variant.quantity_available), Number(counts[variant.key]));
      return { ...variant, calculation };
    });
  }, [stock, counts, alreadyClosed]);
  const menuGroups = useMemo(() => {
    const groups = new Map<string, ClosingMenu>();
    for (const variant of results) {
      const key = variant.menu_name_snapshot;
      const existing = groups.get(key);
      if (existing) existing.variants.push(variant);
      else groups.set(key, { key, name: variant.menu_name, variants: [variant] });
    }
    return Array.from(groups.values());
  }, [results]);
  const selectedMenu = menuGroups.find((menu) => menu.key === selectedMenuKey) ?? null;
  const closingModalRef = useDialogFocus<HTMLElement>(Boolean(selectedMenu) && showWriteControls && !busy);
  useEffect(() => {
    if (!selectedMenuKey) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setSelectedMenuKey(null); };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [selectedMenuKey]);
  const allCountsEntered = stock.every((variant) => counts[variant.key] !== undefined && counts[variant.key] !== '' && Number.isInteger(Number(counts[variant.key])) && Number(counts[variant.key]) >= 0);
  const belowMinimum = (variant: ClosingVariant) => !alreadyClosed && counts[variant.key] !== undefined && counts[variant.key] !== '' && Number(counts[variant.key]) < variant.minimum_count;
  const anyBelowMinimum = stock.some(belowMinimum);
  const adjustmentMissing = results.some((row) => row.calculation && row.calculation.adjustment > 0 && !reasons[row.key]);
  const inferredSales = alreadyClosed
    ? (closing?.closing_batch_counts ?? []).reduce((sum, row) => sum + Number(row.calculated_sold_quantity), 0)
    : results.reduce((sum, row) => sum + (row.calculation?.sold ?? 0), 0);
  const adjustments = alreadyClosed
    ? (closing?.closing_batch_counts ?? []).reduce((sum, row) => sum + Number(row.stock_adjustment_quantity), 0)
    : results.reduce((sum, row) => sum + (row.calculation?.adjustment ?? 0), 0);
  const remaining = alreadyClosed
    ? (closing?.closing_batch_counts ?? []).reduce((sum, row) => sum + Number(row.physical_remaining_quantity), 0)
    : results.reduce((sum, row) => sum + Number(counts[row.key] || 0), 0);

  function matchExpected() {
    setCounts((current) => Object.fromEntries(stock.map((variant) => [variant.key, current[variant.key] !== undefined && current[variant.key] !== '' ? current[variant.key] : String(variant.quantity_available)])));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setSuccess('');
    if (!canEdit) return;
    if (alreadyClosed) return;
    if (!allCountsEntered) { setError(t('Enter the physical count for every menu and meat option before closing.')); return; }
    if (adjustmentMissing) { setError(t('Add a reason for each option where you counted more than expected.')); return; }
    if (anyBelowMinimum) { setError(t('Some counts are lower than the waste already recorded for later days. Correct that waste first, or count at least the minimum shown.')); return; }
    setSaving(true);
    const payload = stock.map((variant) => ({
      menu_name_snapshot: variant.menu_name_snapshot,
      meat_option_id: variant.meat_option_id,
      physical_quantity: Number(counts[variant.key]),
      adjustment_reason: reasons[variant.key] || null,
    }));
    const { error: closeError } = await requireSupabase().rpc('close_canteen_day', { p_business_date: businessDate, p_counts: payload, p_note: note.trim() || null });
    if (closeError) setError(closeError.message);
    else { removeLocalDraft(draftKey); setDraftStatus('idle'); setSuccess(t('Today’s closing is saved, and stock is ready for tomorrow.')); window.dispatchEvent(new Event(CLOSING_CHANGED_EVENT)); await load(); }
    setSaving(false);
  }

  async function reopen() {
    if (!canEdit || !canReopen) return;
    if (!closing || !reopenReason.trim()) { setError(t('Add a reason before reopening this day.')); return; }
    if (!window.confirm(`${t('Reopen the closing for')} ${formatBusinessDate(businessDate)}? ${t('Your reason and the original count will be kept in the activity log.')}`)) return;
    setError(''); setSuccess(''); setSaving(true);
    const { error: reopenError } = await requireSupabase().rpc('reopen_canteen_day', { p_business_date: businessDate, p_reason: reopenReason.trim() });
    if (reopenError) setError(reopenError.message);
    else { setSuccess(t('Day reopened. The reason and previous closing are in the activity history.')); setShowReopenForm(false); setReopenReason(''); window.dispatchEvent(new Event(CLOSING_CHANGED_EVENT)); await load(); }
    setSaving(false);
  }

  // Admin repair route for a past day nobody counted: close it with the stock the system already calculates.
  async function closeFromSystemStock() {
    if (member?.role !== 'admin' || alreadyClosed || businessDate >= today) return;
    if (systemCloseReason.trim().length < 3) { setError(t('Add a reason before closing this day from system stock.')); return; }
    if (!window.confirm(`${t('Close')} ${formatBusinessDate(businessDate)} ${t('using the stock the system calculated, without a physical count?')}`)) return;
    setError(''); setSuccess(''); setSaving(true);
    const { error: systemCloseError } = await requireSupabase().rpc('close_canteen_day_from_system_stock', { p_business_date: businessDate, p_reason: systemCloseReason.trim() });
    if (systemCloseError) setError(systemCloseError.message);
    else { removeLocalDraft(draftKey); setSuccess(t('Day closed from system stock. The reason is in the activity history.')); setShowSystemClose(false); setSystemCloseReason(''); window.dispatchEvent(new Event(CLOSING_CHANGED_EVENT)); await load(); }
    setSaving(false);
  }

  return <>
    {!embedded && <WorkPageHeading title="Daily closing" note={canEdit ? undefined : isAuditor ? 'View-only demo: changes are disabled.' : 'Review the saved closing for any business date. This account cannot change counts.'} />}
    {error && <Notice>{error}</Notice>}{success && <Notice tone="success">{success}</Notice>}
    {canEdit && !busy && expiredStock.length > 0 && <section className="order-warning" role="alert"><AlertTriangle size={20} aria-hidden="true" /><div><strong>{t('Expired food is still counted as stock')}</strong><p>{expiredStock.reduce((sum, row) => sum + row.boxes, 0)} {t('boxes')}: {expiredStock.slice(0, 4).map((row) => `${row.name} (${row.boxes})`).join(', ')}{expiredStock.length > 4 ? ` +${expiredStock.length - 4}` : ''}. {t('Record it as waste first, or closing will count it as sold.')}</p><div className="order-warning-actions">{businessDate === today && !alreadyClosed ? <RecordExpiredButton today={today} onDone={(message) => { setSuccess(message); void load(); }} /> : <Link className="button button-primary" to="/waste">{t('Record as waste')}</Link>}</div></div></section>}
    <div className="closing-date-row"><label>{t('Business day')}<input type="date" value={businessDate} max={today} onChange={(event) => setBusinessDate(event.target.value)} /></label><span className={alreadyClosed ? 'closing-state closed' : 'closing-state'}>{alreadyClosed ? <><CheckCircle2 size={16} /> {t('Day closed')} · {t('version')} {closing.version}</> : <><CalendarCheck size={16} /> {t(showWriteControls ? closing?.status === 'reopened' ? 'Reopened · please count again' : 'Ready to count' : 'Day not closed')}</>}</span></div>
    {busy ? <section className="panel"><LoadingState label="Preparing this day’s count…" /></section> : <div className="closing-layout">
      {showWriteControls ? <form className="panel closing-form" onSubmit={submit}>
        <div className="panel-head"><div><h2>{t('How many are left?')}</h2></div><span className="form-panel-icon green"><ClipboardCheck size={20} /></span></div>
        {stock.length === 0 ? <EmptyState title="No stock to count" detail="You can close this day with no remaining stock, or record production and return here." /> : <>
          {!alreadyClosed && canEdit && <ClosingChecklist items={[
            { done: productionCount === null ? true : productionCount > 0, label: productionCount === 0 ? 'No production recorded for this day yet' : 'Production recorded', to: '/production', action: 'Add production' },
            { done: expiredStock.length === 0, label: expiredStock.length === 0 ? 'No expired food in stock' : 'Expired food still in stock', to: '/waste', action: 'Open waste' },
            { done: allCountsEntered, label: `${t('Counted')} ${stock.filter((variant) => counts[variant.key] !== undefined && counts[variant.key] !== '').length}/${stock.length}`, action: 'Fill the rest below' },
          ]} />}
          {!alreadyClosed && canEdit && <div className="closing-quick"><button type="button" className="button button-quiet" onClick={matchExpected}>{t('Everything matches the system')}</button><small>{t('Fills every empty count with the expected number. Then change only the menus that differ.')}</small></div>}
          <p className="closing-count-instruction">{t('Choose a menu to count. Only options with stock available today are shown.')}</p>
          <div className="closing-menu-list">{menuGroups.map((menu) => {
            const counted = menu.variants.filter((variant) => counts[variant.key] !== undefined && counts[variant.key] !== '').length;
            const available = menu.variants.reduce((sum, variant) => sum + variant.quantity_available, 0);
            return <button className="closing-menu-row" type="button" key={menu.key} onClick={() => setSelectedMenuKey(menu.key)}>
              <span className="closing-menu-mark"><CalendarCheck size={17} /></span>
              <span className="closing-menu-info"><strong>{menu.name}</strong><small>{menu.variants.length} {t(menu.variants.length === 1 ? 'option' : 'options')} {t('in stock')}</small></span>
              <span className="closing-menu-available"><strong>{formatQuantity(available)}</strong><small>{t('boxes')}</small></span>
              <span className={`closing-menu-progress${counted === menu.variants.length ? ' is-complete' : ''}`}>{counted}/{menu.variants.length} {t('counted')} <ChevronRight size={16} /></span>
            </button>;
          })}</div>
        </>}
        {canEdit && <DraftStatus status={draftStatus} />}
        <label className="closing-note">{t('Note')} <span className="optional-label">{t('OPTIONAL')}</span><textarea rows={2} placeholder={t('Anything unusual about today?')} value={note} onChange={(event) => setNote(event.target.value)} disabled={!canEdit || alreadyClosed} /></label>
        {!alreadyClosed && canEdit && !allCountsEntered && <p className="closing-submit-hint">{t('Count every menu and meat option to close the day.')} ({stock.filter((variant) => counts[variant.key] !== undefined && counts[variant.key] !== '').length}/{stock.length})</p>}
        {!alreadyClosed && <button className="button button-primary closing-submit" disabled={!canEdit || saving || !allCountsEntered || adjustmentMissing || anyBelowMinimum}><LockKeyhole size={17} />{saving ? t('Saving closing…') : t('Close this day')}</button>}
      </form> : <section className="panel closing-form closing-readonly-panel"><div className="panel-head"><div><h2>{t(alreadyClosed ? 'Closing details' : 'No closing recorded')}</h2></div><span className="form-panel-icon green"><ClipboardCheck size={20} /></span></div>
        {stock.length === 0 ? <EmptyState title={alreadyClosed ? 'No stock was recorded for this closing' : 'No stock to review'} detail={t('Choose another business day to inspect its closing record.')} /> : <div className="closing-audit-list">{stock.map((variant) => <article className="closing-audit-row" key={variant.key}><strong>{formatFoodVariant(variant.menu_name, variant.meat_name)}</strong><span>{t('Available')}: {formatQuantity(variant.quantity_available)} {t('boxes')}</span><span>{t('Left at close')}: {variant.recorded ? formatQuantity(variant.recorded.physical) : '—'} {t('boxes')}</span><span>{t('Sold')}: {variant.recorded ? formatQuantity(variant.recorded.sold) : '—'} {t('boxes')}</span>{variant.recorded?.adjustment ? <span>{t('Stock adjustments')}: {formatQuantity(variant.recorded.adjustment)} · {t(variant.adjustment_reason ?? '')}</span> : null}</article>)}</div>}
        {closing?.note && <p className="closing-reopen-note"><strong>{t('Note')}:</strong> {closing.note}</p>}
        {closing?.reopen_reason && <p className="closing-reopen-note"><strong>{t('Reopened because:')}</strong> {closing.reopen_reason}</p>}
      </section>}
      <aside className="closing-summary">
        <section className="panel close-totals"><span className="eyebrow">{t('END OF DAY')}</span><h2>{t('Here’s the picture.')}</h2><div className="close-total"><span>{t('Boxes still here')}</span><strong>{formatQuantity(remaining)}</strong></div><div className="close-total"><span>{t('Inferred sold')}</span><strong>{formatQuantity(inferredSales)}</strong></div><div className="close-total"><span>{t('Stock adjustments')}</span><strong>{formatQuantity(adjustments)}</strong></div><div className="close-equation">{t('Available stock')} <span>−</span> {t('count')} = {t('sold')}</div>
          {canEdit && !alreadyClosed && <div className="closing-footnote"><AlertTriangle size={15} /><span>{t('Unrecorded losses may look like sales. Record known meals and other losses before closing.')}</span></div>}
          {alreadyClosed && closing?.closed_at && <p className="closed-at">Closed at {new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' }).format(new Date(closing.closed_at))} ICT</p>}
          {alreadyClosed && (canReopen || isAuditor) && (canReopen && showReopenForm ? <form className="reopen-reason-form" onSubmit={(event) => { event.preventDefault(); void reopen(); }}><label>{t('Why does this closing need correction?')}<textarea rows={3} maxLength={1000} minLength={3} required value={reopenReason} onChange={(event) => setReopenReason(event.target.value)} placeholder={t('Describe what was counted incorrectly')} /></label><div className="reopen-reason-actions"><button type="button" className="button button-quiet" onClick={() => { setShowReopenForm(false); setReopenReason(''); }}>{t('Cancel')}</button><button className="button button-primary" disabled={saving || reopenReason.trim().length < 3}><RotateCcw size={15} />{saving ? t('Reopening…') : t('Reopen with reason')}</button></div></form> : <button className="button button-quiet reopen-button" onClick={() => { if (canReopen) setShowReopenForm(true); }} disabled={!canEdit || saving}><RotateCcw size={16} /> {t('Reopen day')}</button>)}
          {!alreadyClosed && member?.role === 'admin' && businessDate < today && (showSystemClose
            ? <form className="reopen-reason-form" onSubmit={(event) => { event.preventDefault(); void closeFromSystemStock(); }}><label>{t('Why is this day being closed without a physical count?')}<textarea rows={3} maxLength={1000} minLength={3} required value={systemCloseReason} onChange={(event) => setSystemCloseReason(event.target.value)} placeholder={t('For example: nobody counted stock that day')} /></label><p className="closing-reopen-note">{t('Nothing is counted as sold and no stock is adjusted. The closing records the stock the system calculated.')}</p><div className="reopen-reason-actions"><button type="button" className="button button-quiet" onClick={() => { setShowSystemClose(false); setSystemCloseReason(''); }}>{t('Cancel')}</button><button className="button button-primary" disabled={saving || systemCloseReason.trim().length < 3}><LockKeyhole size={15} />{saving ? t('Saving closing…') : t('Close from system stock')}</button></div></form>
            : <button type="button" className="button button-quiet reopen-button" onClick={() => setShowSystemClose(true)} disabled={saving}><LockKeyhole size={16} /> {t('Close from system stock')}</button>)}
          {closing?.status === 'reopened' && closing.reopen_reason &&<p className="closing-reopen-note"><strong>{t('Reopened because:')}</strong> {closing.reopen_reason}</p>}
        </section>
        <section className="closing-tip"><span className="tip-number">1</span><span><strong>{t('Count each menu option once.')}</strong><small>{t('All production batches of that option are counted together.')}</small></span></section>
        <section className="closing-tip"><span className="tip-number">2</span><span><strong>{t('Oldest stock is used first.')}</strong><small>{t('Sold boxes are allocated to the oldest production batches automatically.')}</small></span></section>
      </aside>
    </div>}
    {showWriteControls && !busy && selectedMenu && <div className="closing-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedMenuKey(null); }}>
      <section ref={closingModalRef} tabIndex={-1} className="closing-modal" role="dialog" aria-modal="true" aria-labelledby="closing-modal-title">
        <header className="closing-modal-head"><div><span className="eyebrow">{t('MENU STOCK')}</span><h2 id="closing-modal-title">{selectedMenu.name}</h2><p>{t('Count all boxes of each option together.')}</p></div><button type="button" className="icon-button" aria-label={t('Close count window')} onClick={() => setSelectedMenuKey(null)}><X size={18} /></button></header>
        <div className="closing-count-head"><span>{t('MEAT OPTION')}</span><span>{t('AVAILABLE')}</span><span>{t('LEFT AT CLOSE')}</span><span>{t('SOLD')}</span></div>
        <div className="closing-modal-list">{selectedMenu.variants.map((variant) => {
          const hasPhysicalCount = alreadyClosed || (counts[variant.key] !== undefined && counts[variant.key] !== '');
          const calculation = variant.calculation;
          const previous = previousRound.get(variant.key);
          return <article className="closing-batch-row" key={variant.key}>
            <span className="closing-batch-mark"><CalendarCheck size={16} /></span>
            <div className="closing-batch-info"><strong>{variant.meat_name ?? t('Unspecified option')}</strong><small>{t('All batches combined')}</small></div>
            <div className="closing-quantity-cell"><small>{t('AVAILABLE')}</small><strong>{formatQuantity(variant.quantity_available)}</strong><span>{t('boxes')}</span></div>
            <label className="closing-count-label"><span>{t('LEFT AT CLOSE')}</span><input aria-label={`${t('Boxes left for')} ${selectedMenu.name} ${variant.meat_name ?? t('option')}`} type="number" min="0" step="1" inputMode="numeric" value={counts[variant.key] ?? ''} onChange={(event) => setCounts((current) => ({ ...current, [variant.key]: event.target.value }))} disabled={!canEdit || alreadyClosed || saving} /><small>{t('boxes')}</small></label>
            <div className="closing-quantity-cell closing-sold-cell"><small>{t('SOLD')}</small><strong>{hasPhysicalCount ? formatQuantity(calculation?.sold ?? 0) : '—'}</strong><span>{t('boxes')}</span></div>
            {previous && <p className="closing-previous-count">{t('Last round')}: {t('Available')} {formatQuantity(previous.available)} · <strong>{t('Left at close')} {formatQuantity(previous.left)}</strong> · {t('Sold')} {formatQuantity(previous.sold)} {t('boxes')}</p>}
            {variant.minimum_count > 0 && !alreadyClosed && <div className={`closing-min-hint${belowMinimum(variant) ? ' below' : ''}`} role={belowMinimum(variant) ? 'alert' : undefined}><AlertTriangle size={16} aria-hidden="true" /><span>{t('Waste recorded on later days still needs these boxes. Count at least')} {formatQuantity(variant.minimum_count)} {t('boxes')}, {t('or correct the later waste record first.')} <Link to="/waste">{t('Open waste records')}</Link></span></div>}
            {calculation && calculation.adjustment > 0 && <div className="adjustment-inline"><AlertTriangle size={15} /><span>{t('Found')} {formatQuantity(calculation.adjustment)} {t('extra. Why?')}</span><select required aria-label={`${t('Reason for extra')} ${selectedMenu.name} ${variant.meat_name ?? t('option')} ${t('stock')}`} value={reasons[variant.key] ?? ''} onChange={(event) => setReasons((current) => ({ ...current, [variant.key]: event.target.value }))} disabled={!canEdit || alreadyClosed || saving}><option value="">{t('Choose a reason')}</option>{adjustmentReasons.map((reason) => <option key={reason} value={reason}>{t(reason)}</option>)}</select></div>}
          </article>;
        })}</div>
        <footer className="closing-modal-footer"><span>{selectedMenu.variants.filter((variant) => counts[variant.key] !== undefined && counts[variant.key] !== '').length} {t('of')} {selectedMenu.variants.length} {t('options counted')}</span><button type="button" className="button button-primary" onClick={() => setSelectedMenuKey(null)}>{t(alreadyClosed || isAuditor ? 'Done' : 'Save counts')}</button></footer>
      </section>
    </div>}
  </>;
}

function ClosingChecklist({ items }: { items: { done: boolean; label: string; to?: string; action: string }[] }) {
  const { t } = useI18n();
  const left = items.filter((item) => !item.done).length;
  return <section className="closing-checklist" aria-label={t('Before closing')}>
    <strong>{left === 0 ? t('Ready to close') : `${left} ${t(left === 1 ? 'thing left before closing' : 'things left before closing')}`}</strong>
    <ul>{items.map((item) => <li key={item.label} className={item.done ? 'done' : 'todo'}>
      <span className="closing-check-mark" aria-hidden="true">{item.done ? <CheckCircle2 size={16} /> : <Circle size={16} />}</span>
      <span>{t(item.label)}</span>
      {!item.done && item.to && <Link to={item.to}>{t(item.action)}</Link>}
    </li>)}</ul>
  </section>;
}
