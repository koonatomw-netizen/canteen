import { useCallback, useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { LoadingState, Notice } from '../../components/Feedback';
import { PageTitle } from '../../components/PageTitle';
import { businessMinutesNow } from '../../lib/dates';
import { useI18n } from '../../lib/i18n';
import { errorMessage, requireSupabase } from '../../lib/supabase';
import { useBusinessDate } from '../../lib/useBusinessDate';
import { useAuth } from '../auth/AuthContext';
import { isReadOnlyDemo } from '../auth/permissions';
import { boardRows, dayKey, draftProblem, HOTELS, slotsFor, weekdayOf, WEEKDAYS, type Draft, type HotelCode, type SavedSlot, type Slot } from './schedule';

const hotelName = (code: HotelCode) => HOTELS.find((hotel) => hotel.code === code)?.name ?? code;

interface SlotRow { hotel: HotelCode; weekday: number; room: string; start_time: string; end_time: string; }

function Choices<T extends string | number>({ label, options, value, onChange }: { label: string; options: { value: T; text: string }[]; value: T; onChange: (value: T) => void }) {
  return <div className="hk-choices" role="group" aria-label={label}>
    {options.map((option) => <button key={option.value} type="button" aria-pressed={option.value === value} className={option.value === value ? 'active' : ''} onClick={() => onChange(option.value)}>{option.text}</button>)}
  </div>;
}

export function HousekeepingPage() {
  const { t } = useI18n();
  const today = useBusinessDate();
  const [saved, setSaved] = useState<SavedSlot[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [now, setNow] = useState(() => businessMinutesNow());

  const load = useCallback(async () => {
    const { data, error: loadError } = await requireSupabase().from('housekeeping_slots').select('hotel, weekday, room, start_time, end_time');
    if (loadError) { setError(errorMessage(loadError)); return; }
    setError('');
    setSaved(((data ?? []) as SlotRow[]).map((row) => ({ hotel: row.hotel, weekday: row.weekday, room: row.room, start: row.start_time.slice(0, 5), end: row.end_time.slice(0, 5) })));
  }, []);

  // The board is left open all day, so it moves with the clock and picks up changes made elsewhere.
  useEffect(() => {
    if (editing) return;
    const refresh = () => { setNow(businessMinutesNow()); void load(); };
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [editing, load]);

  if (!saved) return error ? <Notice>{error}</Notice> : <LoadingState label="Loading…" />;
  if (editing) return <EditSchedule saved={saved} today={weekdayOf(today)} onClose={() => setEditing(false)} onSaved={async () => { await load(); setEditing(false); }} />;

  return <>
    <PageTitle title="Housekeeping" action={<button type="button" className="button button-quiet" onClick={() => setEditing(true)}>{t('Edit schedule')}</button>} />
    {error && <Notice>{error}</Notice>}
    <Board saved={saved} weekday={weekdayOf(today)} now={now} />
  </>;
}

function Board({ saved, weekday, now }: { saved: SavedSlot[]; weekday: number; now: number }) {
  const { t } = useI18n();
  const [hotel, setHotel] = useState<HotelCode | 'all'>('all');
  const [showEarlier, setShowEarlier] = useState(false);
  const { rows, recent, earlierCount } = boardRows(saved, weekday, now, hotel);
  const clock = `${String(Math.floor(now / 60)).padStart(2, '0')}:${String(now % 60).padStart(2, '0')}`;

  return <>
    <Choices label={t('Hotel')} value={hotel} onChange={(value) => { setHotel(value); setShowEarlier(false); }}
      options={[{ value: 'all' as const, text: t('All') }, ...HOTELS.map((item) => ({ value: item.code, text: item.name }))]} />
    <section className="panel hk-board" aria-label={`${t(WEEKDAYS[weekday - 1])} ${clock}`}>
      <div className="hk-board-head"><span>{t(WEEKDAYS[weekday - 1])}</span><strong>{clock}</strong></div>
      {earlierCount > 0 && <button type="button" className="hk-earlier" aria-expanded={showEarlier} onClick={() => setShowEarlier((open) => !open)}>
        {showEarlier ? t('Hide earlier') : `${t('Show earlier')} (${earlierCount})`}
      </button>}
      {rows.length === 0 ? <p className="hk-empty">{t('No rooms scheduled today.')}</p> : <ul>
        {(showEarlier ? rows : recent).map((row) => <li key={`${row.hotel}|${row.room}|${row.start}|${row.end}`} className={`hk-row hk-${row.status}`}>
          <span className="hk-time">{row.start} – {row.end}</span>
          <strong>{row.room}</strong>
          <span className="hk-hotel">{hotelName(row.hotel)}</span>
          <span className="hk-status">{row.status === 'check' ? t('Check') : row.status === 'cleaning' ? t('Cleaning') : ''}</span>
        </li>)}
      </ul>}
    </section>
  </>;
}

function EditSchedule({ saved, today, onClose, onSaved }: { saved: SavedSlot[]; today: number; onClose: () => void; onSaved: () => Promise<void> }) {
  const { t } = useI18n();
  const { member } = useAuth();
  const readOnly = isReadOnlyDemo(member?.role);
  const [hotel, setHotel] = useState<HotelCode>('4seas');
  const [weekday, setWeekday] = useState(today);
  const [draft, setDraft] = useState<Draft>({});
  const [panel, setPanel] = useState<'add' | 'copy' | null>(null);
  const [copyTo, setCopyTo] = useState<number[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const key = dayKey(hotel, weekday);
  const slots = draft[key] ?? slotsFor(saved, hotel, weekday);
  const changed = Object.keys(draft).length > 0;
  const rooms = HOTELS.find((item) => item.code === hotel)!.rooms;

  const write = (next: Slot[]) => { setDraft((current) => ({ ...current, [key]: next })); setError(''); };
  const setTime = (index: number, field: 'start' | 'end', value: string) => write(slots.map((slot, i) => i === index ? { ...slot, [field]: value } : slot));
  const select = (nextHotel: HotelCode, nextWeekday: number) => { setHotel(nextHotel); setWeekday(nextWeekday); setPanel(null); setCopyTo([]); };

  function copyDay() {
    setDraft((current) => ({ ...current, ...Object.fromEntries(copyTo.map((day) => [dayKey(hotel, day), slots.map((slot) => ({ ...slot }))])) }));
    setPanel(null); setCopyTo([]); setError('');
  }

  async function save() {
    const problem = draftProblem(draft);
    if (problem) {
      const [badHotel, badDay] = problem.key.split('|');
      select(badHotel as HotelCode, Number(badDay));
      setError(`${problem.room}: ${t(problem.problem === 'missing' ? 'Enter a start and end time, or remove the room.' : 'The end time must be after the start time.')}`);
      return;
    }
    setSaving(true); setError('');
    const days = Object.entries(draft).map(([draftKey, daySlots]) => {
      const [dayHotel, day] = draftKey.split('|');
      return { hotel: dayHotel, weekday: Number(day), slots: daySlots };
    });
    try {
      const { error: saveError } = await requireSupabase().rpc('save_housekeeping_days', { p_days: days });
      if (saveError) throw saveError;
      await onSaved();
    } catch (caught) {
      setError(errorMessage(caught));
      setSaving(false);
    }
  }

  return <>
    <PageTitle title="Edit schedule" action={<div className="hk-actions">
      <button type="button" className="button button-quiet" disabled={saving} onClick={() => { if (!changed || window.confirm(t('Discard your changes?'))) onClose(); }}>{t('Cancel')}</button>
      <button type="button" className="button button-primary" disabled={saving || readOnly || !changed} onClick={() => void save()}>{t('Save')}</button>
    </div>} />
    {error && <Notice>{error}</Notice>}
    <Choices label={t('Hotel')} value={hotel} onChange={(value) => select(value, weekday)} options={HOTELS.map((item) => ({ value: item.code, text: item.name }))} />
    <div className="hk-day-row">
      <Choices label={t('Weekday')} value={weekday} onChange={(value) => select(hotel, value)} options={WEEKDAYS.map((name, i) => ({ value: i + 1, text: t(name) }))} />
      <button type="button" className="button button-quiet" aria-expanded={panel === 'copy'} onClick={() => setPanel(panel === 'copy' ? null : 'copy')}>{t('Copy this day to…')}</button>
    </div>
    {panel === 'copy' && <div className="panel hk-popup">
      <strong>{hotelName(hotel)} · {t(WEEKDAYS[weekday - 1])}</strong>
      <div className="hk-copy-days">
        {WEEKDAYS.map((name, i) => i + 1 === weekday ? null : <label key={name}>
          <input type="checkbox" checked={copyTo.includes(i + 1)} onChange={(event) => setCopyTo((days) => event.target.checked ? [...days, i + 1] : days.filter((day) => day !== i + 1))} />{t(name)}
        </label>)}
      </div>
      <small>{t('This replaces the times already on the days you tick.')}</small>
      <button type="button" className="button button-primary" disabled={copyTo.length === 0} onClick={copyDay}>{t('Copy')}</button>
    </div>}

    {slots.length === 0 ? <p className="panel hk-empty">{t('No rooms added for this day.')}</p> : <div className="panel hk-table">
      <table>
        <thead><tr><th scope="col">{t('Room')}</th><th scope="col">{t('Start')}</th><th scope="col">{t('End')}</th><th scope="col"><span className="sr-only">{t('Remove')}</span></th></tr></thead>
        <tbody>
          {/* Rows keep their position while typing; the board sorts them by time. */}
          {slots.map((slot, index) => <tr key={`${key}-${index}`}>
            <th scope="row">{slot.room}</th>
            <td><input type="time" aria-label={`${slot.room} ${t('Start')}`} value={slot.start} onChange={(event) => setTime(index, 'start', event.target.value)} /></td>
            <td><input type="time" aria-label={`${slot.room} ${t('End')}`} value={slot.end} onChange={(event) => setTime(index, 'end', event.target.value)} /></td>
            <td><button type="button" className="icon-button" aria-label={`${t('Remove')} ${slot.room}`} onClick={() => write(slots.filter((_, i) => i !== index))}><X size={17} /></button></td>
          </tr>)}
        </tbody>
      </table>
    </div>}

    <button type="button" className="button button-quiet hk-add" aria-expanded={panel === 'add'} onClick={() => setPanel(panel === 'add' ? null : 'add')}><Plus size={16} />{t('Add room')}</button>
    {panel === 'add' && <div className="panel hk-popup hk-room-picker">
      {rooms.map((room) => <button key={room} type="button" className="button button-quiet" onClick={() => { write([...slots, { room, start: '', end: '' }]); setPanel(null); }}>{room}</button>)}
    </div>}
  </>;
}
