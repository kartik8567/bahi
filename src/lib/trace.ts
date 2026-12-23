// Lot trace: where one lot came from and exactly who received it.
//
// When a supplier recalls a lot, a distributor has to tell every customer who got it, the same day. From paper
// invoices that takes hours; here every purchase, sale, return and adjustment already carries the lot, so the
// list is one search away. (For foods on the FDA's traceability list, records like this become mandatory.)
import { db } from './db'
import { addressOf, fmtDate, fmtExpiry, qty as fq, r2 } from './format'
import type { Batch, Item } from './types'

export type LotHit = { batch: Batch; item?: Item; onHand: number }
/** Find lots by lot number or by item name. */
export async function findLots(q: string, limit = 30): Promise<LotHit[]> {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const items = new Map((await db.items.toArray()).filter(i => !i.deleted).map(i => [i.id, i]))
  const stock = new Map((await db.stock.toArray()).map(s => [s.batchKey, s.qty]))
  const out: LotHit[] = []
  for (const b of await db.batches.toArray()) {
    if (b.deleted) continue
    const it = items.get(b.itemId)
    const hay = `${b.batchNo} ${it?.name ?? ''} ${it?.company ?? ''} ${it?.sku ?? ''}`.toLowerCase()
    if (words.every(w => hay.includes(w))) out.push({ batch: b, item: it, onHand: stock.get(b.id) ?? 0 })
  }
  return out.sort((a, b) => (a.item?.name ?? '').localeCompare(b.item?.name ?? '') || b.batch.updatedAt - a.batch.updatedAt).slice(0, limit)
}

/** Lots that still have stock on the shelf, soonest date first: the starting list before anything is typed. */
export async function shelfLots(limit = 25): Promise<LotHit[]> {
  const items = new Map((await db.items.toArray()).filter(i => !i.deleted).map(i => [i.id, i]))
  const stock = new Map((await db.stock.toArray()).map(s => [s.batchKey, s.qty]))
  return (await db.batches.toArray()).filter(b => !b.deleted && (stock.get(b.id) ?? 0) > 0 && items.has(b.itemId))
    .map(b => ({ batch: b, item: items.get(b.itemId), onHand: stock.get(b.id) ?? 0 }))
    .sort((a, b) => (a.batch.expiry || '9999').localeCompare(b.batch.expiry || '9999') || (a.item?.name ?? '').localeCompare(b.item?.name ?? '')).slice(0, limit)
}

export type TraceIn = { voucherId: string; no: string; date: string; supplier: string; supplierId: string; ref: string; qty: number }
export type TraceOut = { partyId: string; name: string; phone: string; email: string; address: string; qty: number; returned: number; first: string; last: string; bills: { voucherId: string; no: string; date: string; qty: number }[] }
export type LotTrace = {
  batch: Batch; item?: Item; received: TraceIn[]; shipped: TraceOut[]
  totals: { in: number; out: number; returned: number; adjusted: number; sentBack: number; onHand: number }
}

export async function traceLot(batchId: string): Promise<LotTrace | null> {
  const batch = await db.batches.get(batchId)
  if (!batch) return null
  const item = await db.items.get(batch.itemId)
  const moves = await db.moves.where('batchKey').equals(batchId).toArray()
  const received: TraceIn[] = []
  const byParty = new Map<string, TraceOut>()
  const totals = { in: 0, out: 0, returned: 0, adjusted: 0, sentBack: 0, onHand: 0 }
  for (const m of moves.sort((a, b) => a.date.localeCompare(b.date))) {
    const v = await db.vouchers.get(m.voucherId)
    totals.onHand += m.qty
    if (m.type === 'purchase') {
      totals.in += m.qty
      const hit = received.find(r => r.voucherId === m.voucherId)
      if (hit) hit.qty += m.qty
      else received.push({ voucherId: m.voucherId, no: v?.no ?? '', date: m.date, supplier: v?.partyName ?? '', supplierId: m.partyId, ref: v?.ref ?? '', qty: m.qty })
    } else if (m.type === 'purchase_return') totals.sentBack += -m.qty
    else if (m.type === 'adjust') totals.adjusted += m.qty
    else if (m.type === 'sale' || m.type === 'sale_return') {
      const key = m.partyId || 'walk-in:' + (v?.partyName ?? '')
      let row = byParty.get(key)
      if (!row) {
        const p = m.partyId ? await db.parties.get(m.partyId) : undefined
        row = { partyId: m.partyId, name: p?.name ?? (v?.partyName || 'Counter sale (no customer on record)'), phone: p?.phone ?? '', email: p?.email ?? '',
          address: addressOf(p?.shipTo || p?.address, p?.city), qty: 0, returned: 0, first: m.date, last: m.date, bills: [] }
        byParty.set(key, row)
      }
      if (m.type === 'sale') {
        row.qty += -m.qty; totals.out += -m.qty; row.last = m.date
        const bill = row.bills.find(b => b.voucherId === m.voucherId)
        if (bill) bill.qty += -m.qty; else row.bills.push({ voucherId: m.voucherId, no: v?.no ?? '', date: m.date, qty: -m.qty })
      } else { row.returned += m.qty; totals.returned += m.qty }
    }
  }
  for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] = r2(totals[k])
  return { batch, item, received, shipped: [...byParty.values()].sort((a, b) => b.qty - a.qty), totals }
}

const cell = (s: unknown) => { const t = String(s ?? ''); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t }
/** The customer list as a spreadsheet (CSV): one row per invoice, so it can be sorted and sent on. */
export function traceCsv(t: LotTrace): string {
  const head = ['Item', 'Lot', 'Best by', 'Customer', 'Phone', 'Email', 'Address', 'Invoice', 'Invoice date', 'Quantity', 'Unit', 'Returned by customer']
  const rows = t.shipped.flatMap(s => s.bills.map((b, i) => [t.item?.name ?? '', t.batch.batchNo, fmtExpiry(t.batch.expiry), s.name, s.phone, s.email, s.address, b.no, b.date, b.qty, t.item?.unit ?? '', i === 0 ? s.returned : '']))
  const src = t.received.map(r => ['RECEIVED FROM', r.supplier, r.ref || r.no, r.date, r.qty])
  return [head, ...rows, [], ['Source'], ...src].map(r => r.map(cell).join(',')).join('\r\n')
}

/** A plain recall notice to send to each customer who received the lot. */
export function recallText(bizName: string, t: LotTrace, s: TraceOut): string {
  return `Product notice from ${bizName}\n\n${t.item?.name ?? 'A product'}, lot ${t.batch.batchNo}${t.batch.expiry ? ' (best by ' + fmtExpiry(t.batch.expiry) + ')' : ''} is being recalled.\n` +
    `You received ${fq(s.qty)} ${t.item?.unit ?? ''} on ${s.bills.map(b => `invoice ${b.no} (${fmtDate(b.date)})`).join(', ')}.\n\n` +
    `Please stop selling or using it, set aside what you still have, and tell us how many you hold. We will arrange pickup and credit.\n\nThank you.`
}
