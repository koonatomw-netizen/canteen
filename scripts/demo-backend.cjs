// Local demo backend: a tiny fake of the Supabase auth + REST API with sample data, so the app can be
// clicked through without Docker and without touching the real project.
//
// - Listens on 127.0.0.1 only. Never put a real Supabase URL or key next to it.
// - Every account below (admin@, front@, kitchen@, auditor@, manager@, coliving@example.test) uses the password "Test-1234"; they exist only in this process.
// - Production batches, day closings/reopens, batch corrections and their activity log are kept in
//   memory until it restarts. Everything else you save is accepted and forgotten.
// - It does not check permissions (RLS) or business rules. Use real Supabase for that.
const http = require('http');
const PORT = Number(process.env.DEMO_BACKEND_PORT) || 54321;
const PASSWORD = 'Test-1234';
const ROLES = ['admin', 'front', 'kitchen', 'auditor', 'manager', 'coliving'];
const idFor = (role) => `00000000-0000-4000-8000-${String(ROLES.indexOf(role) + 1).padStart(12, '0')}`;
const roleFromId = (id) => ROLES.find((r) => idFor(r) === id);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const userFor = (role) => ({ id: idFor(role), aud: 'authenticated', role: 'authenticated', email: `${role}@example.test`, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
const sessionFor = (role) => {
  const now = Math.floor(Date.now() / 1000);
  const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: idFor(role), role: 'authenticated', exp: now + 86400 })}.demo`;
  return { access_token: jwt, token_type: 'bearer', expires_in: 86400, expires_at: now + 86400, refresh_token: `demo-${role}`, user: userFor(role) };
};
const memberFor = (role) => ({ user_id: idFor(role), email: `${role}@example.test`, display_name: `Demo ${role}`, role, active: true });

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
const meats = [{ id: 'm1', name: 'Beef', active: true }, { id: 'm2', name: 'Chicken', active: true }, { id: 'm3', name: 'Vegan', active: true }];
const dishes = ['Teriyaki Bowl','Mexican Fajitas','Hummus Wrap','Pad Thai','Green Curry','Korean Bim Bim Bap','Steak Mashed Potatoes','Caesar Salad','Quinoa Power Bowl','Tom Yum Rice','Massaman Curry','Chicken Katsu','Falafel Plate','Pesto Pasta','Burrito Bowl','Som Tam Salad','Pumpkin Soup','Fried Rice Special','Baked Salmon','Veggie Lasagna'];
const sizes = ['Classic','Light','Spicy','Large','Kids'];
const menuNames = []; for (const s2 of sizes) for (const d of dishes) menuNames.push(s2 === 'Classic' ? d : d + ' (' + s2 + ')');
const menus = menuNames.slice(0, 100).map((name, i) => ({ id: 'menu' + i, name, default_shelf_life_days: 3, active: true, notes: null, selling_price: null, estimated_cost_per_box: null, deleted_at: null, created_at: today + 'T00:00:00Z', updated_at: today + 'T00:00:00Z' })).sort((a, b) => a.name.localeCompare(b.name));
const daysAgo = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(d); };
const recentPlan = [['Teriyaki Bowl', [0,1,2,4]], ['Pad Thai', [0,1,3]], ['Korean Bim Bim Bap', [0,2]], ['Green Curry (Spicy)', [1,2]], ['Hummus Wrap', [0]], ['Chicken Katsu', [5]], ['Caesar Salad (Light)', [6]], ['Falafel Plate (Kids)', [3]], ['Pesto Pasta', [2]], ['Burrito Bowl (Large)', [9]], ['Quinoa Power Bowl', [12]]];
const batches = []; let n = 0; for (const [name, ds] of recentPlan) { const m = menus.find((x) => x.name === name); for (const d of ds) batches.push({ id: 'b' + (n++) + '-0000-4000-8000-000000000000', menu_id: m.id, production_date: daysAgo(d), created_at: daysAgo(d) + 'T0' + (n % 9) + ':00:00Z', menu_name_snapshot: name, meat_option_id: 'm1', meat_options: { name: 'Beef' }, quantity_produced: 8, expiry_date: today, notes: null, deleted_at: null, stock_movements: [{ business_date: daysAgo(d), quantity_delta: 8 }] }); }
const closings = [1, 2].map((n) => ({ id: 'close-' + n, business_date: daysAgo(n), version: 1, status: 'closed', closed_at: new Date().toISOString(), note: null, reopen_reason: null, closing_batch_counts: [] }));
const wasteReasons = ['Expired', 'Spoiled', 'Dropped', 'Other'].map((name, i) => ({ id: `wr${i}`, name, active: true }));

const tables = { meat_options: meats, menu_items: menus, production_batches: batches, waste_reasons: wasteReasons, stock_out_reasons: [{ id: 'so1', name: 'Staff meal', active: true, counts_as_waste: false }, { id: 'so2', name: 'Discarded after closing', active: true, counts_as_waste: true }], expense_categories: [{ id: 'ec1', name: 'Ingredients', active: true }], stores: [{ id: 's1', name: 'Local market', active: true }], settings: [{ key: 'kitchen_closing_time', value: '19:00' }, { key: 'default_shelf_life_days', value: '3' }, { key: 'timezone', value: 'Asia/Bangkok' }, { key: 'currency', value: 'THB' }] };

const housekeeping = [];
tables.housekeeping_slots = housekeeping;
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const send = (res, status, body) => { res.writeHead(status, { ...cors, 'content-type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
const readBody = (req) => new Promise((ok) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => ok(d)); });
const bearerRole = (req) => { try { const t = (req.headers.authorization || '').replace('Bearer ', '').split('.')[1]; return roleFromId(JSON.parse(Buffer.from(t, 'base64url').toString()).sub); } catch { return null; } };

// The parts of the database the closing screens and activity log rely on, without its safety rules.
const logs = [];
const log = (action, entity_type, entity_id, description, before_data = null, after_data = null) =>
  logs.unshift({ id: require('crypto').randomUUID(), occurred_at: new Date().toISOString(), action, entity_type, entity_id, description, before_data, after_data });
const rowOf = ({ meat_options, stock_movements, closing_batch_counts, ...row }) => ({ ...row });
const balance = (batch, date) => batch.stock_movements.filter((m) => m.business_date <= date).reduce((sum, m) => sum + m.quantity_delta, 0);

function closeDay(date, counts, note) {
  const closing = { id: require('crypto').randomUUID(), business_date: date, version: 1 + Math.max(0, ...closings.filter((c) => c.business_date === date).map((c) => c.version)), status: 'closed', closed_at: new Date().toISOString(), note: note || null, reopen_reason: null, closing_batch_counts: [] };
  for (const count of counts) {
    const group = batches.filter((b) => !b.deleted_at && b.production_date <= date && b.menu_name_snapshot === count.menu_name_snapshot && b.meat_option_id === count.meat_option_id)
      .sort((a, b) => a.production_date.localeCompare(b.production_date) || a.created_at.localeCompare(b.created_at));
    const expected = group.map((b) => balance(b, date));
    const total = expected.reduce((sum, value) => sum + value, 0);
    let toSell = Math.max(total - count.physical_quantity, 0);
    group.forEach((batch, index) => {
      const sold = Math.min(expected[index], toSell); toSell -= sold;
      const extra = index === group.length - 1 ? Math.max(count.physical_quantity - total, 0) : 0;
      closing.closing_batch_counts.push({ daily_closing_id: closing.id, production_batch_id: batch.id, expected_quantity: expected[index], physical_remaining_quantity: expected[index] - sold + extra, calculated_sold_quantity: sold, stock_adjustment_quantity: extra, adjustment_reason: extra ? count.adjustment_reason : null, production_batches: { menu_name_snapshot: batch.menu_name_snapshot, meat_option_id: batch.meat_option_id } });
      if (extra - sold) batch.stock_movements.push({ business_date: date, quantity_delta: extra - sold, closing_id: closing.id });
    });
  }
  closings.unshift(closing);
  log('created', 'daily_closings', closing.id, 'Created Daily closing ' + date, null, rowOf(closing));
  log('closed', 'daily_closing', closing.id, 'Closed day ' + date, null, { business_date: date, version: closing.version });
  return closing.id;
}

function reopenDay(date, reason) {
  const closing = closings.find((c) => c.business_date === date && c.status === 'closed');
  if (!closing) return false;
  const before = rowOf(closing);
  Object.assign(closing, { status: 'reopened', reopen_reason: reason });
  for (const batch of batches) batch.stock_movements = batch.stock_movements.filter((m) => m.closing_id !== closing.id);
  log('updated', 'daily_closings', closing.id, 'Updated Daily closing ' + date, before, rowOf(closing));
  return true;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`); const p = url.pathname;
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  const body = await readBody(req);
  if (p === '/auth/v1/token') {
    let creds = {}; try { creds = JSON.parse(body || '{}'); } catch { /* form body */ }
    const grant = url.searchParams.get('grant_type');
    if (grant === 'refresh_token') { const role = String(creds.refresh_token || '').replace('demo-', ''); return ROLES.includes(role) ? send(res, 200, sessionFor(role)) : send(res, 400, { error: 'invalid_grant', error_description: 'Invalid refresh token' }); }
    const role = String(creds.email || '').split('@')[0];
    if (ROLES.includes(role) && String(creds.email).endsWith('@example.test') && creds.password === PASSWORD) return send(res, 200, sessionFor(role));
    return send(res, 400, { error: 'invalid_grant', error_code: 'invalid_credentials', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' });
  }
  if (p === '/auth/v1/user') { const role = bearerRole(req); return role ? send(res, 200, userFor(role)) : send(res, 401, { msg: 'invalid token' }); }
  if (p === '/auth/v1/logout') { res.writeHead(204, cors); return res.end(); }
  if (p === '/rest/v1/rpc/close_canteen_day') { let i = {}; try { i = JSON.parse(body || '{}'); } catch { /* ignore */ } return send(res, 200, i.p_business_date ? closeDay(i.p_business_date, i.p_counts || [], i.p_note) : null); }
  if (p === '/rest/v1/rpc/reopen_canteen_day') { let i = {}; try { i = JSON.parse(body || '{}'); } catch { /* ignore */ } return reopenDay(i.p_business_date, i.p_reason) ? send(res, 200, null) : send(res, 400, { message: 'This day is not closed.' }); }
  if (p === '/rest/v1/rpc/correct_production_batch') {
    let i = {}; try { i = JSON.parse(body || '{}'); } catch { /* ignore */ }
    const batch = batches.find((b) => b.id === i.p_batch_id); const meat = meats.find((m) => m.id === i.p_meat_option_id);
    if (!batch || !meat || !(i.p_quantity_produced >= 1)) return send(res, 400, { message: 'Choose an active meat option.' });
    const before = rowOf(batch); const delta = i.p_quantity_produced - batch.quantity_produced;
    Object.assign(batch, { meat_option_id: meat.id, meat_options: { name: meat.name }, quantity_produced: i.p_quantity_produced });
    if (delta) batch.stock_movements.push({ business_date: batch.production_date, quantity_delta: delta });
    log('updated', 'production_batches', batch.id, 'Updated Production batch ' + batch.id.slice(0, 8), before, rowOf(batch));
    return send(res, 200, null);
  }
  if (p === '/rest/v1/rpc/save_housekeeping_days') {
    let i = {}; try { i = JSON.parse(body || '{}'); } catch { /* ignore */ }
    for (const day of i.p_days || []) {
      for (let n = housekeeping.length - 1; n >= 0; n--) if (housekeeping[n].hotel === day.hotel && housekeeping[n].weekday === day.weekday) housekeeping.splice(n, 1);
      for (const s of day.slots) housekeeping.push({ hotel: day.hotel, weekday: day.weekday, room: s.room, start_time: s.start + ':00', end_time: s.end + ':00' });
    }
    return send(res, 200, null);
  }
  if (p.startsWith('/rest/v1/rpc/')) return send(res, 200, null);
  if (p.startsWith('/rest/v1/')) {
    const table = p.replace('/rest/v1/', '');
    if (table === 'production_batches' && req.method === 'POST') { // recording production works in the demo and is kept until the backend restarts
      let input = {}; try { input = JSON.parse(body || '{}'); } catch { /* ignore */ }
      const menu = menus.find((m) => m.id === input.menu_id); const meat = meats.find((m) => m.id === input.meat_option_id);
      if (menu && meat) {
        batches.unshift({ id: require('crypto').randomUUID(), menu_id: menu.id, production_date: input.production_date, created_at: new Date().toISOString(), menu_name_snapshot: menu.name, meat_option_id: meat.id, meat_options: { name: meat.name }, quantity_produced: Number(input.quantity_produced), expiry_date: input.expiry_date, notes: input.notes || null, deleted_at: null, stock_movements: [{ business_date: input.production_date, quantity_delta: Number(input.quantity_produced) }] });
        log('created', 'production_batches', batches[0].id, 'Created Production batch ' + batches[0].id.slice(0, 8), null, rowOf(batches[0]));
      }
      return send(res, 201, menu && meat ? [{ id: batches[0].id }] : []);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, req.method === 'POST' ? 201 : 204, req.method === 'POST' ? [] : undefined); // writes are accepted but not stored
    let rows;
    if (table === 'app_members') { const eq = (url.searchParams.get('user_id') || '').replace('eq.', ''); rows = eq ? [memberFor(roleFromId(eq) || 'front')] : ROLES.map(memberFor); }
    else if (table === 'daily_closings') {
      rows = closings.filter((r) => { for (const v of url.searchParams.getAll('business_date')) { if (v.startsWith('eq.') && r.business_date !== v.slice(3)) return false; if (v.startsWith('gte.') && r.business_date < v.slice(4)) return false; if (v.startsWith('lte.') && r.business_date > v.slice(4)) return false; } return true; }).sort((a, b) => b.version - a.version);
    }
    else if (table === 'closing_batch_counts') {
      const ids = url.searchParams.get('daily_closing_id') || '';
      rows = closings.filter((c) => ids.includes(c.id)).flatMap((c) => c.closing_batch_counts);
    }
    else if (table === 'activity_logs') {
      const type = (url.searchParams.get('entity_type') || '').replace('eq.', ''); const after = (url.searchParams.get('occurred_at') || '').replace('gt.', '');
      rows = logs.filter((r) => (!type || r.entity_type === type) && (!after || r.occurred_at > after));
    }
    else if (table === 'production_batches') {
      rows = (url.searchParams.get('stock_movements.business_date') || '').startsWith('gt.') ? [] : batches.filter((r) => {
        for (const key of ['menu_id', 'meat_option_id']) { const v = url.searchParams.get(key); if (v && v.startsWith('eq.') && r[key] !== v.slice(3)) return false; }
        for (const v of url.searchParams.getAll('production_date')) { if (v.startsWith('eq.') && r.production_date !== v.slice(3)) return false; if (v.startsWith('gte.') && r.production_date < v.slice(4)) return false; if (v.startsWith('lte.') && r.production_date > v.slice(4)) return false; }
        return true;
      });
    }
    else if (table === 'v_stock_by_batch') { // lets the Waste page pick a menu and meat in the demo; every batch is treated as fully in stock
      rows = batches.filter((b) => !b.deleted_at).map((b) => ({ id: b.id, menu_id: b.menu_id, menu_name: b.menu_name_snapshot + (b.meat_options ? ' · ' + b.meat_options.name : ''), production_date: b.production_date, expiry_date: b.expiry_date, quantity_remaining: b.quantity_produced, created_at: b.created_at }));
    }
    else rows = tables[table] || [];
    // Honour limit/offset: "latest closing" asks for one row and fails if it gets two.
    const offset = Number(url.searchParams.get('offset')) || 0; const limit = Number(url.searchParams.get('limit')) || rows.length;
    rows = rows.slice(offset, offset + limit);
    const wantsObject =(req.headers.accept || '').includes('vnd.pgrst.object');
    return send(res, 200, wantsObject ? rows[0] ?? null : rows);
  }
  send(res, 200, []);
}).listen(PORT, '127.0.0.1', () => console.log(`demo backend on http://localhost:${PORT} (password ${PASSWORD})`));
