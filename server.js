'use strict';
/*
 * GREEN VILLAGE — server
 * Express + (PostgreSQL via DATABASE_URL | local SQLite fallback via node:sqlite)
 * All points/level state is server-side. Clients never set points or levels directly.
 *
 * Auth model:
 *  - Admin: password from ADMIN_PASSWORD env var -> signed session cookie.
 *  - Resident: admin creates resident -> house + one-time claim code (only its
 *    SHA-256 hash is stored). Resident claims with name + YouTube handle + code,
 *    then logs in with name + code to edit only their own house.
 *    (No Google OAuth: that needs a Google Cloud project + verified app.
 *     The claim code is the ownership proof — the admin hands it to the
 *     commenter he recognises.)
 *
 * Upgrade model: SPEND-TO-UPGRADE. `thresholds[i]` = points cost to upgrade
 * TO level i+1 (thresholds[0] = 0, level 1 is free). Upgrading deducts the
 * cost from the resident balance. Admin can edit the table.
 */
const express = require('express');
const crypto = require('crypto');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const DEFAULT_THRESHOLDS = [0,100,250,400,600,850,1150,1500,1900,2400,3000,3700,4500,5400,6400,7500,8800,10300,12000,14000];

/* ---------------- database layer ---------------- */
let db; // { query(sql, params) -> Promise<rows>, exec(sql) }
async function initDb() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false },
    });
    db = {
      kind: 'postgres',
      query: async (sql, params = []) => (await pool.query(sql.replace(/\?/g, (m, off, s) => '$' + (s.slice(0, off).split('?').length)), params)).rows,
      exec: async (sql) => { await pool.query(sql); },
    };
  } else {
    const { DatabaseSync } = require('node:sqlite');
    const file = process.env.SQLITE_PATH || path.join(__dirname, 'green-village.db');
    const sqlite = new DatabaseSync(file);
    db = {
      kind: 'sqlite',
      query: async (sql, params = []) => sqlite.prepare(sql).all(...params),
      exec: async (sql) => { sqlite.exec(sql); },
    };
    console.log('[db] DATABASE_URL not set — using local SQLite at', file);
  }
  await db.exec(`CREATE TABLE IF NOT EXISTS residents (
    id INTEGER PRIMARY KEY ${db.kind === 'postgres' ? 'GENERATED ALWAYS AS IDENTITY' : 'AUTOINCREMENT'},
    name TEXT NOT NULL UNIQUE,
    youtube_handle TEXT DEFAULT '',
    claim_code_hash TEXT NOT NULL,
    claimed INTEGER NOT NULL DEFAULT 0,
    points INTEGER NOT NULL DEFAULT 0,
    total_earned INTEGER NOT NULL DEFAULT 0,
    level INTEGER NOT NULL DEFAULT 1,
    wall_color TEXT DEFAULT '#f3e5c8',
    roof_color TEXT DEFAULT '#b5542d',
    plot INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT ''
  )`);
  await db.exec(`CREATE TABLE IF NOT EXISTS point_events (
    id INTEGER PRIMARY KEY ${db.kind === 'postgres' ? 'GENERATED ALWAYS AS IDENTITY' : 'AUTOINCREMENT'},
    resident_id INTEGER NOT NULL,
    delta INTEGER NOT NULL,
    note TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT ''
  )`);
  await db.exec(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const rows = await db.query('SELECT value FROM settings WHERE key = ?', ['thresholds']);
  if (!rows.length) {
    await db.query('INSERT INTO settings (key, value) VALUES (?, ?)', ['thresholds', JSON.stringify(DEFAULT_THRESHOLDS)]);
  }
}
async function getThresholds() {
  const rows = await db.query('SELECT value FROM settings WHERE key = ?', ['thresholds']);
  try { const t = JSON.parse(rows[0].value); if (Array.isArray(t) && t.length === 20) return t.map(Number); } catch (e) {}
  return DEFAULT_THRESHOLDS.slice();
}

/* ---------------- helpers ---------------- */
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function timingSafeEq(a, b) {
  const ba = Buffer.from(sha256(a)), bb = Buffer.from(sha256(b));
  return crypto.timingSafeEqual(ba, bb);
}
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return body + '.' + sig;
}
function verify(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expect = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (p.exp && Date.now() > p.exp) return null;
    return p;
  } catch (e) { return null; }
}
function session(req) {
  const cookie = req.headers.cookie || '';
  const m = cookie.match(/(?:^|;\s*)gv_session=([^;]+)/);
  return m ? verify(decodeURIComponent(m[1])) : null;
}
function setSession(res, payload) {
  const token = sign({ ...payload, exp: Date.now() + 30 * 24 * 3600 * 1000 });
  res.setHeader('Set-Cookie', `gv_session=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${30 * 24 * 3600}; SameSite=Lax`);
}
function clearSession(res) {
  res.setHeader('Set-Cookie', 'gv_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax');
}
// simple login rate limit: 10 failures / 10 min / IP+name
const loginFails = new Map();
function rateLimited(key) {
  const now = Date.now();
  const arr = (loginFails.get(key) || []).filter((t) => now - t < 10 * 60 * 1000);
  loginFails.set(key, arr);
  return arr.length >= 10;
}
function noteFail(key) {
  const arr = loginFails.get(key) || [];
  arr.push(Date.now());
  loginFails.set(key, arr);
}
function genClaimCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 8; i++) code += chars[crypto.randomInt(chars.length)];
  return code.slice(0, 4) + '-' + code.slice(4);
}
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const cleanName = (n) => String(n || '').trim().slice(0, 60);
const cleanHandle = (h) => String(h || '').trim().replace(/^@/, '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40);
const cleanColor = (c, dflt) => (/^#[0-9a-fA-F]{6}$/.test(String(c || '')) ? String(c) : dflt);

function publicResident(r) {
  return {
    id: r.id, name: r.name, youtubeHandle: r.youtube_handle || '',
    claimed: !!r.claimed, points: r.points, totalEarned: r.total_earned,
    level: r.level, wallColor: r.wall_color, roofColor: r.roof_color, plot: r.plot,
  };
}
async function nextPlot() {
  const rows = await db.query('SELECT plot FROM residents');
  const used = new Set(rows.map((r) => r.plot));
  let p = 0; while (used.has(p)) p++;
  return p;
}

/* ---------------- app ---------------- */
const app = express();
app.use(express.json({ limit: '64kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const requireAdmin = (req, res, next) => {
  const s = session(req);
  if (!s || s.role !== 'admin') return res.status(401).json({ error: 'غير مصرح — سجل دخول الأدمن أولاً' });
  next();
};
const requireResident = (req, res, next) => {
  const s = session(req);
  if (!s || s.role !== 'resident') return res.status(401).json({ error: 'سجل دخولك ببيتك أولاً' });
  req.residentId = s.id;
  next();
};
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(e); res.status(500).json({ error: 'حدث خطأ في الخادم' }); });

app.get('/api/state', wrap(async (req, res) => {
  const rows = await db.query('SELECT * FROM residents ORDER BY plot ASC');
  const thresholds = await getThresholds();
  const s = session(req);
  res.json({
    villageName: 'GREEN VILLAGE',
    residents: rows.map(publicResident),
    thresholds,
    totalResidents: rows.length,
    totalPoints: rows.reduce((a, r) => a + r.total_earned, 0),
    me: s ? { role: s.role, id: s.id || null } : null,
  });
}));

/* ---- admin ---- */
app.post('/api/admin/login', (req, res) => {
  const key = req.ip + ':admin';
  if (rateLimited(key)) return res.status(429).json({ error: 'محاولات كثيرة — انتظر قليلاً' });
  if (!ADMIN_PASSWORD) return res.status(500).json({ error: 'ADMIN_PASSWORD غير مضبوط في إعدادات الخادم' });
  if (!timingSafeEq(req.body.password || '', ADMIN_PASSWORD)) {
    noteFail(key);
    return res.status(401).json({ error: 'كلمة المرور غير صحيحة' });
  }
  setSession(res, { role: 'admin' });
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => { clearSession(res); res.json({ ok: true }); });

app.post('/api/admin/residents', requireAdmin, wrap(async (req, res) => {
  const name = cleanName(req.body.name);
  if (!name) return res.status(400).json({ error: 'اكتب اسم الساكن' });
  const existing = await db.query('SELECT id FROM residents WHERE name = ?', [name]);
  if (existing.length) return res.status(409).json({ error: 'يوجد ساكن بهذا الاسم بالفعل' });
  const code = genClaimCode();
  const plot = await nextPlot();
  await db.query(
    'INSERT INTO residents (name, claim_code_hash, plot, created_at) VALUES (?, ?, ?, ?)',
    [name, sha256(normCode(code)), plot, new Date().toISOString()]
  );
  const rows = await db.query('SELECT * FROM residents WHERE name = ?', [name]);
  res.json({ resident: publicResident(rows[0]), claimCode: code });
}));

app.delete('/api/admin/residents/:id', requireAdmin, wrap(async (req, res) => {
  await db.query('DELETE FROM point_events WHERE resident_id = ?', [Number(req.params.id)]);
  await db.query('DELETE FROM residents WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
}));

app.post('/api/admin/residents/:id/points', requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const delta = Math.trunc(Number(req.body.delta));
  if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 100000) {
    return res.status(400).json({ error: 'قيمة نقاط غير صالحة' });
  }
  const rows = await db.query('SELECT * FROM residents WHERE id = ?', [id]);
  if (!rows.length) return res.status(404).json({ error: 'الساكن غير موجود' });
  const r = rows[0];
  const newPoints = Math.max(0, r.points + delta);
  const applied = newPoints - r.points;
  const newEarned = r.total_earned + Math.max(0, applied);
  await db.query('UPDATE residents SET points = ?, total_earned = ? WHERE id = ?', [newPoints, newEarned, id]);
  await db.query('INSERT INTO point_events (resident_id, delta, note, created_at) VALUES (?, ?, ?, ?)',
    [id, applied, String(req.body.note || '').slice(0, 200), new Date().toISOString()]);
  const after = await db.query('SELECT * FROM residents WHERE id = ?', [id]);
  res.json({ resident: publicResident(after[0]), applied });
}));

app.post('/api/admin/residents/:id/reset-code', requireAdmin, wrap(async (req, res) => {
  const code = genClaimCode();
  await db.query('UPDATE residents SET claim_code_hash = ? WHERE id = ?', [sha256(normCode(code)), Number(req.params.id)]);
  res.json({ claimCode: code });
}));

app.post('/api/admin/residents/:id/reset-house', requireAdmin, wrap(async (req, res) => {
  await db.query('UPDATE residents SET level = 1 WHERE id = ?', [Number(req.params.id)]);
  res.json({ ok: true });
}));

app.post('/api/admin/thresholds', requireAdmin, wrap(async (req, res) => {
  const t = req.body.thresholds;
  if (!Array.isArray(t) || t.length !== 20 || t.some((v) => !Number.isFinite(Number(v)) || Number(v) < 0)) {
    return res.status(400).json({ error: 'جدول مستويات غير صالح (20 قيمة)' });
  }
  const clean = t.map((v) => Math.trunc(Number(v)));
  clean[0] = 0;
  await db.query('UPDATE settings SET value = ? WHERE key = ?', [JSON.stringify(clean), 'thresholds']);
  res.json({ thresholds: clean });
}));

app.get('/api/admin/events', requireAdmin, wrap(async (req, res) => {
  const rows = await db.query(
    'SELECT e.delta, e.note, e.created_at, r.name FROM point_events e JOIN residents r ON r.id = e.resident_id ORDER BY e.id DESC LIMIT 100'
  );
  res.json({ events: rows });
}));

/* ---- resident ---- */
async function findByNameCode(name, code) {
  const rows = await db.query('SELECT * FROM residents WHERE name = ?', [cleanName(name)]);
  if (!rows.length) return null;
  const given = Buffer.from(sha256(normCode(code)));
  const stored = Buffer.from(rows[0].claim_code_hash);
  if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) return null;
  return rows[0];
}
app.post('/api/resident/claim', wrap(async (req, res) => {
  const key = req.ip + ':' + cleanName(req.body.name);
  if (rateLimited(key)) return res.status(429).json({ error: 'محاولات كثيرة — انتظر قليلاً' });
  const r = await findByNameCode(req.body.name, req.body.code);
  if (!r) { noteFail(key); return res.status(401).json({ error: 'الاسم أو كود التفعيل غير صحيح' }); }
  const handle = cleanHandle(req.body.youtubeHandle);
  await db.query('UPDATE residents SET claimed = 1, youtube_handle = ? WHERE id = ?', [handle, r.id]);
  setSession(res, { role: 'resident', id: r.id });
  const after = await db.query('SELECT * FROM residents WHERE id = ?', [r.id]);
  res.json({ resident: publicResident(after[0]) });
}));
app.post('/api/resident/login', wrap(async (req, res) => {
  const key = req.ip + ':' + cleanName(req.body.name);
  if (rateLimited(key)) return res.status(429).json({ error: 'محاولات كثيرة — انتظر قليلاً' });
  const r = await findByNameCode(req.body.name, req.body.code);
  if (!r) { noteFail(key); return res.status(401).json({ error: 'الاسم أو الكود غير صحيح' }); }
  setSession(res, { role: 'resident', id: r.id });
  res.json({ resident: publicResident(r) });
}));
app.post('/api/resident/upgrade', requireResident, wrap(async (req, res) => {
  const rows = await db.query('SELECT * FROM residents WHERE id = ?', [req.residentId]);
  if (!rows.length) return res.status(404).json({ error: 'البيت غير موجود' });
  const r = rows[0];
  if (r.level >= 20) return res.status(400).json({ error: 'وصلت لأعلى مستوى — القصر الملكي!' });
  const thresholds = await getThresholds();
  const cost = thresholds[r.level]; // cost to reach level+1
  if (r.points < cost) return res.status(400).json({ error: `تحتاج ${cost} نقطة للتطوير، معك ${r.points}` });
  await db.query('UPDATE residents SET points = ?, level = ? WHERE id = ?', [r.points - cost, r.level + 1, r.id]);
  await db.query('INSERT INTO point_events (resident_id, delta, note, created_at) VALUES (?, ?, ?, ?)',
    [r.id, -cost, 'تطوير البيت للمستوى ' + (r.level + 1), new Date().toISOString()]);
  const after = await db.query('SELECT * FROM residents WHERE id = ?', [r.id]);
  res.json({ resident: publicResident(after[0]) });
}));
app.post('/api/resident/colors', requireResident, wrap(async (req, res) => {
  const wall = cleanColor(req.body.wallColor, '#f3e5c8');
  const roof = cleanColor(req.body.roofColor, '#b5542d');
  await db.query('UPDATE residents SET wall_color = ?, roof_color = ? WHERE id = ?', [wall, roof, req.residentId]);
  const rows = await db.query('SELECT * FROM residents WHERE id = ?', [req.residentId]);
  res.json({ resident: publicResident(rows[0]) });
}));

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

initDb().then(() => {
  app.listen(PORT, () => console.log(`GREEN VILLAGE running on port ${PORT} (db: ${db.kind})`));
}).catch((e) => { console.error('DB init failed:', e); process.exit(1); });
