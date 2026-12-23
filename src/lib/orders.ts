// Field sales: routes (beats), orders taken on the road, and visits.
//
// A salesman's phone works offline all day: orders and visits are saved on the
// device and sync when there is signal. Orders never move stock or money; the
// office turns them into invoices, which is when batches are picked (earliest
// expiry first) and anything short is noted.
import { db, getMeta, saveRecord, setMeta, uid } from './db'
import { actor, audit, requirePerm } from './auth'
import { fyCode, money0, monthsToExpiry, r2, today } from './format'
import { calcLine } from './gst'
import { batchesFor, deviceCode, lastRate } from './post'
import { region } from './region'
import { baseRate } from './ustax'
import { aliasKey } from './intake'
import type { Business, Item, Line, Order, OrderLine, Party, Route, Visit, VisitOutcome, Voucher } from './types'

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const NO_ORDER_REASONS = ['Shop closed', 'Stock is enough', 'Owner not in', 'Payment pending first', 'Buys elsewhere', 'Other']
export const weekday = (date: string) => new Date(date + 'T12:00:00').getDay()

// ---------- routes ----------
export function newRoute(): Route {
  return { id: uid('r'), updatedAt: 0, deviceId: '', name: '', days: [], partyIds: [], salesmanIds: [], notes: '' }
}

/** Save a route; a party moved onto it is taken off any other route. */
export async function saveRoute(r: Route) {
  requirePerm('routes', 'plan routes')
  for (const other of await db.routes.toArray()) {
    if (other.id === r.id || other.deleted) continue
    const kept = other.partyIds.filter(p => !r.partyIds.includes(p))
    if (kept.length !== other.partyIds.length) await saveRecord('routes', { ...other, partyIds: kept })
  }
  const saved = await saveRecord('routes', { ...r, name: r.name.trim() })
  await audit('route.change', saved.name, `${saved.partyIds.length} parties · ${saved.days.map(d => DAYS[d]).join(', ') || 'no fixed day'}`)
  return saved
}

export async function deleteRoute(r: Route) {
  requirePerm('routes', 'plan routes')
  await saveRecord('routes', { ...r, deleted: 1 as const })
  await audit('route.change', r.name, 'deleted')
}

/** Routes this person runs; today's first. */
export async function myRoutes(date = today()) {
  const me = actor()
  const all = (await db.routes.toArray()).filter(r => !r.deleted)
  const mine = all.filter(r => !r.salesmanIds.length || !me.id || r.salesmanIds.includes(me.id))
  const d = weekday(date)
  return mine.sort((a, b) => Number(b.days.includes(d)) - Number(a.days.includes(d)) || a.name.localeCompare(b.name))
}

// ---------- orders ----------
async function takeOrderNo(date: string) {
  const fy = fyCode(date)
  const key = `no:order:${fy}`
  const n = (await getMeta<number>(key, 0)) + 1
  await setMeta(key, n)
  return `SO-${await deviceCode()}/${fy}/${String(n).padStart(4, '0')}`
}
export async function peekOrderNo(date = today()) {
  const fy = fyCode(date)
  return `SO-${await deviceCode()}/${fy}/${String((await getMeta<number>(`no:order:${fy}`, 0)) + 1).padStart(4, '0')}`
}

export function newOrder(party: Party, routeId = ''): Order {
  const me = actor()
  return {
    id: uid('o'), updatedAt: 0, deviceId: '', no: '', date: today(), partyId: party.id, partyName: party.name, routeId,
    salesmanId: me.id, salesmanName: me.name, lines: [], notes: '', estTotal: 0, status: 'open', invoiceId: '', invoiceNo: '', shortNote: '',
  }
}

/** Estimate incl. GST (orders are taken at wholesale, tax-exclusive rates). */
export const orderEstimate = (lines: OrderLine[]) =>
  r2(lines.reduce((a, l) => a + l.qty * l.rate * (1 - (l.discPct || 0) / 100) * (1 + l.gstRate / 100), 0))

/** The rate quoted to a customer: their agreed price, else what they paid last time, else their price list. */
export async function quoteRate(item: Item, party: Party) {
  const agreed = party.prices?.[item.id]
  if (agreed !== undefined && agreed > 0) return agreed
  return (await lastRate(item.id, party.id, 'sale')) ?? (party.priceTier === 'retail' ? item.saleRate : item.wholesaleRate)
}

/** The tax rate an order line carries for this customer (0 when they buy tax-free). */
export function orderTaxRate(item: Item, party: Party, biz: Business | undefined) {
  if (party.taxExempt) return 0
  return region().freeRate ? baseRate(item, party, biz) : item.gstRate
}

/** Remember the words a customer used for an item, so the next message with those words is matched straight away. */
export async function learnAliases(partyId: string, pairs: { phrase: string; itemId: string }[]) {
  const p = await db.parties.get(partyId)
  if (!p) return 0
  const aliases = { ...(p.aliases ?? {}) }
  let n = 0
  for (const { phrase, itemId } of pairs) {
    const k = aliasKey(phrase)
    if (!k || !itemId || aliases[k] === itemId) continue
    aliases[k] = itemId; n++
  }
  if (n) await saveRecord('parties', { ...p, aliases })
  return n
}

export async function saveOrder(o: Order) {
  requirePerm('orders', 'take orders')
  const me = actor()
  if (o.lines.some(l => (l.discPct || 0) > me.maxDiscPct)) throw new Error(`Discount is above your limit of ${me.maxDiscPct}%`)
  for (const l of o.lines) {
    if (![l.qty, l.free, l.rate, l.discPct || 0].every(Number.isFinite) || l.qty < 0 || l.free < 0 || l.rate < 0 || (l.discPct || 0) < 0 || (l.discPct || 0) > 100)
      throw new Error(l.name + ': check quantity, rate and discount (0–100%)')
  }
  const isNew = !o.no
  if (!isNew) {
    const cur = await db.orders.get(o.id)
    if (cur && cur.status !== 'open') throw new Error(`Order ${cur.no} is already ${cur.status}`)
  }
  const rec: Order = { ...o, lines: o.lines.filter(l => l.qty > 0 || l.free > 0), estTotal: orderEstimate(o.lines) }
  if (!rec.lines.length) throw new Error('Add at least one item')
  if (isNew) rec.no = await takeOrderNo(rec.date)
  const saved = await saveRecord('orders', rec)
  await audit(isNew ? 'order.create' : 'order.edit', saved.no, `${saved.partyName} · ${money0(saved.estTotal)}`)
  // an order read from a message in the office is not a visit to the customer
  if (!saved.source || saved.source === 'rep') await logVisit({ routeId: saved.routeId, partyId: saved.partyId, partyName: saved.partyName, outcome: 'order', orderId: saved.id, amount: saved.estTotal })
  return saved
}

export async function cancelOrder(o: Order, why = '') {
  if (o.status !== 'open') throw new Error('Only open orders can be cancelled')
  const me = actor()
  if (!(me.perms.includes('routes') || me.role === 'owner' || o.salesmanId === me.id)) throw new Error('You can cancel only your own orders')
  await saveRecord('orders', { ...o, status: 'cancelled' as const, notes: why ? `${o.notes}${o.notes ? ' · ' : ''}Cancelled: ${why}` : o.notes })
  await audit('order.cancel', o.no, `${o.partyName}${why ? ' · ' + why : ''}`)
}

/** Turn an order into invoice lines: earliest-expiring batches first, split across batches, capped at stock. */
export async function linesFromOrder(o: Order): Promise<{ lines: Line[]; short: string[] }> {
  const lines: Line[] = [], short: string[] = []
  const party = await db.parties.get(o.partyId)
  const biz = await db.business.get('biz')
  const us = region().freeRate
  for (const ol of o.lines) {
    const it = await db.items.get(ol.itemId)
    if (!it) { short.push(`${ol.name}: item no longer exists`); continue }
    const list = us ? baseRate(it, party, biz) : it.gstRate
    const base = { itemId: it.id, name: it.name, hsn: it.hsn, unit: it.unit, rate: ol.rate, discPct: ol.discPct, gstRate: party?.taxExempt ? 0 : list, taxable: 0, tax: 0, amount: 0, ...(us ? { listRate: list } : {}) }
    if (it.service) { lines.push(calcLine({ ...base, batchId: '', batchNo: '', expiry: '', mrp: 0, qty: ol.qty, free: 0, svc: true }, false)); continue }
    const batches = (await batchesFor(it)).filter(b => b.qty > 0 && (!b.expiry || monthsToExpiry(b.expiry) >= 0))
    let qty = ol.qty, free = ol.free
    for (const b of batches) {
      if (qty <= 0 && free <= 0) break
      let room = b.qty
      const q = Math.min(qty, room); room -= q; qty -= q
      const f = Math.min(free, room); free -= f
      if (q || f) lines.push(calcLine({ ...base, batchId: b.batchId, batchNo: b.batchNo, expiry: b.expiry, mrp: b.mrp || it.mrp, qty: q, free: f }, false))
    }
    if (qty > 0 || free > 0) short.push(`${ol.name}: short by ${qty + free} ${ol.unit}`)
  }
  return { lines, short }
}

export async function markBilled(orderId: string, inv: Voucher, short: string[]) {
  const o = await db.orders.get(orderId)
  if (!o || o.status !== 'open') return
  await saveRecord('orders', { ...o, status: 'billed' as const, invoiceId: inv.id, invoiceNo: inv.no, shortNote: short.join('; ') })
  await audit('order.billed', o.no, `${inv.no}${short.length ? ' · short: ' + short.join('; ') : ''}`)
}

/** Godown pick list: total quantity per item across orders, against stock. */
export async function pickList(orders: Order[]) {
  const map = new Map<string, { itemId: string; name: string; unit: string; qty: number; free: number; orders: number }>()
  for (const o of orders) for (const l of o.lines) {
    const row = map.get(l.itemId) ?? { itemId: l.itemId, name: l.name, unit: l.unit, qty: 0, free: 0, orders: 0 }
    row.qty += l.qty; row.free += l.free; row.orders++
    map.set(l.itemId, row)
  }
  const out = []
  for (const r of map.values()) {
    const it = await db.items.get(r.itemId)
    const stock = it ? (await batchesFor(it)).filter(b => !b.expiry || monthsToExpiry(b.expiry) >= 0).reduce((a, b) => a + Math.max(0, b.qty), 0) : 0
    out.push({ ...r, rack: it?.rack ?? '', stock, short: Math.max(0, r.qty + r.free - stock) })
  }
  return out.sort((a, b) => a.rack.localeCompare(b.rack) || a.name.localeCompare(b.name))
}

// ---------- visits ----------
export async function where(): Promise<Visit['geo']> {
  const biz = await db.business.get('biz')
  if (!biz?.visitGps || !('geolocation' in navigator)) return undefined
  return new Promise(res => navigator.geolocation.getCurrentPosition(
    p => res({ lat: r2(p.coords.latitude * 1e4) / 1e4, lng: r2(p.coords.longitude * 1e4) / 1e4, acc: Math.round(p.coords.accuracy) }),
    () => res(undefined), { timeout: 6000, maximumAge: 120000 }))
}

const RANK: Record<VisitOutcome, number> = { no_order: 0, payment: 1, order: 2 }

/** One visit per salesman per party per day; an order outranks a payment, which outranks "no order". */
export async function logVisit(v: { routeId: string; partyId: string; partyName: string; outcome: VisitOutcome; reason?: string; orderId?: string; amount?: number }) {
  const me = actor()
  const date = today()
  const id = `vis:${date}:${me.id || 'owner'}:${v.partyId}`
  const cur = await db.visits.get(id)
  const geo = await where()
  const keepOutcome = cur && RANK[cur.outcome] > RANK[v.outcome]
  const rec: Visit = {
    id, updatedAt: 0, deviceId: '', date, at: cur?.at ?? Date.now(), routeId: v.routeId || cur?.routeId || '', partyId: v.partyId, partyName: v.partyName,
    salesmanId: me.id, salesmanName: me.name,
    outcome: keepOutcome ? cur!.outcome : v.outcome, reason: v.outcome === 'no_order' ? v.reason ?? '' : cur?.reason ?? '',
    orderId: v.orderId || cur?.orderId || '', amount: r2((cur && cur.outcome === v.outcome ? cur.amount : 0) + (v.amount ?? 0)),
    geo: geo ?? cur?.geo,
  }
  if (keepOutcome) rec.amount = cur!.amount
  await saveRecord('visits', rec)
}

/** Visits report for one day: per salesman, planned calls vs visits, orders and collections. */
export async function dayReport(date: string) {
  const d = weekday(date)
  const [routes, visits, orders, users, receipts] = await Promise.all([
    db.routes.filter(r => !r.deleted).toArray(), db.visits.where('date').equals(date).toArray(),
    db.orders.where('date').equals(date).filter(o => o.status !== 'cancelled').toArray(), db.users.toArray(),
    db.vouchers.where('[type+date]').equals(['receipt', date]).filter(v => v.status === 'final').toArray(),
  ])
  const people = new Map<string, { id: string; name: string; planned: number; visited: number; productive: number; orderValue: number; collected: number }>()
  const row = (id: string, name: string) => {
    if (!people.has(id)) people.set(id, { id, name: name || 'Owner', planned: 0, visited: 0, productive: 0, orderValue: 0, collected: 0 })
    return people.get(id)!
  }
  for (const r of routes.filter(r => r.days.includes(d))) {
    for (const sid of r.salesmanIds) row(sid, users.find(u => u.id === sid)?.name ?? '').planned += r.partyIds.length
  }
  for (const v of visits) {
    const p = row(v.salesmanId, v.salesmanName)
    p.visited++
    if (v.outcome === 'order') p.productive++
  }
  for (const o of orders) row(o.salesmanId, o.salesmanName).orderValue += o.estTotal
  // collections come from the receipts themselves, so a payment taken on an order visit still counts
  for (const r of receipts) row(r.createdById ?? '', r.createdBy ?? '').collected += r.amount
  return { people: [...people.values()], visits: visits.sort((a, b) => a.at - b.at) }
}
