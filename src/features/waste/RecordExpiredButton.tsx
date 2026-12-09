import { useState } from 'react';
import { Link } from 'react-router-dom';
import { requireSupabase } from '../../lib/supabase';
import { useI18n } from '../../lib/i18n';

interface RecordExpiredButtonProps {
  /** Today's business date; stock whose best-before date is earlier counts as expired. */
  today: string;
  onDone: (message: string) => void;
}

/**
 * Records every expired batch still in stock as waste with the "Expired" reason, in one request,
 * after a short in-place confirmation. If the database refuses (for example an earlier day is not
 * closed yet) the message is shown with a link to the Waste page, which explains and offers options.
 */
export function RecordExpiredButton({ today, onDone }: RecordExpiredButtonProps) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');

  async function record() {
    setSaving(true); setProblem('');
    const db = requireSupabase();
    const [stockResult, reasonResult] = await Promise.all([
      db.from('v_stock_by_batch').select('id, quantity_remaining').lt('expiry_date', today).gt('quantity_remaining', 0).order('id'),
      db.from('waste_reasons').select('name').eq('active', true).ilike('name', 'expired').limit(1),
    ]);
    const rows = (stockResult.data ?? []) as { id: string; quantity_remaining: number }[];
    const reason = (reasonResult.data ?? [])[0]?.name as string | undefined;
    if (stockResult.error || reasonResult.error || !reason) { setProblem(stockResult.error?.message ?? reasonResult.error?.message ?? t('There is no “Expired” waste reason. Use the Waste page.')); setSaving(false); return; }
    if (rows.length === 0) { setAsking(false); setSaving(false); onDone(t('Nothing expired is left in stock.')); return; }
    const { error } = await db.from('waste_records').insert(rows.map((row) => ({ production_batch_id: row.id, quantity: row.quantity_remaining, reason, notes: null })));
    setSaving(false);
    if (error) { setProblem(error.message); return; }
    setAsking(false);
    onDone(`${rows.length} ${t(rows.length === 1 ? 'batch' : 'batches')} · ${t('expired food recorded as waste.')}`);
  }

  return <>
    {asking ? <>
      <span className="expired-confirm-text">{t('Record all expired batches as waste?')}</span>
      <button type="button" className="button button-primary" disabled={saving} onClick={() => void record()}>{saving ? t('Saving…') : t('Yes, record all')}</button>
      <button type="button" className="button button-quiet" disabled={saving} onClick={() => { setAsking(false); setProblem(''); }}>{t('Cancel')}</button>
    </> : <>
      <button type="button" className="button button-primary" onClick={() => setAsking(true)}>{t('Record all as waste')}</button>
      <Link className="button button-quiet" to="/waste">{t('Review on Waste page')}</Link>
    </>}
    {problem && <p className="field-error" role="alert">{problem} <Link to="/waste">{t('Open Waste page')}</Link></p>}
  </>;
}
