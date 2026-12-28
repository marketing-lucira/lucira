// GOYOYO JINN dashboard on Cloud Run: why walk-ins leave without buying, for Goyoyo and Jinn stores.
// Login: ID from DASH_USER, password from Secret Manager as DASH_PASSWORD.
// Data is read live from BigQuery (lucirajewelry-prod.goyoyo and .jinn) and cached for 10 minutes.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { BigQuery } = require('@google-cloud/bigquery');

const USER = (process.env.DASH_USER || '').trim();
const PASSWORD = (process.env.DASH_PASSWORD || '').trim();
if (!USER || !PASSWORD) { console.error('DASH_USER or DASH_PASSWORD is not set'); process.exit(1); }

const PROJECT = 'lucirajewelry-prod';
const LOCATION = 'asia-south1';
const CACHE_MS = 10 * 60 * 1000;
const COOKIE = 'gj_session';
const SESSION_DAYS = 30;

const bq = new BigQuery({ projectId: PROJECT });
const QUERIES = require('./queries.json');
const DEEP = require('./deep-sql');
const PAGE = fs.readFileSync(path.join(__dirname, 'public', 'index.html'));
const LOGIN = fs.readFileSync(path.join(__dirname, 'public', 'login.html'), 'utf8');
// Data source document: a page and the same content as a Word file. Both need sign-in.
const DOC_PAGE = fs.readFileSync(path.join(__dirname, 'public', 'data-sources.html'));
const DOC_FILE = fs.readFileSync(path.join(__dirname, 'public', 'data-sources.docx'));

// Session token: HMAC of a fixed label with the password, so changing the password logs everyone out.
const TOKEN = crypto.createHmac('sha256', PASSWORD).update('goyoyo-jinn-session-v1:' + USER).digest('hex');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
// ID is compared without case; password exactly.
const loginOk = (id, pw) => {
  const a = crypto.timingSafeEqual(sha(String(id).trim().toLowerCase()), sha(USER.toLowerCase()));
  const b = crypto.timingSafeEqual(sha(pw), sha(PASSWORD));
  return a && b;
};

const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const signedIn = (req) => {
  const t = cookies(req)[COOKIE] || '';
  return t.length === TOKEN.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(TOKEN));
};

// Slow down guessing: after 5 wrong tries from one address, wait; after 10, lock for 15 minutes.
const fails = new Map();
const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

const BASE_HEADERS = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow'
};
const send = (res, code, body, headers = {}) => { res.writeHead(code, { ...BASE_HEADERS, ...headers }); res.end(body); };
const loginPage = (msg) => LOGIN.replace('<!--MSG-->', msg ? `<p class="err">${msg}</p>` : '');

// ---- data ----
const plain = (v) => {
  if (v && typeof v === 'object' && 'value' in v) return v.value; // BigQuery DATE/DATETIME/TIMESTAMP wrappers
  if (typeof v === 'bigint') return Number(v);
  return v;
};
// One cache entry per date range; the oldest is dropped past 40 ranges.
const cache = new Map();
const inflight = new Map();
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (d) => DAY.test(d) && !isNaN(Date.parse(d + 'T00:00:00Z'));
async function loadData(from, to) {
  const key = from + '|' + to;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    const out = {};
    const params = { date_from: BigQuery.date(from), date_to: BigQuery.date(to) };
    await Promise.all(Object.entries(QUERIES).map(async ([id, sql]) => {
      const [rows] = await bq.query({ query: sql, location: LOCATION, params });
      out[id] = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, plain(v)])));
      // A customer's mobile (_mob) becomes the same salted id the customer search uses, so numbers never reach the page.
      out[id].forEach((r) => { if ('_mob' in r) { r.id = crypto.createHash('sha256').update(TOKEN + String(r._mob)).digest('hex'); delete r._mob; } });
    }));
    const entry = { at: Date.now(), data: out };
    cache.delete(key); cache.set(key, entry);
    while (cache.size > 40) cache.delete(cache.keys().next().value);
    return entry;
  })();
  inflight.set(key, p);
  try { return await p; } finally { inflight.delete(key); }
}

const readBody = (req) => new Promise((resolve, reject) => {
  let s = '';
  req.on('data', (d) => { s += d; if (s.length > 10000) { reject(new Error('too large')); req.destroy(); } });
  req.on('end', () => resolve(s));
  req.on('error', reject);
});

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/healthz') return send(res, 200, 'ok');

    if (url.pathname === '/login' && req.method === 'POST') {
      const ip = clientIp(req);
      const f = fails.get(ip) || { n: 0, until: 0 };
      if (f.until > Date.now()) return send(res, 429, loginPage('Too many wrong tries. Try again in 15 minutes.'), { 'Content-Type': 'text/html; charset=utf-8' });
      const body = new URLSearchParams(await readBody(req));
      if (loginOk(body.get('id') || '', body.get('password') || '')) {
        fails.delete(ip);
        return send(res, 303, '', {
          'Set-Cookie': `${COOKIE}=${TOKEN}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`,
          Location: '/'
        });
      }
      f.n += 1;
      if (f.n >= 10) { f.until = Date.now() + 15 * 60 * 1000; f.n = 0; }
      fails.set(ip, f);
      if (f.n >= 5) await new Promise((r) => setTimeout(r, 2000));
      return send(res, 401, loginPage('Wrong ID or password.'), { 'Content-Type': 'text/html; charset=utf-8' });
    }

    if (url.pathname === '/logout') {
      return send(res, 303, '', { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`, Location: '/' });
    }

    if (!signedIn(req)) {
      if (url.pathname.startsWith('/api/')) return send(res, 401, JSON.stringify({ error: 'signed out' }), { 'Content-Type': 'application/json' });
      return send(res, 200, loginPage(''), { 'Content-Type': 'text/html; charset=utf-8' });
    }

    if (url.pathname === '/api/data') {
      const from = url.searchParams.get('from') || '2000-01-01';
      const to = url.searchParams.get('to') || '2100-12-31';
      if (!validDay(from) || !validDay(to) || from > to) return send(res, 400, JSON.stringify({ error: 'bad dates' }), { 'Content-Type': 'application/json' });
      const c = await loadData(from, to);
      return send(res, 200, JSON.stringify({ loaded_at: new Date(c.at).toISOString(), from, to, data: c.data }), { 'Content-Type': 'application/json; charset=utf-8' });
    }

    // Product deep dive: find a customer by mobile or name, then their bills and Jinn visits.
    // The customer id is a salted hash, so full mobile numbers never reach the page.
    if (url.pathname === '/api/customer') {
      const json = (code, o) => send(res, code, JSON.stringify(o), { 'Content-Type': 'application/json; charset=utf-8' });
      const rows = async (query, params) => (await bq.query({ query, location: LOCATION, params }))[0]
        .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, plain(v)])));
      const id = url.searchParams.get('id') || '';
      if (id) {
        if (!/^[0-9a-f]{64}$/.test(id)) return json(400, { error: 'bad id' });
        const [lines, visits] = await Promise.all([rows(DEEP.STORY_LINES, { salt: TOKEN, id }), rows(DEEP.STORY_VISITS, { salt: TOKEN, id })]);
        return json(200, { lines, visits });
      }
      const q = String(url.searchParams.get('q') || '').trim().slice(0, 40);
      const digits = q.replace(/\D/g, '');
      const name = /[a-z]/i.test(q) ? q.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim() : '';
      if (digits.length >= 10) return json(200, { found: await rows(DEEP.SEARCH, { salt: TOKEN, mob: digits.slice(-10), name: '' }) });
      if (name.length >= 3) return json(200, { found: await rows(DEEP.SEARCH, { salt: TOKEN, mob: '', name }) });
      return json(400, { error: 'Type the full 10-digit mobile number, or at least 3 letters of the name.' });
    }

    if (url.pathname === '/' || url.pathname === '/index.html') return send(res, 200, PAGE, { 'Content-Type': 'text/html; charset=utf-8' });
    if (url.pathname === '/data-sources') return send(res, 200, DOC_PAGE, { 'Content-Type': 'text/html; charset=utf-8' });
    if (url.pathname === '/data-sources.docx') return send(res, 200, DOC_FILE, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': 'attachment; filename="Goyoyo Jinn dashboard - data sources.docx"'
    });

    return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
  } catch (e) {
    console.error(e);
    if (url.pathname.startsWith('/api/')) return send(res, 500, JSON.stringify({ error: 'Could not read BigQuery' }), { 'Content-Type': 'application/json' });
    return send(res, 500, 'Something went wrong', { 'Content-Type': 'text/plain' });
  }
}).listen(process.env.PORT || 8080, () => console.log('listening'));
