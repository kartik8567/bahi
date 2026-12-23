// Read-only analysis over the books: what to reorder, who to chase, what is not moving.
// Everything here is derived from moves / entries / vouchers, so it is always in step with the books.
import { db } from './db'
import { addDays, daysBetween, today } from './format'
import { openBills } from './post'
import type { Item, Party, PurchaseOrder, Voucher } from './types'

// ---------- restock planner ----------
export type RestockRow = {
  item: Item
  stock: number
  sold: number // units sold in the window
  perDay: number
  daysLeft: number | null // null = nothing sold lately
  suggest: number // units to order
  supplierId: string
  supplierName: string
  lastCost: number // last purchase rate (₹/unit, before GST); 0 if never bought
  why: 'out' | 'low' | 'soon'
  onOrder: number // already on open purchase orders, not yet received
  lead: number // days the usual supplier takes to deliver
  late: boolean // stock runs out before a new order could arrive
}

export const RESTOCK_WINDOW = 45 // days of sales history used to judge speed
export const RESTOCK_COVER = 20 // order enough to last this many days
const LEAD = 3 // days a supplier takes when none is set on them

/**
 * Items that need ordering, with a suggested quantity and who you usually buy them from.
 * Counts what is already on open purchase orders, allows for the supplier's delivery time, and rounds up to whole cases.
 */
export async function restockPlan(items: Item[], stock: Map<string, number>, parties: Party[], openPos: PurchaseOrder[] = []): Promise<RestockRow[]> {
  const coming = new Map<string, number>()
  for (const po of openPos) if (!po.deleted && (po.status === 'open' || po.status === 'part')) for (const l of po.lines) coming.set(l.itemId, (coming.get(l.itemId) ?? 0) + Math.max(0, l.qty - l.received - (l.damaged ?? 0)))
  const leadOf = new Map(parties.map(p => [p.id, p.leadDays || LEAD]))
  const from = addDays(today(), -RESTOCK_WINDOW)
  const soldBy = new Map<string, number>()
  for (const m of await db.moves.where('date').aboveOrEqual(from).toArray()) {
    if (m.type === 'sale' || m.type === 'sale_return') soldBy.set(m.itemId, (soldBy.get(m.itemId) ?? 0) - m.qty)
  }
  const lastBuy = new Map<string, { date: string; partyId: string; rate: number }>()
  for (const m of await db.moves.where('type').equals('purchase').toArray()) {
    const cur = lastBuy.get(m.itemId)
    if (!cur || m.date >= cur.date) lastBuy.set(m.itemId, { date: m.date, partyId: m.partyId, rate: m.cost || m.rate })
  }
  const names = new Map(parties.map(p => [p.id, p.name]))
  const rows: RestockRow[] = []
  for (const item of items) {
    if (item.service) continue // fees and labor have no stock to reorder
    const have = stock.get(item.id) ?? 0
    const sold = Math.max(0, soldBy.get(item.id) ?? 0)
    const perDay = sold / RESTOCK_WINDOW
    const lb = lastBuy.get(item.id)
    const lead = (lb?.partyId && leadOf.get(lb.partyId)) || LEAD
    const onOrder = coming.get(item.id) ?? 0
    const avail = Math.max(0, have) + onOrder
    const daysLeft = perDay > 0 ? Math.max(0, have) / perDay : null
    const belowLevel = item.reorderLevel > 0 && avail <= item.reorderLevel
    // order when what is here and on its way will not last a week beyond the delivery time
    const runningOut = perDay > 0 && avail / perDay < 7 + lead && sold >= 3
    if (!belowLevel && !runningOut) continue
    const target = Math.max(perDay * (RESTOCK_COVER + lead - LEAD), item.reorderLevel * 2)
    const pack = item.packSize && item.packSize > 1 ? item.packSize : 1
    const suggest = Math.ceil(Math.ceil(target - avail) / pack) * pack
    if (suggest <= 0) continue
    rows.push({
      item, stock: have, sold, perDay, daysLeft, suggest,
      supplierId: lb?.partyId ?? '', supplierName: (lb?.partyId && names.get(lb.partyId)) || '', lastCost: lb?.rate ?? 0,
      why: have <= 0 ? 'out' : belowLevel ? 'low' : 'soon',
      onOrder, lead, late: daysLeft !== null && onOrder <= 0 && daysLeft < lead,
    })
  }
  return rows.sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999) || a.item.name.localeCompare(b.item.name))
}

// ---------- collections ----------
export type DueRow = { party: Party; balance: number; overdue: number; oldestDays: number; bills: number; limitUsed: number }

/** Customers who owe money, overdue first. */
export async function dueList(parties: Party[]): Promise<DueRow[]> {
  const out: DueRow[] = []
  for (const p of parties) {
    if (p.type === 'supplier') continue
    const entries = await db.entries.where('partyId').equals(p.id).toArray()
    const balance = entries.reduce((a, e) => a + e.amount, 0)
    if (balance <= 0.5) continue
    const { bills } = openBills(entries, p.creditDays)
    const od = bills.filter(b => b.overdueDays > 0)
    out.push({
      party: p, balance, overdue: od.reduce((a, b) => a + b.open, 0), oldestDays: od.length ? Math.max(...od.map(b => b.overdueDays)) : 0,
      bills: od.length, limitUsed: p.creditLimit > 0 ? balance / p.creditLimit : 0,
    })
  }
  return out.sort((a, b) => b.overdue - a.overdue || b.balance - a.balance)
}

/** Cheques that are still with us (or with the bank), nearest date first. */
export type ChequeRow = { v: Voucher; due: string; days: number; group: 'overdue' | 'today' | 'soon' | 'later' }
export function chequeList(vouchers: Voucher[]): ChequeRow[] {
  const t = today()
  return vouchers
    .filter(v => !v.deleted && v.status === 'final' && (v.type === 'receipt' || v.type === 'payment') && v.mode === 'cheque' && !v.chequeDone)
    .map(v => {
      const due = v.chequeDate || v.date
      const days = daysBetween(t, due)
      return { v, due, days, group: (days < 0 ? 'overdue' : days === 0 ? 'today' : days <= 7 ? 'soon' : 'later') as ChequeRow['group'] }
    })
    .sort((a, b) => a.due.localeCompare(b.due))
}

// ---------- charts ----------
const monthKey = (d: string) => d.slice(0, 7)

/** Sales per month for the last n months (oldest first). */
export function monthlySales(live: Voucher[], n = 12) {
  const t = today()
  const keys: string[] = []
  const d = new Date(t.slice(0, 8) + '01T12:00:00')
  d.setMonth(d.getMonth() - (n - 1))
  for (let i = 0; i < n; i++) { keys.push(d.toISOString().slice(0, 7)); d.setMonth(d.getMonth() + 1) }
  const sums = new Map(keys.map(k => [k, 0]))
  for (const v of live) if (v.type === 'sale' || v.type === 'sale_return') {
    const k = monthKey(v.date)
    if (sums.has(k)) sums.set(k, (sums.get(k) ?? 0) + (v.type === 'sale' ? v.totals.total : -v.totals.total))
  }
  return keys.map(k => ({ key: k, value: Math.max(0, sums.get(k) ?? 0) }))
}

/** Total sales on each weekday (Mon first) over the given vouchers. */
export function weekdaySales(live: Voucher[]) {
  const sums = [0, 0, 0, 0, 0, 0, 0]
  for (const v of live) if (v.type === 'sale') sums[(new Date(v.date + 'T12:00:00').getDay() + 6) % 7] += v.totals.total
  return sums
}

export function topBy(rows: { key: string; label: string; value: number }[], n: number) {
  const m = new Map<string, { key: string; label: string; value: number }>()
  for (const r of rows) {
    const cur = m.get(r.key)
    if (cur) cur.value += r.value; else m.set(r.key, { ...r })
  }
  return [...m.values()].filter(r => r.value > 0).sort((a, b) => b.value - a.value).slice(0, n)
}

export type AgeBucket = { label: string; items: number; value: number; tone: 'good' | 'info' | 'warn' | 'bad' }

/** How long stock has been sitting: buckets of days since each item last sold. */
export async function stockAge(items: Item[], stock: Map<string, number>) {
  const lastSold = new Map<string, string>()
  for (const m of await db.moves.where('type').equals('sale').toArray()) {
    const cur = lastSold.get(m.itemId)
    if (!cur || m.date > cur) lastSold.set(m.itemId, m.date)
  }
  const t = today()
  const buckets: AgeBucket[] = [
    { label: '0–30 days', items: 0, value: 0, tone: 'good' },
    { label: '31–60', items: 0, value: 0, tone: 'info' },
    { label: '61–90', items: 0, value: 0, tone: 'warn' },
    { label: '90+ days', items: 0, value: 0, tone: 'bad' },
    { label: 'Never sold', items: 0, value: 0, tone: 'bad' },
  ]
  const dead: { item: Item; qty: number; days: number | null; value: number }[] = []
  for (const it of items) {
    const q = stock.get(it.id) ?? 0
    if (q <= 0) continue
    const last = lastSold.get(it.id)
    const days = last ? daysBetween(last, t) : null
    const b = days === null ? 4 : days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3
    const value = q * it.purchaseRate
    buckets[b].items++
    buckets[b].value += value
    if (b >= 2) dead.push({ item: it, qty: q, days, value })
  }
  dead.sort((a, b) => (b.days ?? 9999) - (a.days ?? 9999) || b.value - a.value)
  return { buckets, dead }
}
