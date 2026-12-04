import { AlertTriangle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useUnclosedDays } from '../features/closing/useUnclosedDays';
import { formatBusinessDate } from '../lib/dates';
import { useI18n } from '../lib/i18n';

const SHOWN_DAYS = 3;

/** Tells staff which days still need a closing and links straight to the oldest one. */
export function UnclosedDaysBanner() {
  const { t } = useI18n();
  const { overdue, todayDue, today } = useUnclosedDays(true);
  if (overdue.length === 0 && !todayDue) return null;
  const shown = overdue.slice(0, SHOWN_DAYS).map((date) => formatBusinessDate(date)).join(', ');
  const extra = overdue.length - SHOWN_DAYS;
  const target = overdue[0] ?? today;
  return <div className="unclosed-banner" role="status">
    <AlertTriangle size={20} aria-hidden="true" />
    <p>
      {overdue.length > 0 && <><strong>{t('Days not closed yet')}:</strong> {shown}{extra > 0 ? ` + ${extra} ${t('more days')}` : ''}</>}
      {overdue.length > 0 && todayDue && ' · '}
      {todayDue && <strong>{t('Today is ready to close')}</strong>}
    </p>
    <Link className="button button-primary" to={`/closing?date=${target}`}>{t('Close now')}</Link>
  </div>;
}
