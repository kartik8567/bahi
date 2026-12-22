// SaaS checks: trial, plans, locking, admin console API, payments, tenant isolation.
// Starts its own throwaway server on a temp database, so it never touches real shops:  node server/saas-test.mjs
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'bahi-saas-'))
const DBFILE = join(dir, 't.db')
const PORT = 8790 + Math.floor(Math.random() * 90)
const url = `http://localhost:${PORT}`
let failed = 0, passed = 0
const ok = (name, cond, info) => { if (cond) passed++; else { failed++; console.log('FAIL', name, info === undefined ? '' : JSON.stringify(info)) } }

// an old database from before plans existed: its shop must keep working
const old = new DatabaseSync(DBFILE)
old.exec(`CREATE TABLE shops (id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
  INSERT INTO shops VALUES ('shop_legacy', 'Old customer', 'x', 1)`)
old.close()

const ADMIN = 'adm_test_key'
const srv = spawn(process.execPath, [join(here, 'server.mjs')], { env: { ...process.env, PORT, DB: DBFILE, ADMIN_KEY: ADMIN, RAZORPAY_WEBHOOK_SECRET: 'whsec', STRIPE_WEBHOOK_SECRET: 'stripesec', SUPPORT_EMAIL: 'help@example.com', PAY_URL: 'https://pay.example/r', PAY_URL_USD: 'https://buy.stripe.com/test_abc', TRIAL_DAYS: '14', GRACE_DAYS: '3' }, stdio: 'ignore' })
const done = code => { srv.kill(); try { rmSync(dir, { recursive: true, force: true }) } catch {} ; console.log(failed ? `${failed} FAILED, ${passed} passed` : `all ${passed} checks passed`); process.exit(code) }
for (let i = 0; i < 50; i++) { try { if ((await fetch(url + '/api/health')).ok) break } catch {} await new Promise(r => setTimeout(r, 100)) }

try {
  const J = (path, body, headers = {}, raw) => fetch(url + path, { method: body === undefined && raw === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', ...headers }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) }).then(async r => ({ status: r.status, ...(await r.json().catch(() => ({}))) }))
  const A = { 'x-admin-key': ADMIN }
  const sh = s => ({ 'x-shop': s.shopId || s.id, 'x-key': s.key })
  const rec = (id, t = Date.now()) => ({ table: 'items', id, updatedAt: t, deviceId: 'd1', data: { id, updatedAt: t, deviceId: 'd1', name: id } })

  // 1. sign-up starts a trial
  const a = await J('/api/shops', { name: 'Shree Medical', phone: '9876500000' })
  ok('sign-up works', a.status === 201 && a.shopId && a.key, a)
  ok('sign-up is a 14-day trial', a.subscription.status === 'trial' && a.subscription.plan === 'trial' && a.subscription.daysLeft === 14, a.subscription)
  const rf = await J('/api/shops', { name: 'Partner Referred', ref: 'CA-NEHA<script>' })
  const lst = await J('/api/admin/shops', undefined, A)
  ok('referral code is stored, cleaned, and shown to the admin', lst.shops.find(s => s.id === rf.shopId)?.ref === 'CA-NEHAscript' && lst.shops.find(s => s.id === a.shopId)?.ref === '', lst.shops.map(s => s.ref))
  const s1 = await J('/api/sync', { since: 0, changes: [rec('i1')] }, sh(a))
  ok('trial shop can sync', s1.applied === 1 && s1.subscription.status === 'trial' && !s1.subscription.locked, s1)
  ok('renew link carries the shop id', s1.subscription.payUrl === 'https://pay.example/r?shop=' + a.shopId, s1.subscription.payUrl)
  ok('trial allows 3 staff, nothing hidden', s1.subscription.maxUsers === 3)

  // 2. old databases migrate; legacy shop keeps working
  const list0 = await J('/api/admin/shops', undefined, A)
  const leg = list0.shops.find(x => x.id === 'shop_legacy')
  ok('legacy shop is migrated, not locked', leg && leg.plan === 'pro' && !leg.locked && leg.status === 'active', leg)

  // 3. admin needs the key
  ok('admin without key -> 401', (await J('/api/admin/shops')).status === 401)
  ok('admin wrong key -> 401', (await J('/api/admin/shops', undefined, { 'x-admin-key': 'nope' })).status === 401)
  ok('shop key does not open admin', (await J('/api/admin/shops', undefined, sh(a))).status === 401)
  ok('admin page is served', (await fetch(url + '/admin').then(r => r.text())).includes('Bahi admin'))

  // 4. admin creates a paying customer
  const b = await J('/api/admin/shops', { name: 'Gupta Beverages', plan: 'business', months: 3, phone: '9811100000' }, A)
  ok('admin creates a shop', b.status === 201 && b.key, b)
  const sb = await J('/api/sync', { since: 0, changes: [rec('b1')] }, sh(b))
  ok('paid shop: plan, 6 users, ~90 days', sb.subscription.plan === 'business' && sb.subscription.maxUsers === 6 && sb.subscription.status === 'active' && sb.subscription.daysLeft >= 89, sb.subscription)

  // 5. tenants are isolated
  const pa = await J('/api/sync', { since: 0, changes: [] }, sh(a))
  const pb = await J('/api/sync', { since: 0, changes: [] }, sh(b))
  ok('shop A sees only its own records', pa.changes.length === 1 && pa.changes[0].id === 'i1', pa.changes.map(c => c.id))
  ok('shop B sees only its own records', pb.changes.length === 1 && pb.changes[0].id === 'b1', pb.changes.map(c => c.id))

  // 6. record a manual payment: trial becomes a paid plan
  const p1 = await J(`/api/admin/shops/${a.shopId}/payment`, { plan: 'starter', months: 2, amount: 998 }, A)
  ok('payment converts trial to starter and extends', p1.plan === 'starter' && p1.status === 'active' && p1.daysLeft >= 14 + 59, p1)
  const p2 = await J(`/api/admin/shops/${a.shopId}/payment`, { plan: 'starter', months: 1, amount: 499 }, A)
  ok('a second payment stacks on the end date', p2.daysLeft > p1.daysLeft + 28, [p1.daysLeft, p2.daysLeft])
  ok('trial cannot be "bought"', (await J(`/api/admin/shops/${b.shopId}/payment`, { plan: 'trial', months: 1, amount: 0 }, A)).plan === 'business')

  // 7. expiry: grace first, then locked, but reading always works
  const day = 86400000
  const setUntil = (s, t) => J(`/api/admin/shops/${s.shopId}`, { validUntil: t }, A)
  let r = await setUntil(b, Date.now() - 1 * day)
  ok('1 day late = grace, not locked', r.status === 'grace' && !r.locked, r)
  ok('grace still accepts records', (await J('/api/sync', { since: 0, changes: [rec('b2')] }, sh(b))).applied === 1)
  r = await setUntil(b, Date.now() - 5 * day)
  ok('5 days late = expired + locked', r.status === 'expired' && r.locked, r)
  const lk = await J('/api/sync', { since: 0, changes: [rec('b3')] }, sh(b))
  ok('locked shop: new records are held back', lk.applied === 0 && lk.held === 1 && lk.subscription.locked, lk)
  ok('locked shop can still download all its data', lk.changes.length === 2 && lk.changes.some(c => c.id === 'b1') && lk.changes.some(c => c.id === 'b2'), lk.changes.map(c => c.id))
  ok('and the held record was not stored', !lk.changes.some(c => c.id === 'b3'))
  // paying again unlocks
  const unl = await J(`/api/admin/shops/${b.shopId}/payment`, { plan: 'business', months: 1, amount: 999 }, A)
  ok('payment after expiry unlocks (counted from today)', !unl.locked && unl.status === 'active' && unl.daysLeft >= 29 && unl.daysLeft <= 31, unl)
  ok('records flow again', (await J('/api/sync', { since: 0, changes: [rec('b3')] }, sh(b))).applied === 1)

  // 8. suspend / reactivate
  r = await J(`/api/admin/shops/${b.shopId}`, { suspended: true }, A)
  ok('suspended = locked', r.status === 'suspended' && r.locked, r)
  ok('suspended shop cannot push', (await J('/api/sync', { since: 0, changes: [rec('b4')] }, sh(b))).applied === 0)
  r = await J(`/api/admin/shops/${b.shopId}`, { suspended: false }, A)
  ok('reactivated', !r.locked && r.status === 'active', r)

  // 9. key reset
  const rk = await J(`/api/admin/shops/${a.shopId}/reset-key`, {}, A)
  ok('old key stops working after reset', (await J('/api/sync', { since: 0 }, sh(a))).status === 401)
  ok('new key works', (await J('/api/sync', { since: 0 }, { 'x-shop': a.shopId, 'x-key': rk.key })).status === 200)

  // 10. Razorpay webhook
  const hook = (shopId, id, extra = {}, sig) => {
    const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id, amount: 99900, notes: { shop: shopId, plan: 'business', months: '2', ...extra } } } } })
    return J('/api/pay/webhook', undefined, { 'x-razorpay-signature': sig ?? createHmac('sha256', 'whsec').update(raw).digest('hex') }, raw)
  }
  const before = (await J('/api/admin/shops', undefined, A)).shops.find(x => x.id === b.shopId)
  ok('bad signature rejected', (await hook(b.shopId, 'pay_1', {}, 'deadbeef')).status === 400)
  ok('good webhook accepted', (await hook(b.shopId, 'pay_1')).ok === true)
  const after = (await J('/api/admin/shops', undefined, A)).shops.find(x => x.id === b.shopId)
  ok('webhook extended by 2 months', after.daysLeft - before.daysLeft >= 59 && after.daysLeft - before.daysLeft <= 62, [before.daysLeft, after.daysLeft])
  ok('the same payment twice does not extend twice', (await hook(b.shopId, 'pay_1')).duplicate === true)
  const again = (await J('/api/admin/shops', undefined, A)).shops.find(x => x.id === b.shopId)
  ok('…daysLeft unchanged', again.daysLeft === after.daysLeft, [after.daysLeft, again.daysLeft])
  ok('unknown shop in notes is ignored', (await hook('shop_nope', 'pay_2')).ignored)
  ok('webhook not affecting other shops', (await J('/api/admin/shops', undefined, A)).shops.find(x => x.id === a.shopId).plan === 'starter')

  // 10b. United States: a shop that signs up from the US is billed in dollars, and Stripe pays it
  const us = await J('/api/shops', { name: 'Texas Grocers', currency: 'USD' })
  ok('US shop signs up on a trial', us.status === 201 && us.subscription.status === 'trial', us)
  ok('US shop gets the Stripe link, not the rupee link', us.subscription.payUrl === 'https://buy.stripe.com/test_abc?client_reference_id=' + us.shopId, us.subscription.payUrl)
  ok('US shop sees dollar pricing', us.subscription.currency === 'USD' && us.subscription.supportEmail === 'help@example.com', us.subscription)
  const usSub = (await J('/api/subscription', undefined, sh(us))).price
  ok('trial has no price', usSub === 0, usSub)
  const stripe = (shopId, id, o = {}, sig, ts = Math.floor(Date.now() / 1000)) => {
    const raw = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id, client_reference_id: shopId, payment_status: 'paid', amount_total: 5900, currency: 'usd', metadata: { plan: 'business', months: '1' }, ...o } } })
    return J('/api/pay/stripe', undefined, { 'stripe-signature': sig ?? `t=${ts},v1=${createHmac('sha256', 'stripesec').update(ts + '.' + raw).digest('hex')}` }, raw)
  }
  ok('Stripe: bad signature rejected', (await stripe(us.shopId, 'cs_1', {}, 't=1,v1=deadbeef')).status === 400)
  ok('Stripe: an old (replayed) signature is rejected', (await stripe(us.shopId, 'cs_1', {}, undefined, Math.floor(Date.now() / 1000) - 3600)).status === 400)
  ok('Stripe: unpaid session ignored', (await stripe(us.shopId, 'cs_2', { payment_status: 'unpaid' })).ignored === true)
  ok('Stripe: paid session accepted', (await stripe(us.shopId, 'cs_3')).ok === true)
  ok('Stripe: the same session twice does not extend twice', (await stripe(us.shopId, 'cs_3')).duplicate === true)
  const usAfter = (await J('/api/admin/shops', undefined, A)).shops.find(x => x.id === us.shopId)
  ok('US shop is now on Business, paid', usAfter.plan === 'business' && usAfter.status === 'active' && usAfter.price === 59 && usAfter.currency === 'USD', usAfter)
  ok('Stripe: unknown shop ignored', (await stripe('shop_nope', 'cs_4')).ignored)

  // 11. summary numbers
  const sum = (await J('/api/admin/shops', undefined, A)).summary
  ok('summary counts customers', sum.total === 5, sum)
  ok('MRR = starter 499 + business 999', sum.mrr === 1498, sum.mrr)
  ok('payments are recorded', sum.collectedThisMonth === 998 + 499 + 999 + 999, sum.collectedThisMonth)
  ok('dollar payments are kept apart from rupee ones', sum.collectedThisMonthUsd === 59 && sum.mrrUsd === 59, [sum.collectedThisMonthUsd, sum.mrrUsd])

  // 12. sign-up rate limit
  let limited = false
  for (let i = 0; i < 12; i++) if ((await J('/api/shops', { name: 'spam ' + i })).status === 429) limited = true
  ok('too many sign-ups from one place get 429', limited)
  // 13. odd names are stored as text, never trusted
  const x = await J('/api/admin/shops', { name: '<img src=x onerror=alert(1)>', plan: 'trial' }, A)
  ok('weird shop names are accepted as plain text', x.status === 201)
  ok('empty name rejected by admin', (await J('/api/admin/shops', { name: '  ' }, A)).status === 400)
  // 14. deleting a (test) customer
  const dA = await J('/api/admin/shops', { name: 'Delete Me Traders', plan: 'trial' }, A)
  await J('/api/sync', { since: 0, changes: [rec('d1'), rec('d2')] }, sh(dA))
  const dC = await J('/api/admin/shops', { name: 'Keep Me Stores', plan: 'trial' }, A) // a bystander that must come through untouched
  await J('/api/sync', { since: 0, changes: [rec('k1')] }, sh(dC))
  const delUrl = id => '/api/admin/shops/' + id + '/delete'
  const countBefore = (await J('/api/admin/shops', undefined, A)).shops.length
  ok('delete needs the admin key', (await J(delUrl(dA.shopId), { confirm: 'Delete Me Traders' })).status === 401)
  ok('delete without the typed name is refused', (await J(delUrl(dA.shopId), {}, A)).status === 400)
  ok('delete with the wrong name is refused', (await J(delUrl(dA.shopId), { confirm: 'delete me' }, A)).status === 400)
  ok('a refused delete leaves the shop and its records alone', (await J('/api/stats', undefined, sh(dA))).tables?.[0]?.n === 2)
  ok('delete of an unknown shop is a 404', (await J(delUrl('shop_nope'), { confirm: 'x' }, A)).status === 404)
  const gone = await J(delUrl(dA.shopId), { confirm: ' Delete Me Traders ' }, A)
  ok('delete with the right name works and says what it removed', gone.status === 200 && gone.deleted === dA.shopId && gone.records === 2 && gone.payments === 0, gone)
  ok('the shop is gone from the list', !(await J('/api/admin/shops', undefined, A)).shops.some(s => s.id === dA.shopId))
  ok('its devices can no longer sync', (await J('/api/sync', { since: 0, changes: [] }, sh(dA))).status === 401)
  ok('deleting twice is a 404', (await J(delUrl(dA.shopId), { confirm: 'Delete Me Traders' }, A)).status === 404)
  ok('other shops keep their records', (await J('/api/stats', undefined, sh(dC))).tables?.[0]?.n === 1)
  const dB = await J('/api/admin/shops', { name: 'Paid Test Co', plan: 'trial' }, A)
  await J('/api/admin/shops/' + dB.shopId + '/payment', { amount: 499, months: 1, plan: 'starter' }, A)
  const paidBefore = (await J('/api/admin/shops', undefined, A)).payments.length
  const need = await J(delUrl(dB.shopId), { confirm: 'Paid Test Co' }, A)
  ok('a shop with payments needs a second yes', need.status === 409 && need.code === 'has_payments' && need.payments === 1, need)
  ok('and is still there after the refusal', (await J('/api/admin/shops', undefined, A)).shops.some(s => s.id === dB.shopId))
  const both = await J(delUrl(dB.shopId), { confirm: 'Paid Test Co', withPayments: true }, A)
  ok('with the second yes, shop and payments go', both.status === 200 && both.payments === 1, both)
  const listAfterDelete = await J('/api/admin/shops', undefined, A)
  ok('its payments are gone from the list', listAfterDelete.payments.length === paidBefore - 1 && !listAfterDelete.payments.some(p => p.shop_id === dB.shopId))
  ok('only the shops asked for were removed (the first, then the second one that was added and removed)', listAfterDelete.shops.length === countBefore - 1, [listAfterDelete.shops.length, countBefore])
  done(failed ? 1 : 0)
} catch (e) { console.log('CRASH', e); failed++; done(1) }
