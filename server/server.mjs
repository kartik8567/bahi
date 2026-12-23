// Bahi sync server: zero dependencies (Node >= 22.5, uses built-in node:sqlite).
//   node server/server.mjs            -> http://localhost:8787
//   PORT=9000 DB=/data/bahi.db node server/server.mjs
//
// Multi-tenant: each shop has an id + secret key. Devices push changed records
// and pull everything after their cursor. Conflicts on the same record resolve
// last-writer-wins by (updatedAt, deviceId); vouchers / stock / money are
// append-only facts, so concurrent billing on many devices never conflicts.
//
// SaaS: every shop has a plan and a "valid until" date. New sign-ups get a free trial.
// When it runs out the shop gets a short grace period, then the server stops accepting
// new records (reading and exporting always keep working). You manage customers at /admin
// (sign in with the admin key) or let a Razorpay webhook extend them automatically.
//
// Scaling path: this file is intentionally small. The same protocol maps 1:1
// onto Postgres (changes table partitioned by shop_id) behind any HTTP host.

import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join, extname, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const DAY = 86400000
// Plans. maxUsers = staff logins. The prices are placeholders used for the admin's revenue estimate: set your own.
const PLANS = {
  // price = rupees a month (India), usd = dollars a month (United States). Placeholders: set your own.
  trial:    { label: 'Free trial', price: 0,    usd: 0,  maxUsers: 3 },
  starter:  { label: 'Starter',    price: 499,  usd: 29, maxUsers: 2 },
  business: { label: 'Business',   price: 999,  usd: 59, maxUsers: 6 },
  pro:      { label: 'Pro',        price: 1999, usd: 99, maxUsers: 25 },
}
const TRIAL_DAYS = Number(process.env.TRIAL_DAYS || 14)
const GRACE_DAYS = Number(process.env.GRACE_DAYS || 3)
const PORT = Number(process.env.PORT || 8787)
const DIST = resolve(process.env.DIST || join(here, '..', 'dist'))
const db = new DatabaseSync(process.env.DB || join(here, 'bahi-sync.db'))

db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS shops (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS changes (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    shop_id TEXT NOT NULL, tbl TEXT NOT NULL, rec_id TEXT NOT NULL,
    updated_at INTEGER NOT NULL, device_id TEXT NOT NULL, data TEXT NOT NULL,
    UNIQUE (shop_id, tbl, rec_id)
  );
  CREATE INDEX IF NOT EXISTS changes_pull ON changes (shop_id, seq);
  CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, shop_id TEXT NOT NULL, at INTEGER NOT NULL,
    amount REAL NOT NULL, plan TEXT NOT NULL, months INTEGER NOT NULL, source TEXT NOT NULL, ref TEXT NOT NULL DEFAULT ''
  );
  CREATE UNIQUE INDEX IF NOT EXISTS payments_ref ON payments (source, ref) WHERE ref <> '';
`)
if (!new Set(db.prepare('PRAGMA table_info(payments)').all().map(c => c.name)).has('currency')) db.exec('ALTER TABLE payments ADD COLUMN currency TEXT')
// older databases: add the subscription columns once
const cols = new Set(db.prepare('PRAGMA table_info(shops)').all().map(c => c.name))
for (const [c, t] of [['plan', 'TEXT'], ['valid_until', 'INTEGER'], ['suspended', 'INTEGER DEFAULT 0'], ['phone', 'TEXT'], ['note', 'TEXT'], ['last_sync', 'INTEGER'], ['ref', 'TEXT'], ['currency', 'TEXT']])
  if (!cols.has(c)) db.exec(`ALTER TABLE shops ADD COLUMN ${c} ${t}`)
// shops that existed before plans were added keep working: they become Pro with no end date
db.exec(`UPDATE shops SET plan = 'pro', valid_until = 4102444800000 WHERE plan IS NULL`)

const cfg = {
  get: k => db.prepare('SELECT v FROM config WHERE k = ?').get(k)?.v,
  set: (k, v) => db.prepare('INSERT INTO config (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, v),
}
// The admin key opens /admin. Set ADMIN_KEY yourself, or one is made on first start and stored in the database.
let ADMIN_KEY = process.env.ADMIN_KEY || cfg.get('admin_key')
if (!ADMIN_KEY) {
  ADMIN_KEY = 'adm_' + randomBytes(18).toString('base64url'); cfg.set('admin_key', ADMIN_KEY)
  console.log('\n  Admin key (opens /admin, keep it private): ' + ADMIN_KEY + '\n  Show it again any time with: node server/server.mjs --show-admin-key\n')
}
if (process.argv.includes('--show-admin-key')) { console.log(ADMIN_KEY); process.exit(0) }
const PAY_URL = process.env.PAY_URL || ''           // your Razorpay payment page / link (rupee shops)
const PAY_URL_USD = process.env.PAY_URL_USD || ''   // your Stripe Payment Link (dollar shops); empty = they renew by email
/** The renewal link for one shop: its own currency's link, with the shop id attached so the payment webhook can find the shop. */
const payLink = (url, id) => url ? url + (url.includes('?') ? '&' : '?') + (/stripe\.com/.test(url) ? 'client_reference_id=' : 'shop=') + encodeURIComponent(id) : ''
const SUPPORT_PHONE = process.env.SUPPORT_PHONE || ''
const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL || ''
const STRIPE_SECRET = process.env.STRIPE_WEBHOOK_SECRET || ''   // Stripe webhook signing secret (whsec_…), for US customers
const WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET || ''

const TABLES = new Set(['business', 'items', 'batches', 'parties', 'vouchers', 'users', 'audit', 'routes', 'orders', 'visits', 'employees', 'shifts', 'punches', 'timeoff', 'pos', 'claims', 'followups', 'deliveries', 'counts'])
// the activity log is append-only: once a row is stored, no device can change or hide it
const APPEND_ONLY = new Set(['audit'])
const PAGE = 1000
const hash = s => createHash('sha256').update(s).digest('hex')
const safeEq = (x, y) => { const a = Buffer.from(String(x)), b = Buffer.from(String(y)); return a.length === b.length && timingSafeEqual(a, b) }

/** What the shop is allowed to do right now. 'locked' = the server stops taking new records (reading always works). */
const curOf = shop => (shop?.currency === 'USD' ? 'USD' : 'INR')
const priceOf = (plan, cur) => (cur === 'USD' ? PLANS[plan].usd : PLANS[plan].price)
function subscription(shop, now = Date.now()) {
  const plan = PLANS[shop.plan] ? shop.plan : 'trial'
  const validUntil = Number(shop.valid_until) || 0
  let status = 'active'
  if (shop.suspended) status = 'suspended'
  else if (now > validUntil + GRACE_DAYS * DAY) status = 'expired'
  else if (now > validUntil) status = 'grace'
  else if (plan === 'trial') status = 'trial'
  return {
    plan, planLabel: PLANS[plan].label, status, validUntil, maxUsers: PLANS[plan].maxUsers, currency: curOf(shop), price: priceOf(plan, curOf(shop)),
    daysLeft: Math.ceil((validUntil - now) / DAY), locked: status === 'suspended' || status === 'expired',
    payUrl: payLink(curOf(shop) === 'USD' ? PAY_URL_USD : PAY_URL, shop.id), support: SUPPORT_PHONE, supportEmail: SUPPORT_EMAIL,
  }
}
/** Add months to a shop: from today, or from its current end date if that is still in the future. */
function extend(shop, months, plan) {
  const base = Math.max(Number(shop.valid_until) || 0, Date.now())
  const d = new Date(base); d.setMonth(d.getMonth() + months)
  const p = plan && PLANS[plan] && plan !== 'trial' ? plan : (shop.plan === 'trial' ? 'starter' : shop.plan)
  q.setSub.run(p, d.getTime(), 0, shop.id)
  return q.shop.get(shop.id)
}
const hits = new Map() // sign-ups per IP, to stop someone minting thousands of free trials
function tooMany(ip, limit = 10) {
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 3600000)
  list.push(now); hits.set(ip, list)
  return list.length > limit
}
const adminOk = req => ADMIN_KEY && safeEq(String(req.headers['x-admin-key'] || ''), ADMIN_KEY)
const publicShop = r => {
  const sub = subscription(r)
  return { id: r.id, name: r.name, phone: r.phone || '', ref: r.ref || '', note: r.note || '', createdAt: r.created_at, lastSync: r.last_sync || 0, records: r.records ?? 0, ...sub }
}
const cleanRef = r => String(r || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32)
function newShop(name, plan, validUntil, phone = '', ref = '', currency = '') {
  const shopId = 'shop_' + randomBytes(6).toString('hex')
  const key = randomBytes(18).toString('base64url')
  db.prepare('INSERT INTO shops (id, name, key_hash, created_at, plan, valid_until, suspended, phone, ref, currency) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)')
    .run(shopId, String(name || 'My shop').slice(0, 120), hash(key), Date.now(), plan, validUntil, String(phone).slice(0, 20), cleanRef(ref), currency === 'USD' ? 'USD' : 'INR')
  return { shopId, key }
}

const q = {
  shop: db.prepare('SELECT * FROM shops WHERE id = ?'),
  addShop: db.prepare('INSERT INTO shops (id, name, key_hash, created_at) VALUES (?, ?, ?, ?)'),
  current: db.prepare('SELECT updated_at, device_id FROM changes WHERE shop_id = ? AND tbl = ? AND rec_id = ?'),
  del: db.prepare('DELETE FROM changes WHERE shop_id = ? AND tbl = ? AND rec_id = ?'),
  ins: db.prepare('INSERT INTO changes (shop_id, tbl, rec_id, updated_at, device_id, data) VALUES (?, ?, ?, ?, ?, ?)'),
  pull: db.prepare('SELECT seq, tbl, rec_id, updated_at, device_id, data FROM changes WHERE shop_id = ? AND seq > ? ORDER BY seq LIMIT ?'),
  touch: db.prepare('UPDATE shops SET last_sync = ? WHERE id = ?'),
  shops: db.prepare('SELECT s.*, (SELECT COUNT(*) FROM changes c WHERE c.shop_id = s.id) AS records FROM shops s ORDER BY s.created_at DESC'),
  setSub: db.prepare('UPDATE shops SET plan = ?, valid_until = ?, suspended = ? WHERE id = ?'),
  setKey: db.prepare('UPDATE shops SET key_hash = ? WHERE id = ?'),
  setMeta: db.prepare('UPDATE shops SET name = COALESCE(?, name), phone = COALESCE(?, phone), note = COALESCE(?, note) WHERE id = ?'),
  pay: db.prepare('INSERT INTO payments (shop_id, at, amount, plan, months, source, ref, currency) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
  pays: db.prepare('SELECT * FROM payments ORDER BY at DESC LIMIT 200'),
  paidTotal: db.prepare("SELECT COALESCE(SUM(amount), 0) AS n FROM payments WHERE at >= ? AND COALESCE(currency, 'INR') = ?"),
  stats: db.prepare('SELECT tbl, COUNT(*) n FROM changes WHERE shop_id = ? GROUP BY tbl'),
  payCount: db.prepare('SELECT COUNT(*) n FROM payments WHERE shop_id = ?'),
  delChanges: db.prepare('DELETE FROM changes WHERE shop_id = ?'),
  delPays: db.prepare('DELETE FROM payments WHERE shop_id = ?'),
  delShop: db.prepare('DELETE FROM shops WHERE id = ?'),
}

function auth(req) {
  const id = String(req.headers['x-shop'] || '')
  const key = String(req.headers['x-key'] || '')
  const shop = id && q.shop.get(id)
  if (!shop) return null
  const a = Buffer.from(hash(key)), b = Buffer.from(shop.key_hash)
  return a.length === b.length && timingSafeEqual(a, b) ? shop : null
}

function rawBody(req, limit = 20 * 1024 * 1024) {
  return new Promise((ok, fail) => {
    let size = 0
    const chunks = []
    req.on('data', c => { size += c.length; if (size > limit) { fail(new Error('too large')); req.destroy() } else chunks.push(c) })
    req.on('end', () => ok(Buffer.concat(chunks).toString('utf8')))
    req.on('error', fail)
  })
}
const body = async (req, limit) => { const t = await rawBody(req, limit); return t ? JSON.parse(t) : {} }

function send(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json' })
  res.end(JSON.stringify(obj))
}

function applyChanges(shopId, changes) {
  let applied = 0, rejected = 0
  db.exec('BEGIN')
  try {
    for (const c of changes) {
      // one malformed entry must never block the good ones (a device would otherwise retry the same bad batch forever)
      if (!c || typeof c !== 'object' || !TABLES.has(c.table) || typeof c.id !== 'string' || !c.id || !Number.isFinite(c.updatedAt)
        || !c.data || typeof c.data !== 'object' || Array.isArray(c.data)) { rejected++; continue }
      const cur = q.current.get(shopId, c.table, c.id)
      if (cur && APPEND_ONLY.has(c.table)) continue
      const wins = !cur || c.updatedAt > cur.updated_at || (c.updatedAt === cur.updated_at && String(c.deviceId) > cur.device_id)
      if (!wins) continue
      // delete + insert gives the record a fresh seq so every device pulls it again
      q.del.run(shopId, c.table, c.id)
      q.ins.run(shopId, c.table, c.id, c.updatedAt, String(c.deviceId || ''), JSON.stringify(c.data))
      applied++
    }
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
  return { applied, rejected }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' }

async function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x')
  let file = resolve(join(DIST, decodeURIComponent(url.pathname)))
  if (!file.startsWith(DIST)) return send(res, 403, { error: 'forbidden' })
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html')
  } catch {
    file = join(DIST, 'index.html') // SPA fallback
  }
  try {
    const data = await readFile(file)
    const ext = extname(file)
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=31536000, immutable',
    })
    res.end(data)
  } catch {
    send(res, 404, { error: 'Build the app first: npm run build' })
  }
}

createServer(async (req, res) => {
  res.setHeader('access-control-allow-origin', '*')
  res.setHeader('access-control-allow-headers', 'content-type, x-shop, x-key, x-admin-key')
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end() }
  try {
    const path = new URL(req.url, 'http://x').pathname
    if (path === '/api/health') return send(res, 200, { ok: true })
    // ---- sign-up: a new shop starts a free trial ----
    if (path === '/api/shops' && req.method === 'POST') {
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim()
      if (tooMany(ip)) return send(res, 429, { error: 'Too many sign-ups from here. Try again in an hour.' })
      const { name, phone, ref, currency } = await body(req)
      const out = newShop(name, 'trial', Date.now() + TRIAL_DAYS * DAY, phone, ref, currency)
      return send(res, 201, { ...out, subscription: subscription(q.shop.get(out.shopId)) })
    }
    // ---- sync ----
    if (path === '/api/sync' && req.method === 'POST') {
      const shop = auth(req)
      if (!shop) return send(res, 401, { error: 'Wrong shop id or key' })
      const sub = subscription(shop)
      const { since = 0, changes = [] } = await body(req)
      // a lapsed shop can still download everything; it just cannot add new records until it renews
      const { applied, rejected } = !sub.locked && Array.isArray(changes) ? applyChanges(shop.id, changes) : { applied: 0, rejected: 0 }
      q.touch.run(Date.now(), shop.id)
      const rows = q.pull.all(shop.id, Number(since) || 0, PAGE)
      return send(res, 200, {
        applied, rejected, subscription: sub, held: sub.locked && Array.isArray(changes) ? changes.length : 0,
        changes: rows.map(r => ({ table: r.tbl, id: r.rec_id, updatedAt: r.updated_at, deviceId: r.device_id, data: JSON.parse(r.data) })),
        cursor: rows.length ? rows[rows.length - 1].seq : Number(since) || 0,
        more: rows.length === PAGE,
      })
    }
    // ---- the shop's own subscription status (no data) ----
    if (path === '/api/subscription') {
      const shop = auth(req)
      if (!shop) return send(res, 401, { error: 'unauthorised' })
      return send(res, 200, subscription(shop))
    }
    // ---- Razorpay webhook: a captured payment extends the shop that is named in the payment notes ----
    if (path === '/api/pay/webhook' && req.method === 'POST') {
      if (!WEBHOOK_SECRET) return send(res, 404, { error: 'not enabled' })
      const raw = await rawBody(req, 1024 * 1024)
      const sig = String(req.headers['x-razorpay-signature'] || '')
      if (!safeEq(createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex'), sig)) return send(res, 400, { error: 'bad signature' })
      const ev = JSON.parse(raw)
      const pay = ev?.payload?.payment?.entity
      if (ev.event !== 'payment.captured' || !pay) return send(res, 200, { ignored: true })
      const shop = q.shop.get(String(pay.notes?.shop || ''))
      if (!shop) return send(res, 200, { ignored: 'no shop in payment notes' })
      const months = Math.min(Math.max(parseInt(pay.notes?.months) || 1, 1), 36)
      const plan = PLANS[pay.notes?.plan] && pay.notes.plan !== 'trial' ? pay.notes.plan : (shop.plan === 'trial' ? 'starter' : shop.plan)
      try { q.pay.run(shop.id, Date.now(), (pay.amount || 0) / 100, plan, months, 'razorpay', String(pay.id), String(pay.currency || 'INR').toUpperCase()) }
      catch { return send(res, 200, { duplicate: true }) } // the same payment arriving twice must not extend twice
      extend(shop, months, plan)
      return send(res, 200, { ok: true })
    }
    // ---- Stripe webhook (US customers): a paid Checkout Session extends the shop named in client_reference_id ----
    if (path === '/api/pay/stripe' && req.method === 'POST') {
      if (!STRIPE_SECRET) return send(res, 404, { error: 'not enabled' })
      const raw = await rawBody(req, 1024 * 1024)
      // Stripe-Signature: t=timestamp,v1=hex(HMAC-SHA256(secret, t + '.' + body)); a replay older than 5 minutes is refused
      const bits = String(req.headers['stripe-signature'] || '').split(',').map(x => x.trim().split('='))
      const t = bits.find(b => b[0] === 't')?.[1] || ''
      const want = createHmac('sha256', STRIPE_SECRET).update(t + '.' + raw).digest('hex')
      if (!t || !bits.some(b => b[0] === 'v1' && b[1] && safeEq(want, b[1])) || Math.abs(Date.now() / 1000 - Number(t)) > 300) return send(res, 400, { error: 'bad signature' })
      const ev = JSON.parse(raw)
      const s = ev?.data?.object
      if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(ev.type) || !s || s.payment_status !== 'paid') return send(res, 200, { ignored: true })
      const shop = q.shop.get(String(s.client_reference_id || s.metadata?.shop || ''))
      if (!shop) return send(res, 200, { ignored: 'no shop in the session' })
      const months = Math.min(Math.max(parseInt(s.metadata?.months) || 1, 1), 36)
      const plan = PLANS[s.metadata?.plan] && s.metadata.plan !== 'trial' ? s.metadata.plan : (shop.plan === 'trial' ? 'starter' : shop.plan)
      try { q.pay.run(shop.id, Date.now(), (s.amount_total || 0) / 100, plan, months, 'stripe', String(s.id), String(s.currency || 'usd').toUpperCase()) }
      catch { return send(res, 200, { duplicate: true }) }
      extend(shop, months, plan)
      return send(res, 200, { ok: true })
    }
    // ---- admin: you manage customers here, nobody else needs to ----
    if (path.startsWith('/api/admin/')) {
      if (!adminOk(req)) return send(res, 401, { error: 'Wrong admin key' })
      if (path === '/api/admin/shops' && req.method === 'GET') {
        const shops = q.shops.all().map(publicShop)
        const month = new Date(); month.setDate(1); month.setHours(0, 0, 0, 0)
        const paying = shops.filter(s => s.plan !== 'trial' && !s.locked && s.validUntil < 4102444800000)
        return send(res, 200, {
          shops, plans: PLANS, payUrl: PAY_URL, webhook: !!WEBHOOK_SECRET, stripe: !!STRIPE_SECRET,
          summary: {
            total: shops.length, trial: shops.filter(s => s.status === 'trial').length, paying: paying.length,
            expiringSoon: shops.filter(s => !s.locked && s.daysLeft <= 7 && s.validUntil < 4102444800000).length,
            lapsed: shops.filter(s => s.locked).length,
            mrr: paying.filter(s => s.currency !== 'USD').reduce((a, s) => a + PLANS[s.plan].price, 0), mrrUsd: paying.filter(s => s.currency === 'USD').reduce((a, s) => a + PLANS[s.plan].usd, 0),
            collectedThisMonth: q.paidTotal.get(month.getTime(), 'INR').n, collectedThisMonthUsd: q.paidTotal.get(month.getTime(), 'USD').n,
          },
          payments: q.pays.all(),
        })
      }
      if (path === '/api/admin/shops' && req.method === 'POST') {
        const { name, phone = '', plan = 'trial', months = 1, currency = '' } = await body(req)
        if (!String(name || '').trim()) return send(res, 400, { error: 'Shop name is required' })
        const p = PLANS[plan] ? plan : 'trial'
        const until = p === 'trial' ? Date.now() + TRIAL_DAYS * DAY : Date.now() + Math.max(1, Number(months) || 1) * 30 * DAY
        const out = newShop(name, p, until, phone, '', currency)
        return send(res, 201, out)
      }
      const m = path.match(/^\/api\/admin\/shops\/([\w-]+)(\/reset-key|\/payment|\/delete)?$/)
      const shop = m && q.shop.get(m[1])
      if (m && !shop) return send(res, 404, { error: 'No such shop' })
      if (m && req.method === 'POST') {
        const b = await body(req)
        if (m[2] === '/reset-key') {
          const key = randomBytes(18).toString('base64url'); q.setKey.run(hash(key), shop.id)
          return send(res, 200, { shopId: shop.id, key })
        }
        if (m[2] === '/delete') { // remove a customer for good (meant for test shops): the typed name must match, and recorded payments need a second yes
          if (String(b.confirm ?? '').trim() !== String(shop.name).trim()) return send(res, 400, { error: 'Type the business name exactly to confirm' })
          const paid = Number(q.payCount.get(shop.id).n)
          if (paid > 0 && b.withPayments !== true) return send(res, 409, { error: 'This customer has ' + paid + ' recorded payment' + (paid > 1 ? 's' : ''), code: 'has_payments', payments: paid })
          db.exec('BEGIN')
          try {
            const records = Number(q.delChanges.run(shop.id).changes), payments = Number(q.delPays.run(shop.id).changes)
            q.delShop.run(shop.id); db.exec('COMMIT')
            console.log(`admin deleted shop ${shop.id} (${shop.name}): ${records} records, ${payments} payments`)
            return send(res, 200, { deleted: shop.id, records, payments })
          } catch (e) { db.exec('ROLLBACK'); throw e }
        }
        if (m[2] === '/payment') { // you took money outside Razorpay (UPI, cash): record it and extend
          const months = Math.min(Math.max(parseInt(b.months) || 1, 1), 36)
          const plan = PLANS[b.plan] && b.plan !== 'trial' ? b.plan : (shop.plan === 'trial' ? 'starter' : shop.plan)
          q.pay.run(shop.id, Date.now(), Number(b.amount) || 0, plan, months, 'manual', '', curOf(shop))
          return send(res, 200, publicShop(extend(shop, months, plan)))
        }
        const plan = PLANS[b.plan] ? b.plan : shop.plan
        const until = b.validUntil ? Number(b.validUntil) : shop.valid_until
        q.setSub.run(plan, Number.isFinite(until) ? until : shop.valid_until, b.suspended === undefined ? shop.suspended : (b.suspended ? 1 : 0), shop.id)
        q.setMeta.run(b.name ? String(b.name).slice(0, 120) : null, b.phone !== undefined ? String(b.phone).slice(0, 20) : null, b.note !== undefined ? String(b.note).slice(0, 500) : null, shop.id)
        return send(res, 200, publicShop(q.shop.get(shop.id)))
      }
      return send(res, 404, { error: 'not found' })
    }
    if (path === '/api/stats') {
      const shop = auth(req)
      if (!shop) return send(res, 401, { error: 'unauthorised' })
      return send(res, 200, { shop: shop.name, tables: q.stats.all(shop.id) })
    }
    if (path === '/admin' || path === '/admin/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(await readFile(join(here, 'admin.html')))
    }
    if (path.startsWith('/api/')) return send(res, 404, { error: 'not found' })
    return serveStatic(req, res)
  } catch (e) {
    send(res, 400, { error: e instanceof Error ? e.message : String(e) })
  }
}).listen(PORT, () => console.log(`Bahi sync server on http://localhost:${PORT}  (app: ${DIST})`))
