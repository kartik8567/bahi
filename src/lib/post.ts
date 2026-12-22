// Posting engine: turns a voucher into derived stock moves + party ledger entries.
// Derived tables are local caches; they can be wiped and rebuilt from vouchers
// at any time (Settings → Rebuild), which is also what happens after a sync.

import { db, deviceId, getMeta, saveRecord, setMeta, uid } from './db'
import { addDays, fyCode, fyStart, money, r2, today } from './format'
import { actor, audit, requirePerm } from './auth'
import { assertNotLocked } from './subscription'
import type { Batch, Entry, Item, Move, Party, Perm, Voucher, VoucherType } from './types'

export const VT: Record<VoucherType, { label: string; prefix: string; stock: -1 | 0 | 1; ledger: -1 | 0 | 1 }> = {
  sale: { label: 'Sale', prefix: 'INV-', stock: -1, ledger: 1 },
  purchase: { label: 'Purchase', prefix: 'PUR-', stock: 1, ledger: -1 },
  sale_return: { label: 'Sale return', prefix: 'CN-', stock: 1, ledger: -1 },
  purchase_return: { label: 'Purchase return', prefix: 'DN-', stock: -1, ledger: 1 },
  receipt: { label: 'Payment in', prefix: 'RCT-', stock: 0, ledger: -1 },
  payment: { label: 'Payment out', prefix: 'PAY-', stock: 0, ledger: 1 },
  expense: { label: 'Expense', prefix: 'EXP-', stock: 0, ledger: 0 },
  adjust: { label: 'Stock adjustment', prefix: 'ADJ-', stock: 1, ledger: 0 },
}

/** Which permission makes each kind of document. */
export const TYPE_PERM: Record<VoucherType, Perm> = {
  sale: 'sell', sale_return: 'sell', purchase: 'buy', purchase_return: 'buy',
  receipt: 'money_in', payment: 'money_out', expense: 'money_out', adjust: 'stock_adjust',
}
const worth = (v: Voucher) => money(v.lines.length ? v.totals.total : v.amount)

export const batchIdFor = (itemId: string, batchNo: string) => `${itemId}|${batchNo.trim().toUpperCase()}`
export const batchKeyOf = (itemId: string, batchId: string) => batchId || itemId

/** Per-device numbering keeps GST invoice numbers unique without a network.
 *  Format: INV-A/2627/0001 (≤16 chars, resets every financial year). */
export async function deviceCode(): Promise<string> {
  return getMeta<string>('deviceCode', 'A')
}
export async function peekNumber(type: VoucherType, date: string): Promise<string> {
  const fy = fyCode(date)
  const n = (await getMeta<number>(`no:${type}:${fy}`, 0)) + 1
  return `${VT[type].prefix}${await deviceCode()}/${fy}/${String(n).padStart(4, '0')}`
}
async function takeNumber(type: VoucherType, date: string): Promise<string> {
  const fy = fyCode(date)
  const key = `no:${type}:${fy}`
  const n = (await getMeta<number>(key, 0)) + 1
  await setMeta(key, n)
  return `${VT[type].prefix}${await deviceCode()}/${fy}/${String(n).padStart(4, '0')}`
}

async function removeDerived(voucherId: string) {
  const moves = await db.moves.where('voucherId').equals(voucherId).toArray()
  for (const m of moves) {
    const s = await db.stock.get(m.batchKey)
    if (s) await db.stock.put({ ...s, qty: r2(s.qty - m.qty) })
  }
  await db.moves.where('voucherId').equals(voucherId).delete()
  const entries = await db.entries.where('voucherId').equals(voucherId).toArray()
  for (const e of entries) {
    const b = await db.balances.get(e.partyId)
    if (b) await db.balances.put({ ...b, balance: r2(b.balance - e.amount) })
  }
  await db.entries.where('voucherId').equals(voucherId).delete()
}

async function addMove(m: Move) {
  await db.moves.put(m)
  const s = await db.stock.get(m.batchKey)
  await db.stock.put({ batchKey: m.batchKey, itemId: m.itemId, qty: r2((s?.qty ?? 0) + m.qty) })
}
async function addEntry(e: Entry) {
  await db.entries.put(e)
  const b = await db.balances.get(e.partyId)
  await db.balances.put({ partyId: e.partyId, balance: r2((b?.balance ?? 0) + e.amount) })
}

const DERIVED = () => [db.moves, db.entries, db.stock, db.balances, db.items, db.batches]

/** (Re)derive one voucher. Idempotent. */
export async function postVoucher(v: Voucher) {
  await db.transaction('rw', DERIVED(), async () => {
    await removeDerived(v.id)
    if (v.deleted || v.status === 'cancelled') return
    const meta = VT[v.type]
    if (meta.stock !== 0) {
      for (let i = 0; i < v.lines.length; i++) {
        const l = v.lines[i]
        const units = (l.qty || 0) + (l.free || 0)
        if (!l.itemId || !units || l.svc) continue
        let cost = 0
        if (v.type === 'purchase') cost = units ? l.taxable / units : l.rate
        else {
          const b = l.batchId ? await db.batches.get(l.batchId) : undefined
          const it = await db.items.get(l.itemId)
          cost = b?.purchaseRate || it?.purchaseRate || 0
        }
        await addMove({
          id: v.id + ':' + i, voucherId: v.id, type: v.type, date: v.date, itemId: l.itemId,
          batchKey: batchKeyOf(l.itemId, l.batchId), partyId: v.partyId,
          qty: r2(meta.stock * units), rate: l.rate, cost: r2(cost),
        })
      }
    }
    if (v.partyId && meta.ledger !== 0) {
      const isTrade = ['sale', 'purchase', 'sale_return', 'purchase_return'].includes(v.type)
      const gross = isTrade ? v.totals.total : v.amount
      await addEntry({ id: v.id + ':bill', voucherId: v.id, partyId: v.partyId, date: v.date, amount: r2(meta.ledger * gross), kind: v.type, no: v.no })
      if (isTrade && v.paid > 0) {
        await addEntry({ id: v.id + ':paid', voucherId: v.id, partyId: v.partyId, date: v.date, amount: r2(-meta.ledger * v.paid), kind: 'settled', no: v.no })
      }
    }
  })
}

export async function postPartyOpening(p: Party) {
  await db.transaction('rw', DERIVED(), async () => {
    const id = 'open:' + p.id
    await removeDerived(id)
    if (!p.deleted && p.openingBalance) {
      await addEntry({ id: id + ':bill', voucherId: id, partyId: p.id, date: '2000-01-01', amount: r2(p.openingBalance), kind: 'opening', no: 'Opening' })
    }
  })
}

export async function rebuildAll() {
  await db.transaction('rw', [db.moves, db.entries, db.stock, db.balances], async () => {
    await Promise.all([db.moves.clear(), db.entries.clear(), db.stock.clear(), db.balances.clear()])
  })
  const parties = await db.parties.toArray()
  for (const p of parties) await postPartyOpening(p)
  const vouchers = await db.vouchers.orderBy('date').toArray()
  for (const v of vouchers) await postVoucher(v)
}

/** Save a voucher: assign number, create purchase batches, store, post, queue for sync. */
/** Reject numbers that would corrupt stock or balances: negative quantities, rates below zero, discounts over 100%, empty dates. */
export function checkVoucher(v: Voucher) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) throw new Error('Pick a valid date')
  if (v.type === 'receipt' || v.type === 'payment' || v.type === 'expense') {
    if (!Number.isFinite(v.amount) || v.amount <= 0) throw new Error('Enter an amount greater than zero')
    return
  }
  if (!Number.isFinite(v.paid) || v.paid < 0) throw new Error('Amount received cannot be negative')
  for (const l of v.lines) {
    const nums = [l.qty, l.free || 0, l.rate, l.discPct || 0]
    if (nums.some(n => !Number.isFinite(n))) throw new Error(l.name + ': check the numbers')
    if (v.type !== 'adjust' && l.qty < 0) throw new Error(l.name + ': quantity cannot be negative')
    if ((l.free || 0) < 0) throw new Error(l.name + ': free quantity cannot be negative')
    if (l.rate < 0) throw new Error(l.name + ': rate cannot be negative')
    if ((l.discPct || 0) < 0 || (l.discPct || 0) > 100) throw new Error(l.name + ': discount must be between 0 and 100%')
  }
}

export async function saveVoucher(v: Voucher): Promise<Voucher> {
  const isNew = !v.no
  await assertNotLocked()
  requirePerm(TYPE_PERM[v.type], 'make a ' + VT[v.type].label.toLowerCase())
  checkVoucher(v)
  const before = isNew ? undefined : await db.vouchers.get(v.id)
  if (before) {
    requirePerm('edit_bills', 'edit saved bills')
    if (before.einv?.irn && before.einv.status === 'active') throw new Error('This bill has an IRN and cannot be edited')
  }
  const who = actor()
  if (isNew) { v.no = await takeNumber(v.type, v.date); v.createdById = who.id; v.createdBy = who.name }
  else v.editedBy = who.name
  // purchases (and positive adjustments) create/refresh batches
  if (v.type === 'purchase' || v.type === 'adjust') {
    for (const l of v.lines) {
      const item = await db.items.get(l.itemId)
      if (!item?.trackBatch || !l.batchNo) continue
      const id = batchIdFor(l.itemId, l.batchNo)
      l.batchId = id
      const existing = await db.batches.get(id)
      const units = (l.qty || 0) + (l.free || 0)
      const cost = v.type === 'purchase' && units ? r2(l.taxable / units) : existing?.purchaseRate || item.purchaseRate
      const b: Batch = {
        id, itemId: l.itemId, batchNo: l.batchNo.trim().toUpperCase(), expiry: l.expiry || existing?.expiry || '',
        mrp: l.mrp || existing?.mrp || item.mrp, purchaseRate: cost, updatedAt: 0, deviceId: '',
      }
      await saveRecord('batches', b)
      if (v.type === 'purchase') {
        // keep item master's last purchase rate current
        await saveRecord('items', { ...item, purchaseRate: cost, mrp: l.mrp || item.mrp })
      }
    }
  }
  const saved = await saveRecord('vouchers', v)
  await postVoucher(saved)
  await audit(isNew ? 'bill.create' : 'bill.edit', saved.no, before ? `${worth(before)} → ${worth(saved)}${saved.partyName ? ' · ' + saved.partyName : ''}` : `${worth(saved)}${saved.partyName ? ' · ' + saved.partyName : ''}`)
  return saved
}

export async function cancelVoucher(v: Voucher) {
  requirePerm('edit_bills', 'cancel bills')
  const saved = await saveRecord('vouchers', { ...v, status: 'cancelled' as const, cancelledBy: actor().name })
  await postVoucher(saved)
  await audit('bill.cancel', v.no, `${worth(v)}${v.partyName ? ' · ' + v.partyName : ''}`)
}

export async function newVoucher(type: VoucherType): Promise<Voucher> {
  return {
    id: uid('v'), updatedAt: 0, deviceId: await deviceId(), type, no: '', date: today(),
    partyId: '', partyName: '', partyGstin: '', channel: type === 'sale' ? 'b2b' : 'b2b',
    interState: false, placeOfSupply: '', taxInclusive: false, lines: [],
    totals: { gross: 0, discount: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, roundOff: 0, total: 0 },
    paid: 0, mode: 'credit', ref: '', chequeDate: '', category: '', amount: 0, notes: '', status: 'final',
  }
}

// ---------- queries ----------

export type BatchStock = { key: string; batchId: string; batchNo: string; expiry: string; mrp: number; cost: number; qty: number }

/** Batches with stock, First-Expiry-First-Out order. */
export async function batchesFor(item: Item): Promise<BatchStock[]> {
  const rows = await db.stock.where('itemId').equals(item.id).toArray()
  if (!item.trackBatch) {
    const q = rows.find(r => r.batchKey === item.id)?.qty ?? 0
    return [{ key: item.id, batchId: '', batchNo: '', expiry: '', mrp: item.mrp, cost: item.purchaseRate, qty: q }]
  }
  const out: BatchStock[] = []
  for (const r of rows) {
    if (r.batchKey === item.id) continue
    const b = await db.batches.get(r.batchKey)
    if (!b) continue
    out.push({ key: r.batchKey, batchId: b.id, batchNo: b.batchNo, expiry: b.expiry, mrp: b.mrp, cost: b.purchaseRate, qty: r.qty })
  }
  return out.sort((a, b) => (a.expiry || '9999').localeCompare(b.expiry || '9999'))
}

export async function lastRate(itemId: string, partyId: string, type: VoucherType): Promise<number | null> {
  if (!partyId) return null
  const moves = await db.moves.where('[itemId+partyId]').equals([itemId, partyId]).toArray()
  const m = moves.filter(x => x.type === type).sort((a, b) => b.date.localeCompare(a.date))[0]
  return m ? m.rate : null
}

export type OpenBill = { voucherId: string; no: string; date: string; due: string; amount: number; open: number; overdueDays: number }

/** Bill-wise outstanding using FIFO: payments settle the oldest bills first. */
export function openBills(entries: Entry[], creditDays: number, asOf = today()): { bills: OpenBill[]; advance: number } {
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
  const sign = Math.sign(sorted.reduce((s, e) => s + e.amount, 0)) || 1 // receivable (+1) or payable (-1)
  const bills: OpenBill[] = []
  let credit = 0
  for (const e of sorted) {
    const a = e.amount * sign
    // opening balances carry no bill date: treat them as due from the start of the financial year
    if (a > 0) bills.push({ voucherId: e.voucherId, no: e.no, date: e.date, due: e.kind === 'opening' ? fyStart(asOf) : addDays(e.date, creditDays), amount: a, open: a, overdueDays: 0 })
    else credit += -a
  }
  for (const b of bills) {
    const use = Math.min(b.open, credit)
    b.open = r2(b.open - use)
    credit = r2(credit - use)
  }
  const open = bills.filter(b => b.open > 0.009).map(b => {
    const od = Math.round((new Date(asOf).getTime() - new Date(b.due).getTime()) / 86400000)
    return { ...b, open: r2(b.open * sign), amount: r2(b.amount * sign), overdueDays: Math.max(0, od) }
  })
  return { bills: open, advance: r2(credit * sign) }
}
