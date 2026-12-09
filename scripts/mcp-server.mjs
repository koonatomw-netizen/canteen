// Read-only MCP server so Claude can analyse canteen food waste.
// Signs in as a normal staff user, so Postgres row-level security still applies.
// Env: CANTEEN_SUPABASE_URL, CANTEEN_SUPABASE_KEY (publishable key), CANTEEN_EMAIL, CANTEEN_PASSWORD.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';

const { CANTEEN_SUPABASE_URL: url, CANTEEN_SUPABASE_KEY: key, CANTEEN_EMAIL: email, CANTEEN_PASSWORD: password } = process.env;
if (!url || !key || !email || !password) {
  console.error('Set CANTEEN_SUPABASE_URL, CANTEEN_SUPABASE_KEY, CANTEEN_EMAIL and CANTEEN_PASSWORD.');
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: true } });
let signIn = null;
// One shared sign-in, so two tool calls at once do not race; a failed or expired session signs in again.
async function client() {
  const { data } = await db.auth.getSession();
  if (!data.session) signIn = null;
  signIn ??= db.auth.signInWithPassword({ email, password }).then(({ error }) => {
    if (error) { signIn = null; throw new Error(`Canteen sign-in failed: ${error.message}`); }
  });
  await signIn;
  return db;
}

async function readAll(build) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

const label = (batch) => {
  const meat = Array.isArray(batch?.meat_options) ? batch.meat_options[0]?.name : batch?.meat_options?.name;
  return meat ? `${batch?.menu_name_snapshot} · ${meat}` : (batch?.menu_name_snapshot ?? 'Unknown');
};
const pct = (n, d) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const range = { start: date.describe('First business date, YYYY-MM-DD'), end: date.describe('Last business date, YYYY-MM-DD') };
const text = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });

// Until the post-close waste migration is applied the column does not exist: count none instead of failing.
async function readAfterClose(read) {
  try { return await read(); } catch (error) { if (/counts_as_waste/.test(String(error.message))) return []; throw error; }
}

async function loadRange(start, end) {
  const d = await client();
  const [production, directWaste, afterClose, closings] = await Promise.all([
    readAll((a, b) => d.from('production_batches').select('id, menu_name_snapshot, production_date, quantity_produced, created_at, meat_options(name)').gte('production_date', start).lte('production_date', end).is('deleted_at', null).order('production_date').order('id').range(a, b)),
    readAll((a, b) => d.from('waste_records').select('waste_date, quantity, reason, production_batches(menu_name_snapshot, created_at, meat_options(name))').gte('waste_date', start).lte('waste_date', end).is('deleted_at', null).order('waste_date').order('id').range(a, b)),
    // Food thrown away after closing is waste too.
    readAfterClose(() => readAll((a, b) => d.from('post_close_stock_outs').select('removal_date, quantity, reason, production_batches(menu_name_snapshot, created_at, meat_options(name))').eq('counts_as_waste', true).gte('removal_date', start).lte('removal_date', end).is('deleted_at', null).order('removal_date').order('id').range(a, b))),
    readAll((a, b) => d.from('daily_closings').select('business_date, closing_batch_counts(calculated_sold_quantity, production_batches(menu_name_snapshot, created_at, meat_options(name)))').eq('status', 'closed').gte('business_date', start).lte('business_date', end).order('business_date').order('id').range(a, b)),
  ]);
  const waste = [...directWaste, ...afterClose.map((row) => ({ waste_date: row.removal_date, quantity: row.quantity, reason: row.reason, production_batches: row.production_batches }))];
  return { production, waste, closings };
}

function perFood({ production, waste, closings }) {
  const rows = new Map();
  const row = (name) => rows.get(name) ?? rows.set(name, { food: name, produced: 0, sold: 0, waste: 0 }).get(name);
  for (const p of production) row(label(p)).produced += p.quantity_produced;
  for (const w of waste) row(label(w.production_batches)).waste += w.quantity;
  for (const c of closings) for (const n of c.closing_batch_counts ?? []) row(label(n.production_batches)).sold += n.calculated_sold_quantity;
  return [...rows.values()].map((r) => ({ ...r, wasteRatePercent: pct(r.waste, r.produced), sellThroughPercent: pct(r.sold, r.produced) })).sort((a, b) => b.waste - a.waste);
}

// Meal is inferred from the Bangkok time a batch was added (before 15:00 = lunch), so staff enter nothing extra.
const LUNCH_ENDS_HOUR = 15;
const mealOf = (createdAt) => (new Date(new Date(createdAt).getTime() + 7 * 3600000).getUTCHours() < LUNCH_ENDS_HOUR ? 'lunch' : 'dinner');

const server = new McpServer({ name: 'canteen', version: '0.1.0' });

server.registerTool('waste_report', {
  description: 'Waste totals for a date range: overall, by reason, and by food (most wasted first) with waste rate = waste / produced.',
  inputSchema: range,
}, async ({ start, end }) => {
  const data = await loadRange(start, end);
  const foods = perFood(data);
  const byReason = {};
  for (const w of data.waste) byReason[w.reason] = (byReason[w.reason] ?? 0) + w.quantity;
  const produced = foods.reduce((s, f) => s + f.produced, 0);
  const waste = foods.reduce((s, f) => s + f.waste, 0);
  return text({ start, end, produced, waste, wasteRatePercent: pct(waste, produced), byReason, byFood: foods, note: 'Waste is counted by the day it was thrown away and produced by the day it was made, so a short range can show waste from food made earlier. Rates are approximate; use 4+ weeks.' });
});

server.registerTool('production_vs_sold', {
  description: 'Per food: produced, sold (from closed days), wasted, and sell-through for a date range. Unaccounted = produced - sold - waste (still in stock or unrecorded loss).',
  inputSchema: range,
}, async ({ start, end }) => {
  const foods = perFood(await loadRange(start, end)).map((f) => ({ ...f, unaccounted: f.produced - f.sold - f.waste }));
  return text({ start, end, foods });
});

server.registerTool('suggest_production', {
  description: 'Suggest daily production per food from average sales per weekday over the last N full weeks (default 4), compared with what was actually produced. Read-only: it never changes data.',
  inputSchema: { end: date.describe('Last business date to analyse, YYYY-MM-DD'), weeks: z.number().int().min(1).max(12).default(4), buffer_percent: z.number().min(0).max(50).default(10).describe('Safety margin added on top of average sales') },
}, async ({ end, weeks, buffer_percent }) => {
  const endDate = new Date(`${end}T00:00:00Z`);
  const startDate = new Date(endDate.getTime() - (weeks * 7 - 1) * 86400000);
  const start = startDate.toISOString().slice(0, 10);
  const { production, closings } = await loadRange(start, end);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const foods = new Map();
  const food = (name) => foods.get(name) ?? foods.set(name, { sold: Array(7).fill(0), soldDays: Array(7).fill(0), produced: Array(7).fill(0), producedDays: Array(7).fill(0) }).get(name);
  for (const c of closings) {
    const wd = new Date(`${c.business_date}T00:00:00Z`).getUTCDay();
    for (const n of c.closing_batch_counts ?? []) { const f = food(label(n.production_batches)); f.sold[wd] += n.calculated_sold_quantity; f.soldDays[wd] += 1; }
  }
  for (const p of production) { const wd = new Date(`${p.production_date}T00:00:00Z`).getUTCDay(); const f = food(label(p)); f.produced[wd] += p.quantity_produced; f.producedDays[wd] += 1; }
  const suggestions = [...foods.entries()].map(([name, f]) => ({
    food: name,
    perWeekday: days.map((day, i) => {
      const avgSold = f.soldDays[i] ? f.sold[i] / f.soldDays[i] : null;
      const avgProduced = f.producedDays[i] ? f.produced[i] / f.producedDays[i] : null;
      return { day, avgProduced: avgProduced === null ? null : Math.round(avgProduced * 10) / 10, avgSold: avgSold === null ? null : Math.round(avgSold * 10) / 10, suggested: avgSold === null ? null : Math.ceil(avgSold * (1 + buffer_percent / 100)) };
    }).filter((d) => d.avgProduced !== null || d.avgSold !== null),
  }));
  return text({ start, end, weeks, bufferPercent: buffer_percent, note: 'Weekday samples are small (about one per week); treat as a starting point.', suggestions });
});

server.registerTool('meal_report', {
  description: 'Lunch vs dinner split, inferred from the time each batch was added (before 15:00 Bangkok = lunch). Per meal: produced, sold, waste, rates, average per day, and a suggested daily quantity (average sold + buffer). Sold and waste follow the batch they came from.',
  inputSchema: { ...range, buffer_percent: z.number().min(0).max(50).default(15) },
}, async ({ start, end, buffer_percent }) => {
  const { production, waste, closings } = await loadRange(start, end);
  const meals = { lunch: { produced: 0, sold: 0, waste: 0, days: new Set(), byFood: new Map() }, dinner: { produced: 0, sold: 0, waste: 0, days: new Set(), byFood: new Map() } };
  const food = (m, name) => m.byFood.get(name) ?? m.byFood.set(name, { food: name, produced: 0, sold: 0, waste: 0 }).get(name);
  for (const p of production) { const m = meals[mealOf(p.created_at)]; m.produced += p.quantity_produced; m.days.add(p.production_date); food(m, label(p)).produced += p.quantity_produced; }
  for (const w of waste) { const b = w.production_batches; if (!b?.created_at) continue; const m = meals[mealOf(b.created_at)]; m.waste += w.quantity; food(m, label(b)).waste += w.quantity; }
  const soldDays = { lunch: new Set(), dinner: new Set() };
  for (const c of closings) for (const n of c.closing_batch_counts ?? []) { const b = n.production_batches; if (!b?.created_at) continue; const k = mealOf(b.created_at); meals[k].sold += n.calculated_sold_quantity; food(meals[k], label(b)).sold += n.calculated_sold_quantity; soldDays[k].add(c.business_date); }
  const out = {};
  for (const [k, m] of Object.entries(meals)) {
    const days = Math.max(m.days.size, 1);
    const avgSold = m.sold / Math.max(soldDays[k].size, 1);
    out[k] = { produced: m.produced, sold: m.sold, waste: m.waste, wasteRatePercent: pct(m.waste, m.produced), sellThroughPercent: pct(m.sold, m.produced), daysProduced: m.days.size, avgProducedPerDay: Math.round((m.produced / days) * 10) / 10, avgSoldPerDay: Math.round(avgSold * 10) / 10, suggestedPerDay: Math.ceil(avgSold * (1 + buffer_percent / 100)), worstFoods: [...m.byFood.values()].sort((a, b) => b.waste - a.waste).slice(0, 5) };
  }
  return text({ start, end, cutoff: `batches added before ${LUNCH_ENDS_HOUR}:00 Bangkok are lunch`, bufferPercent: buffer_percent, meals: out });
});

await server.connect(new StdioServerTransport());
