// Cost changes: when a supplier's price moves, say so, and work out the selling prices that keep the same margin.
//
// Supplier increases are easy to miss: the new cost sits on one line of one invoice, and the shop goes on selling at
// the old price for weeks. Every purchase is compared with the one before it; a change shows up as a short list
// with the new prices already worked out, to accept or dismiss.
import { db, saveRecord } from './db'
import { audit, requirePerm } from './auth'
import { addDays, money, r2, today } from './format'
import type { Item, Party } from './types'

export type CostChange = {
  item: Item
  oldCost: number
  newCost: number
  pct: number // + is an increase
  date: string
  supplierName: string
  marginBefore: number // % margin on the wholesale price at the old cost
  marginNow: number // the same price at the new cost
  newWholesale: number // prices that bring the margin back
  newRetail: number
  sold30: number // units sold in the last 30 days
  monthlyHit: number // what selling at the old price costs in a month (0 when the cost went down)
  agreed: { partyId: string; name: string; price: number; next: number }[] // customers with an agreed price for this item
}

const margin = (price: number, cost: number) => (price > 0 ? r2(((price - cost) / price) * 100) : 0)
/** Keep the same margin percentage: the price moves by the same proportion as the cost. */
export const repriced = (price: number, oldCost: number, newCost: number) => (oldCost > 0 ? r2(price * (newCost / oldCost)) : price)

/** Items whose latest purchase cost differs from the one before, and whose prices have not been looked at since. */
export async function costChanges(items: Item[], parties: Party[], minPct = 1): Promise<CostChange[]> {
  const byItem = new Map<string, { date: string; voucherId: string; cost: number; partyId: string }[]>()
  for (const m of await db.moves.where('type').equals('purchase').toArray()) {
    if (!(m.cost > 0)) continue
    const list = byItem.get(m.itemId) ?? []
    // several lots of one item on the same bill count once, at the latest line's cost
    const same = list.find(x => x.voucherId === m.voucherId)
    if (same) same.cost = m.cost
    else list.push({ date: m.date, voucherId: m.voucherId, cost: m.cost, partyId: m.partyId })
    byItem.set(m.itemId, list)
  }
  const names = new Map(parties.map(p => [p.id, p.name]))
  const since = addDays(today(), -30)
  const sold = new Map<string, number>()
  for (const m of await db.moves.where('date').aboveOrEqual(since).toArray()) if (m.type === 'sale' || m.type === 'sale_return') sold.set(m.itemId, (sold.get(m.itemId) ?? 0) - m.qty)
  const out: CostChange[] = []
  for (const item of items) {
    if (item.service) continue
    const list = (byItem.get(item.id) ?? []).sort((a, b) => a.date.localeCompare(b.date) || a.voucherId.localeCompare(b.voucherId))
    if (list.length < 2) continue
    const last = list[list.length - 1], prev = list[list.length - 2]
    const pct = r2(((last.cost - prev.cost) / prev.cost) * 100)
    if (Math.abs(pct) < minPct) continue
    if (item.priceSeenCost !== undefined && Math.abs(item.priceSeenCost - last.cost) < 0.005) continue
    out.push({
      item, oldCost: prev.cost, newCost: last.cost, pct, date: last.date, supplierName: names.get(last.partyId) ?? '',
      marginBefore: margin(item.wholesaleRate, prev.cost), marginNow: margin(item.wholesaleRate, last.cost),
      newWholesale: repriced(item.wholesaleRate, prev.cost, last.cost), newRetail: repriced(item.saleRate, prev.cost, last.cost),
      sold30: Math.max(0, sold.get(item.id) ?? 0), monthlyHit: r2(Math.max(0, last.cost - prev.cost) * Math.max(0, sold.get(item.id) ?? 0)),
      agreed: parties.filter(p => (p.prices?.[item.id] ?? 0) > 0).map(p => ({ partyId: p.id, name: p.name, price: p.prices![item.id], next: repriced(p.prices![item.id], prev.cost, last.cost) })),
    })
  }
  return out.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
}

/** Accept new prices for an item (and, if asked, move customers' agreed prices by the same proportion). */
export async function applyPrices(c: CostChange, wholesale: number, retail: number, agreedToo: boolean) {
  requirePerm('items', 'change prices')
  if (![wholesale, retail].every(n => Number.isFinite(n) && n >= 0)) throw new Error('Check the new prices')
  const cur = await db.items.get(c.item.id)
  if (!cur) return
  await saveRecord('items', { ...cur, wholesaleRate: r2(wholesale), saleRate: r2(retail), purchaseRate: c.newCost, priceSeenCost: c.newCost })
  if (agreedToo) for (const a of c.agreed) {
    const p = await db.parties.get(a.partyId)
    if (p?.prices?.[c.item.id]) await saveRecord('parties', { ...p, prices: { ...p.prices, [c.item.id]: a.next } })
  }
  await audit('item.rates', c.item.name, `cost ${money(c.oldCost)} → ${money(c.newCost)} · wholesale ${money(cur.wholesaleRate)} → ${money(wholesale)}${agreedToo && c.agreed.length ? ` · ${c.agreed.length} agreed prices moved` : ''}`)
}

/** Leave the prices as they are; the change is not shown again until the cost moves once more. */
export async function keepPrices(c: CostChange) {
  requirePerm('items', 'change prices')
  const cur = await db.items.get(c.item.id)
  if (cur) await saveRecord('items', { ...cur, purchaseRate: c.newCost, priceSeenCost: c.newCost })
}

/** Set, change or remove (price 0) one customer's agreed price for an item. */
export async function setAgreedPrice(partyId: string, itemId: string, price: number) {
  requirePerm('credit_terms', 'set customer prices')
  const p = await db.parties.get(partyId)
  if (!p) return
  const prices = { ...(p.prices ?? {}) }
  if (price > 0) prices[itemId] = r2(price); else delete prices[itemId]
  await saveRecord('parties', { ...p, prices })
}
