// Cycle counts: a short list to count every day, in shelf order, instead of closing for a full stock-take.
//
// The books drift from the shelf through mis-picks, breakage and theft, and a once-a-year count finds it too late to
// explain. Fast sellers come up for counting most often; each difference is posted as an adjustment with a reason,
// and the share of counts that matched the books is the shop's stock accuracy.
import { db, saveRecord, uid } from './db'
import { actor, audit, can, requirePerm } from './auth'
import { addDays, daysBetween, r2, today } from './format'
import { calcLine, calcTotals } from './gst'
import { batchesFor, newVoucher, saveVoucher } from './post'
import type { Count, CountLine, Item, Line } from './types'

export const COUNT_REASONS = ['Counted wrong before', 'Damaged or spoiled', 'Missing', 'Found extra', 'Picked the wrong item', 'Other']
/** Days between counts: fast sellers (A), the middle (B), slow movers (C). */
export const COUNT_EVERY = { A: 30, B: 60, C: 120 } as const
export type CountClass = keyof typeof COUNT_EVERY
export type CountPlanRow = { item: Item; stock: number; cls: CountClass; daysSince: number | null; due: boolean; overdueBy: number }

/** Rank items by what they sold in the last 90 days: the top 80% of sales value is A, the next 15% B, the rest C. */
export async function countPlan(items: Item[], stock: Map<string, number>, t = today()): Promise<CountPlanRow[]> {
  const since = addDays(t, -90)
  const value = new Map<string, number>()
  for (const m of await db.moves.where('date').aboveOrEqual(since).toArray()) if (m.type === 'sale') value.set(m.itemId, (value.get(m.itemId) ?? 0) + Math.abs(m.qty) * m.rate)
  const goods = items.filter(i => !i.service && !i.deleted)
  const ranked = [...goods].sort((a, b) => (value.get(b.id) ?? 0) - (value.get(a.id) ?? 0))
  const total = ranked.reduce((a, i) => a + (value.get(i.id) ?? 0), 0)
  let run = 0
  const cls = new Map<string, CountClass>()
  for (const i of ranked) {
    const v = value.get(i.id) ?? 0
    cls.set(i.id, !total || !v ? 'C' : run < total * 0.8 ? 'A' : run < total * 0.95 ? 'B' : 'C')
    run += v
  }
  return goods.map(item => {
    const c = cls.get(item.id) ?? 'C'
    const daysSince = item.countedAt ? daysBetween(item.countedAt, t) : null
    const overdueBy = daysSince === null ? 9999 : daysSince - COUNT_EVERY[c]
    return { item, stock: stock.get(item.id) ?? 0, cls: c, daysSince, due: overdueBy >= 0, overdueBy }
  })
}

/** Today's list: the most overdue first (never-counted fast sellers at the top), then put in shelf order for the walk. */
export function todaysList(plan: CountPlanRow[], n = 12): CountPlanRow[] {
  const rank = { A: 0, B: 1, C: 2 }
  const due = plan.filter(r => r.due).sort((a, b) => b.overdueBy - a.overdueBy || rank[a.cls] - rank[b.cls] || a.item.name.localeCompare(b.item.name))
  return shelfOrder(due.slice(0, n))
}
export const shelfOrder = <T extends { item: Item }>(rows: T[]) =>
  [...rows].sort((a, b) => (a.item.rack || '~').localeCompare(b.item.rack || '~', undefined, { numeric: true }) || a.item.name.localeCompare(b.item.name))

export async function startCount(rows: { item: Item; stock: number }[], name: string, blind: boolean): Promise<Count> {
  if (!can('stock_adjust') && !can('items')) throw new Error('You cannot count stock')
  if (!rows.length) throw new Error('Nothing to count')
  const lines: CountLine[] = rows.map(r => ({ itemId: r.item.id, name: r.item.name, unit: r.item.unit, rack: r.item.rack, expected: r.stock, counted: null, reason: '' }))
  return saveRecord('counts', { id: uid('ct'), updatedAt: 0, deviceId: '', date: today(), name, blind, lines, status: 'open' as const, adjustId: '', adjustNo: '', by: actor().name, postedAt: 0 })
}
export const saveCount = (c: Count) => saveRecord('counts', c)
export async function cancelCount(c: Count) { await saveRecord('counts', { ...c, status: 'cancelled' as const }) }

export const variance = (l: CountLine) => (l.counted === null ? 0 : r2(l.counted - l.expected))
export const countDone = (c: Count) => c.lines.filter(l => l.counted !== null).length

const adjLine = (it: Item, qty: number, b?: { batchId: string; batchNo: string; expiry: string; cost: number }): Line =>
  calcLine({ itemId: it.id, name: it.name, hsn: it.hsn, unit: it.unit, batchId: b?.batchId ?? '', batchNo: b?.batchNo ?? '', expiry: b?.expiry ?? '', mrp: it.mrp, qty, free: 0,
    rate: b?.cost || it.purchaseRate, discPct: 0, gstRate: 0, taxable: 0, tax: 0, amount: 0 }, false)

/** A difference on a lot-tracked item: shortages come off the lots that expire first, extras go to the newest lot. */
async function spread(it: Item, diff: number, date: string): Promise<Line[]> {
  const lots = (await batchesFor(it)).filter(b => b.batchId)
  if (diff > 0) {
    const last = lots[lots.length - 1]
    return [adjLine(it, diff, last ? { batchId: last.batchId, batchNo: last.batchNo, expiry: last.expiry, cost: last.cost } : { batchId: '', batchNo: 'COUNT-' + date.replace(/-/g, ''), expiry: '', cost: it.purchaseRate })]
  }
  const out: Line[] = []
  let left = -diff
  for (const b of lots) {
    if (left <= 0) break
    const take = Math.min(left, Math.max(0, b.qty))
    if (take > 0) { out.push(adjLine(it, -take, { batchId: b.batchId, batchNo: b.batchNo, expiry: b.expiry, cost: b.cost })); left = r2(left - take) }
  }
  // the shelf is shorter than every lot on the books put together: take the rest from the first lot
  if (left > 0 && lots[0]) out.push(adjLine(it, -left, { batchId: lots[0].batchId, batchNo: lots[0].batchNo, expiry: lots[0].expiry, cost: lots[0].cost }))
  return out
}

/** Post the count: one stock adjustment for every difference, and each counted item is marked as counted today. */
export async function postCount(c: Count): Promise<Count> {
  requirePerm('stock_adjust', 'post a stock count')
  const cur = await db.counts.get(c.id)
  if (!cur || cur.status !== 'open') throw new Error('This count was already posted or cancelled')
  const counted = c.lines.filter(l => l.counted !== null)
  if (!counted.length) throw new Error('Count at least one item first')
  if (counted.some(l => !Number.isFinite(l.counted) || l.counted! < 0)) throw new Error('Check the counted quantities')
  const lines: Line[] = []
  for (const l of counted) {
    const diff = variance(l)
    if (!diff) continue
    const it = await db.items.get(l.itemId)
    if (!it) continue
    if (it.trackBatch) lines.push(...(await spread(it, diff, c.date))); else lines.push(adjLine(it, diff))
  }
  let adjustId = '', adjustNo = ''
  if (lines.length) {
    const v = await newVoucher('adjust')
    const why = [...new Set(counted.filter(l => variance(l) && l.reason).map(l => l.reason))].join(', ')
    Object.assign(v, { category: 'Stock count', notes: [c.name, why].filter(Boolean).join(' · '), lines, totals: calcTotals(lines, false) })
    const saved = await saveVoucher(v)
    adjustId = saved.id; adjustNo = saved.no
  }
  const t = today()
  for (const l of counted) { const it = await db.items.get(l.itemId); if (it) await saveRecord('items', { ...it, countedAt: t }) }
  const done = await saveRecord('counts', { ...c, status: 'posted' as const, adjustId, adjustNo, postedAt: Date.now() })
  const off = counted.filter(l => variance(l)).length
  await audit('count.post', c.name, `${counted.length} counted · ${off ? off + ' did not match' : 'all matched'}${adjustNo ? ' · ' + adjustNo : ''}`)
  return done
}

export type Accuracy = { counted: number; matched: number; pct: number | null; netValue: number; lossValue: number }
/** How often the shelf matched the books in counts posted since `from`, and what the differences were worth at cost. */
export async function accuracy(counts: Count[], from = addDays(today(), -90)): Promise<Accuracy> {
  let counted = 0, matched = 0, net = 0, loss = 0
  for (const c of counts) {
    if (c.status !== 'posted' || c.deleted || c.date < from) continue
    for (const l of c.lines) {
      if (l.counted === null) continue
      counted++
      const d = variance(l)
      if (!d) { matched++; continue }
      const cost = (await db.items.get(l.itemId))?.purchaseRate ?? 0
      net += d * cost
      if (d < 0) loss += -d * cost
    }
  }
  return { counted, matched, pct: counted ? Math.round((matched / counted) * 1000) / 10 : null, netValue: r2(net), lossValue: r2(loss) }
}
