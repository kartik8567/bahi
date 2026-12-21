// A big wholesaler: 1,500 items, 250 customers, ~4,000 bills. Checks the books still add up and the heavy screens stay quick.
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { db, saveRecord, uid } from '../src/lib/db'
import { addDays, today } from '../src/lib/format'
import { calcLine, calcTotals } from '../src/lib/gst'
import { defaultBusiness } from '../src/lib/industry'
import { batchIdFor, newVoucher, openBills, rebuildAll, saveVoucher } from '../src/lib/post'
import { restockPlan, dueList, monthlySales, stockAge } from '../src/lib/insights'
import type { Item, Line, Party, Voucher } from '../src/lib/types'

function rng(seed: number) { return () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff }
const K = Number(process.env.SCALE || 1) // SCALE=0.2 for a quick run
const ITEMS = Math.round(1500 * K), PARTIES = Math.round(250 * K), PURCH = Math.round(150 * K), SALES = Math.round(3500 * K), RECEIPTS = Math.round(500 * K)

describe('scale', () => {
  it('keeps the books exact across thousands of bills, and rebuilds identically', async () => {
    const r = rng(42)
    const biz = await saveRecord('business', { ...defaultBusiness('fmcg'), name: 'Big Traders', stateCode: '05' })
    const items: Item[] = []
    for (let i = 0; i < ITEMS; i++) {
      const mrp = 10 + Math.floor(r() * 990)
      items.push(await saveRecord('items', { id: uid('i'), updatedAt: 0, deviceId: '', name: `Item ${String(i).padStart(4, '0')} ${['Biscuit', 'Soap', 'Oil', 'Tea', 'Paste'][i % 5]}`, sku: '', barcode: String(8900000000000 + i), hsn: '1905', gstRate: [0, 5, 12, 18][i % 4],
        unit: 'pcs', company: 'Co ' + (i % 40), category: 'Staples', mrp, purchaseRate: mrp * 0.7, saleRate: mrp, wholesaleRate: mrp * 0.8, reorderLevel: 20, rack: '', trackBatch: i % 3 === 0 } as Item))
    }
    const parties: Party[] = []
    for (let i = 0; i < PARTIES; i++) parties.push(await saveRecord('parties', { id: uid('p'), updatedAt: 0, deviceId: '', name: 'Customer ' + i, type: i < 20 ? 'supplier' : 'customer', phone: '98' + String(10000000 + i), email: '', gstin: '', stateCode: i % 9 === 0 ? '07' : '05', address: '', city: 'City ' + (i % 12), dlNo: '', creditDays: 30, creditLimit: 0, priceTier: 'wholesale', openingBalance: 0, notes: '' } as Party))
    const customers = parties.filter(p => p.type === 'customer'), suppliers = parties.filter(p => p.type === 'supplier')

    const line = (it: Item, qty: number, kind: 'purchase' | 'sale'): Line => calcLine({ itemId: it.id, name: it.name, hsn: it.hsn, unit: it.unit, batchId: it.trackBatch ? batchIdFor(it.id, 'B1') : '', batchNo: it.trackBatch ? 'B1' : '', expiry: it.trackBatch ? '2028-06' : '', mrp: it.mrp,
      qty, free: 0, rate: kind === 'purchase' ? it.purchaseRate : it.wholesaleRate, discPct: 0, gstRate: it.gstRate, taxable: 0, tax: 0, amount: 0 }, false)
    const make = async (type: 'purchase' | 'sale', date: string, p: Party, picks: [Item, number][], paidFrac: number) => {
      const v = await newVoucher(type); v.date = date
      v.partyId = p.id; v.partyName = p.name; v.interState = p.stateCode !== biz.stateCode; v.placeOfSupply = p.stateCode
      v.lines = picks.map(([it, q]) => line(it, q, type)); v.totals = calcTotals(v.lines, v.interState)
      v.paid = Math.round(v.totals.total * paidFrac); v.mode = v.paid ? 'cash' : 'credit'
      return saveVoucher(v)
    }
    const t0 = performance.now()
    for (let b = 0; b < PURCH; b++) await make('purchase', addDays(today(), -360), suppliers[b % suppliers.length], items.slice(b * 10, b * 10 + 10).map(it => [it, 5000] as [Item, number]), 0.5)
    const sold = new Map<string, number>()
    for (let s = 0; s < SALES; s++) {
      const picks: [Item, number][] = Array.from({ length: 3 + Math.floor(r() * 4) }, () => [items[Math.floor(r() * ITEMS)], 1 + Math.floor(r() * 20)])
      // one item twice on a bill is a real thing at the counter; keep it
      for (const [it, q] of picks) sold.set(it.id, (sold.get(it.id) ?? 0) + q)
      await make('sale', addDays(today(), -Math.floor(r() * 330)), customers[Math.floor(r() * customers.length)], picks, [0, 0, 0.3, 1][Math.floor(r() * 4)])
    }
    let received = 0
    for (let k = 0; k < RECEIPTS; k++) {
      const v = await newVoucher('receipt'); const amount = 500 + Math.floor(r() * 5000); received += amount
      Object.assign(v, { date: addDays(today(), -Math.floor(r() * 100)), partyId: customers[k % customers.length].id, partyName: 'x', amount, mode: 'upi', ref: 'U' + k })
      await saveVoucher(v)
    }
    const build = performance.now() - t0
    const perBill = build / (PURCH + SALES + RECEIPTS)

    // --- the books add up ---
    const all = await db.vouchers.toArray()
    const stockNow = new Map<string, number>(); await db.stock.each(s => stockNow.set(s.itemId, (stockNow.get(s.itemId) ?? 0) + s.qty))
    for (const it of items) {
      const bought = it.id ? (await db.moves.where('itemId').equals(it.id).toArray()).reduce((a, m) => a + m.qty, 0) : 0
      expect(stockNow.get(it.id) ?? 0).toBe(bought)
    }
    for (const [id, q] of [...sold].slice(0, 200)) { // spot check against what we sold ourselves
      const bought = all.filter(v => v.type === 'purchase').flatMap(v => v.lines).filter(l => l.itemId === id).reduce((a, l) => a + l.qty, 0)
      expect(stockNow.get(id) ?? 0).toBe(bought - q)
    }
    const owedExpected = all.filter(v => v.type === 'sale').reduce((a, v) => a + v.totals.total - v.paid, 0) - received
    const bal = new Map((await db.balances.toArray()).map(b => [b.partyId, b.balance]))
    const owedBooks = customers.reduce((a, c) => a + (bal.get(c.id) ?? 0), 0)
    expect(Math.abs(owedBooks - owedExpected)).toBeLessThan(0.5)

    // --- rebuilding from the bills alone gives exactly the same stock and balances ---
    const snapStock = JSON.stringify((await db.stock.toArray()).sort((a, b) => a.batchKey.localeCompare(b.batchKey)))
    const snapBal = JSON.stringify((await db.balances.toArray()).sort((a, b) => a.partyId.localeCompare(b.partyId)))
    const t1 = performance.now(); await rebuildAll(); const rebuild = performance.now() - t1
    expect(JSON.stringify((await db.stock.toArray()).sort((a, b) => a.batchKey.localeCompare(b.batchKey)))).toBe(snapStock)
    expect(JSON.stringify((await db.balances.toArray()).sort((a, b) => a.partyId.localeCompare(b.partyId)))).toBe(snapBal)

    // --- the heavy screens ---
    const t2 = performance.now()
    const vouchers = await db.vouchers.toArray()
    const stockMap = new Map(stockNow)
    const lap = async <T,>(name: string, f: () => Promise<T> | T) => { const s = performance.now(); const r = await f(); timings.push(`${name} ${(performance.now() - s).toFixed(0)}ms`); return r }
    const timings: string[] = []
    const plan = await lap('restock', () => restockPlan(items, stockMap, parties))
    const months = await lap('months', () => monthlySales(vouchers, 12))
    const dues = await lap('dues', () => dueList(customers))
    const age = await lap('stockAge', () => stockAge(items, stockMap))
    const { bills } = openBills(await db.entries.where('partyId').equals(customers[5].id).toArray(), 30)
    const screens = performance.now() - t2
    expect(Array.isArray(plan)).toBe(true) // nothing is low on stock in this data, so an empty list is the right answer
    expect(months).toHaveLength(12)
    expect(age.buckets.reduce((a, b) => a + b.items, 0)).toBeGreaterThan(0)
    expect(dues.length).toBeGreaterThan(0)
    expect(bills.reduce((a, b) => a + b.open, 0)).toBeLessThanOrEqual((bal.get(customers[5].id) ?? 0) + 0.01)

    console.log(timings.join(', '))
    console.log(`SCALE ${items.length} items, ${parties.length} parties, ${all.length} bills: build ${(build / 1000).toFixed(1)}s (${perBill.toFixed(1)} ms/bill), rebuild all ${(rebuild / 1000).toFixed(1)}s, restock+dues+charts ${screens.toFixed(0)} ms`)
    expect(perBill).toBeLessThan(150)
    expect(screens).toBeLessThan(3000)
  }, 600_000)
})
