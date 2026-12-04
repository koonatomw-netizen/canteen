import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { addCalendarDays, businessMinutesNow } from '../../lib/dates';
import { readAll } from '../../lib/pagination';
import { requireSupabase } from '../../lib/supabase';
import { useBusinessDate } from '../../lib/useBusinessDate';
import { CLOSING_CHANGED_EVENT, findUnclosedDays, UNCLOSED_LOOKBACK_DAYS, type ClosingRecord, type UnclosedDays } from '../../lib/unclosedDays';

interface Snapshot { productionDates: string[]; closings: ClosingRecord[]; closingTime: string | null; }

/**
 * Days that still need a closing. Re-checks on navigation, when the tab regains focus,
 * after a closing is saved and every 5 minutes; the closing-time comparison ticks every minute.
 * A failed check keeps the last result instead of showing anything wrong.
 */
export function useUnclosedDays(enabled: boolean): UnclosedDays & { today: string } {
  const today = useBusinessDate();
  const location = useLocation();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [minute, setMinute] = useState(() => businessMinutesNow());

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      const db = requireSupabase();
      const since = addCalendarDays(today, -UNCLOSED_LOOKBACK_DAYS);
      const [production, closings, setting] = await Promise.all([
        readAll<{ production_date: string }>((from, to) => db.from('production_batches').select('production_date').is('deleted_at', null).gte('production_date', since).lte('production_date', today).order('id').range(from, to)),
        readAll<ClosingRecord>((from, to) => db.from('daily_closings').select('business_date, version, status').gte('business_date', since).lte('business_date', today).order('id').range(from, to)),
        db.from('settings').select('value').eq('key', 'kitchen_closing_time').maybeSingle(),
      ]);
      if (production.error || closings.error) return;
      setSnapshot({ productionDates: production.data.map((row) => row.production_date), closings: closings.data, closingTime: (setting.data as { value?: string } | null)?.value ?? null });
    } catch { /* keep the previous result */ }
  }, [enabled, today]);

  useEffect(() => { void refresh(); }, [refresh, location.pathname]);
  useEffect(() => {
    if (!enabled) return;
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    const onChanged = () => { void refresh(); };
    const fetchTimer = window.setInterval(() => { void refresh(); }, 5 * 60_000);
    const tickTimer = window.setInterval(() => setMinute(businessMinutesNow()), 60_000);
    window.addEventListener('focus', onChanged);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(CLOSING_CHANGED_EVENT, onChanged);
    return () => {
      window.clearInterval(fetchTimer); window.clearInterval(tickTimer);
      window.removeEventListener('focus', onChanged); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener(CLOSING_CHANGED_EVENT, onChanged);
    };
  }, [enabled, refresh]);

  const result = useMemo<UnclosedDays>(() => snapshot
    ? findUnclosedDays({ productionDates: snapshot.productionDates, closings: snapshot.closings, today, nowMinutes: minute, closingTime: snapshot.closingTime })
    : { overdue: [], todayDue: false }, [snapshot, today, minute]);
  return { ...result, today };
}
