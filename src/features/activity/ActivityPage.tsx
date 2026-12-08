import { useEffect, useState } from 'react';
import { ArrowDownToLine, ClipboardList } from 'lucide-react';
import { EmptyState, LoadingState, Notice } from '../../components/Feedback';
import { PageTitle } from '../../components/PageTitle';
import { formatBangkokDate, formatBangkokTime } from '../../lib/dates';
import { downloadCsv } from '../../lib/csv';
import { requireSupabase } from '../../lib/supabase';
import { useI18n } from '../../lib/i18n';
import { summarizeClosingLog, type ClosingLogLine, type LoggedCount } from '../../lib/closingLog';
import { formatFoodVariant, formatQuantity } from '../../lib/format';
import { readAll } from '../../lib/pagination';

interface Activity { id: string; occurred_at: string; action: string; entity_type: string; entity_id: string; description: string; before_data: Record<string, unknown> | null; after_data: Record<string, unknown> | null; }

// The closing itself, and the later "reopened" update of the same closing.
function closedAtOf(row: Activity): string | null {
  if (row.entity_type === 'daily_closing' && row.action === 'closed') return row.occurred_at;
  if (row.entity_type === 'daily_closings' && row.after_data?.status === 'reopened') return String(row.after_data.closed_at);
  return null;
}

export function ActivityPage() {
  const { t } = useI18n();
  const [rows, setRows] = useState<Activity[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [closingLines, setClosingLines] = useState<Map<string, ClosingLogLine[]>>(new Map());
  useEffect(() => {
    let alive = true;
    void requireSupabase().from('activity_logs').select('id, occurred_at, action, entity_type, entity_id, description, before_data, after_data').order('occurred_at', { ascending: false }).limit(300).then(({ data, error: loadError }) => {
      if (!alive) return;
      if (loadError) setError(loadError.message);
      setRows((data ?? []) as Activity[]); setBusy(false);
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const closings = rows.filter((row) => closedAtOf(row));
    if (!closings.length) return;
    let alive = true;
    const db = requireSupabase();
    const ids = [...new Set(closings.map((row) => row.entity_id))];
    void Promise.all([
      readAll<LoggedCount>((from, to) => db.from('closing_batch_counts').select('daily_closing_id, production_batch_id, expected_quantity, physical_remaining_quantity, calculated_sold_quantity, stock_adjustment_quantity, adjustment_reason, production_batches(menu_name_snapshot, meat_option_id)').in('daily_closing_id', ids).or('expected_quantity.gt.0,physical_remaining_quantity.gt.0').order('id').range(from, to)),
      db.from('meat_options').select('id, name'),
    ]).then(([counts, meats]) => {
      if (!alive) return;
      const loadError = counts.error ?? meats.error?.message;
      if (loadError) { setError(loadError); return; }
      const meatNames = new Map((meats.data ?? []).map((meat) => [meat.id as string, meat.name as string]));
      const byClosing = new Map<string, LoggedCount[]>();
      for (const count of counts.data) byClosing.set(count.daily_closing_id, [...(byClosing.get(count.daily_closing_id) ?? []), count]);
      setClosingLines(new Map(closings.map((row) => [row.id, summarizeClosingLog(byClosing.get(row.entity_id) ?? [], closedAtOf(row)!, rows, meatNames)])));
    });
    return () => { alive = false; };
  }, [rows]);

  return <>
    <PageTitle eyebrow="EVERY CHANGE HAS A STORY" title="Activity log" detail="A read-only timeline of the important changes your team has made." action={<button className="button button-quiet" disabled={!rows.length} onClick={() => downloadCsv('canteen-activity.csv', rows.map(({ occurred_at, action, entity_type, entity_id, description, before_data, after_data }) => ({ occurred_at, action, entity_type, entity_id, description, before_data: JSON.stringify(before_data), after_data: JSON.stringify(after_data) })))}><ArrowDownToLine size={16} /> {t('Export log')}</button>} />
    {error && <Notice>{error}</Notice>}
    <section className="panel activity-full-panel"><div className="panel-head"><div><span className="eyebrow">{t('RECENT OPERATIONS')}</span><h2>{t('History')}</h2></div><span className="count-chip">{rows.length} {t('EVENTS')}</span></div>
      {busy ? <LoadingState label="Loading the activity log…" /> : rows.length === 0 ? <EmptyState title="The log is ready" detail="New menu, batch, waste, closing, and expense activity appears here." /> : <div className="audit-timeline">{rows.map((row) => <details className="audit-event" key={row.id}><summary><span className="audit-event-dot"><ClipboardList size={14} /></span><span className="audit-event-main"><strong>{t(row.description)}</strong><small>{t(row.entity_type.replaceAll('_', ' '))} · {t(row.action)}</small></span><time>{formatBangkokDate(row.occurred_at)} {t('at')} {formatBangkokTime(row.occurred_at)}</time><span className="audit-chevron" /></summary><div className="audit-event-details"><span>{t('Record')} · {row.entity_id}</span>{closingLines.get(row.id)?.length ? <ClosingCounts lines={closingLines.get(row.id)!} /> : null}{row.before_data && <pre><b>{t('Before')}</b>{JSON.stringify(row.before_data, null, 2)}</pre>}{row.after_data && <pre><b>{t('After')}</b>{JSON.stringify(row.after_data, null, 2)}</pre>}</div></details>)}</div>}
    </section>
    <p className="activity-immutable-note"><ClipboardList size={15} /> {t('Activity records are read-only and stay with the related business history.')}</p>
  </>;
}

function ClosingCounts({ lines }: { lines: ClosingLogLine[] }) {
  const { t } = useI18n();
  const total = (field: 'available' | 'left' | 'sold') => formatQuantity(lines.reduce((sum, line) => sum + line[field], 0));
  return <div className="audit-closing-counts"><table>
    <caption>{t('Counts saved at this closing (boxes)')}</caption>
    <thead><tr><th scope="col">{t('Menu')}</th><th scope="col">{t('Available')}</th><th scope="col">{t('Left at close')}</th><th scope="col">{t('Sold')}</th></tr></thead>
    <tbody>{lines.map((line) => <tr key={line.key}>
      <th scope="row">{formatFoodVariant(line.menu, line.meat)}{line.adjustment > 0 && <small>{t('Stock adjustments')}: +{formatQuantity(line.adjustment)} · {t(line.reason ?? '')}</small>}</th>
      <td>{formatQuantity(line.available)}</td><td><strong>{formatQuantity(line.left)}</strong></td><td>{formatQuantity(line.sold)}</td>
    </tr>)}</tbody>
    <tfoot><tr><th scope="row">{t('Total')}</th><td>{total('available')}</td><td>{total('left')}</td><td>{total('sold')}</td></tr></tfoot>
  </table></div>;
}
