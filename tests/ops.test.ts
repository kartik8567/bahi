// The day-to-day automations, checked on the US sample business: collections, buying and receiving, cost changes,
// deliveries, shelf counts and lot trace. Each test follows the money or the stock through to where it should end up.
import 'fake-indexeddb/auto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { db } from '../src/lib/db'
import { account, collectRows, holdState, rowFor, stepFor } from '../src/lib/collect'
import { accuracy, countPlan, postCount, startCount, todaysList, variance } from '../src/lib/counts'
import { completeDelivery, linesFor, podHtml, runSummary, shortOf, stops } from '../src/lib/delivery'
import { addDays, addressOf, nDays, today } from '../src/lib/format'
import { restockPlan } from '../src/lib/insights'
import { applyPrices, costChanges, keepPrices, repriced, setAgreedPrice } from '../src/lib/pricing'
import { cancelPo, newPo, openQty, payablesDue, poIsOpen, poText, receivePo, savePo, settleClaim } from '../src/lib/purchasing'
import { quoteRate } from '../src/lib/orders'
import { setRegion } from '../src/lib/region'
import { loadUsDemo } from '../src/lib/seed-us'
import { findLots, recallText, shelfLots, traceCsv, traceLot } from '../src/lib/trace'
import type { Entry, FollowUp, Item, Party } from '../src/lib/types'

const t = today()
let items: Item[] = [], parties: Party[] = []
const item = (name: string) => items.find(i => i.name.startsWith(name))!
const party = (name: string) => parties.find(p => p.name.startsWith(name))!
const stockMap = async () => { const m = new Map<string, number>(); for (const s of await db.stock.toArray()) m.set(s.itemId, (m.get(s.itemId) ?? 0) + s.qty); return m }
const reload = async () => { items = (await db.items.toArray()).filter(i => !i.deleted); parties = (await db.parties.toArray()).filter(p => !p.deleted) }

beforeAll(async () => {
  await Promise.all(db.tables.map(x => x.clear()))
  await loadUsDemo()
  await reload()
}, 90_000)
afterAll(() => setRegion('IN'))

describe('collections ladder', () => {
  const p = { id: 'p', name: 'Corner Deli', type: 'customer', creditDays: 30, creditLimit: 0 } as Party
  const bill = (daysAgo: number, amount = 500): Entry => ({ id: 'e' + daysAgo, voucherId: 'v' + daysAgo, partyId: 'p', date: addDays(t, -daysAgo), amount, kind: 'sale', no: 'INV-' + daysAgo })
  const fu = (daysAgo: number, kind: FollowUp['kind'], promiseIn?: number): FollowUp => ({ id: 'f' + daysAgo + kind, updatedAt: 1, deviceId: 'd', partyId: 'p', partyName: p.name, at: Date.now() - daysAgo * 86400000,
    date: addDays(t, -daysAgo), kind, note: '', promiseDate: promiseIn === undefined ? '' : addDays(t, promiseIn), promiseAmount: 500, by: 'me' })

  it('moves from reminder to call to statement to hold to final notice', () => {
    expect(stepFor(0)).toBeNull()
    expect([1, 9, 10, 29, 30, 59, 60, 89, 90, 200].map(d => stepFor(d)!.id)).toEqual(['remind', 'remind', 'call', 'call', 'firm', 'firm', 'hold', 'hold', 'final', 'final'])
  })

  it('ages a ledger into buckets and ignores what is not due yet', () => {
    const a = account([bill(20), bill(45, 300), bill(100, 200), { ...bill(130, -150), kind: 'receipt' }], 30)
    expect(a.balance).toBe(850)
    expect(a.aging.current).toBe(500) // 20 days old on net 30
    expect(a.aging.d30).toBe(300) // 15 days late
    expect(a.aging.d90).toBe(50) // 70 days late, part paid: the payment came off the oldest invoice first
    expect(a.overdue).toBe(350)
    expect(a.oldestDays).toBe(70)
  })

  it('holds automatically at the limit, and a hand-set hold or release wins', () => {
    expect(holdState({}, 59, undefined).held).toBe(false)
    expect(holdState({}, 60, undefined).held).toBe(true)
    expect(holdState({}, 45, { holdDays: 45 }).held).toBe(true)
    expect(holdState({}, 500, { holdDays: 0 }).held).toBe(false)
    expect(holdState({ hold: 'off' }, 500, undefined).held).toBe(false)
    expect(holdState({ hold: 'on' }, 0, undefined).held).toBe(true)
  })

  it('knows what is already done: waits after a reminder, comes back after a week, and chases a broken promise', () => {
    const a = account([bill(45)], 30) // 15 days late: the call step
    expect(rowFor(p, a, [], undefined).todo).toBe('do')
    expect(rowFor(p, a, [], undefined).line).toMatch(/call/i)
    expect(rowFor(p, a, [fu(2, 'call')], undefined).todo).toBe('waiting')
    expect(rowFor(p, a, [fu(8, 'call')], undefined).todo).toBe('do')
    expect(rowFor(p, a, [fu(3, 'promise', 4)], undefined).todo).toBe('promised')
    expect(rowFor(p, a, [fu(6, 'promise', -1)], undefined).todo).toBe('broken')
    // a reminder sent at the earlier step does not count once the account reaches the next step
    expect(rowFor(p, a, [fu(12, 'reminder')], undefined).todo).toBe('do')
    expect(rowFor(p, account([bill(10)], 30), [], undefined).todo).toBe('none')
  })

  it('puts the sample customers in the right place on the work list', async () => {
    const rows = await collectRows(parties, await db.business.get('biz'))
    const by = new Map(rows.map(r => [r.party.name, r]))
    expect(by.get('Taj Mahal Restaurant')!.todo).toBe('broken')
    expect(by.get('Plano Fresh Mart')!.todo).toBe('promised')
    expect(by.get('Spice Route Market')!.todo).toBe('waiting')
    expect(by.get('Sunrise Catering')!.hold.held).toBe(true)
    expect(rows[0].party.name).toBe('Taj Mahal Restaurant') // broken promises come first
    expect(rows.every(r => r.acct.balance > 0.5 || r.party.hold === 'on')).toBe(true)
  })
})

describe('buying and receiving', () => {
  it('the sample has a late order, a part-received order and a finished one', async () => {
    const pos = (await db.pos.toArray()).sort((a, b) => a.date.localeCompare(b.date))
    expect(pos.map(p => p.status)).toEqual(['received', 'part', 'open'])
    const [, part, late] = pos
    expect(late.expected < t && poIsOpen(late)).toBe(true)
    expect(late.sentAt).toBeGreaterThan(0)
    const flour = part.lines.find(l => l.name.startsWith('Whole wheat'))!
    expect(openQty(flour)).toBe(20)
    expect(part.billIds).toHaveLength(1)
    const bill = (await db.vouchers.get(part.billIds[0]))!
    expect(bill.ref).toBe('GH-88214')
    expect(bill.lines.map(l => l.qty)).toEqual([200, 144, 40]) // only goods that arrived in good condition are bought
    expect(bill.totals.igst).toBe(0) // goods for resale carry no sales tax
    expect(poText(await db.business.get('biz'), part, new Map(items.map(i => [i.id, i])))).toContain('Basmati rice 10 lb')
  })

  it('short and damaged goods become credits the vendor owes, until they are settled', async () => {
    const claims = await db.claims.toArray()
    const open = claims.filter(c => c.status === 'open')
    expect(open.map(c => c.reason).sort()).toEqual(['damaged', 'short'])
    expect(open.find(c => c.reason === 'damaged')!.amount).toBe(83.2) // 16 bags of lentils at 5.20
    expect(open.find(c => c.reason === 'short')!.amount).toBe(61.2) // 12 soda at 5.10, billed but not delivered
    expect(claims.filter(c => c.status === 'credited')).toHaveLength(1)
    await settleClaim(open.find(c => c.reason === 'short')!, 'credited', 'CM-7')
    expect((await db.claims.toArray()).filter(c => c.status === 'open')).toHaveLength(1)
  })

  it('a new order is received in two trucks, and cannot be cancelled once goods came in', async () => {
    const metro = party('Metro Beverage'), soda = item('Soda'), trays = item('Foil trays')
    const before = await stockMap()
    const po = await savePo(newPo(metro, [{ itemId: soda.id, name: soda.name, unit: soda.unit, qty: 24, rate: 5.1, received: 0 }, { itemId: trays.id, name: trays.name, unit: trays.unit, qty: 40, rate: 3.2, received: 0 }]))
    expect(po.no).toMatch(/^PO-/)
    const first = await receivePo(po, [{ itemId: soda.id, good: 24, damaged: 0, rate: 5.1, batchNo: 'T-SO-1', expiry: '2099-01' }, { itemId: trays.id, good: 0, damaged: 0, rate: 3.2, batchNo: '', expiry: '' }],
      { date: t, billNo: 'A1', billedFull: false, photo: '', note: '' })
    expect(first.po.status).toBe('part')
    expect(first.claims).toHaveLength(0)
    await expect(cancelPo(first.po)).rejects.toThrow(/already received/)
    const second = await receivePo(first.po, [{ itemId: trays.id, good: 38, damaged: 2, rate: 3.2, batchNo: 'T-FT-1', expiry: '2099-01' }], { date: t, billNo: 'A2', billedFull: false, photo: '', note: '' })
    expect(second.po.status).toBe('received')
    expect(second.claims.map(c => [c.reason, c.amount])).toEqual([['damaged', 6.4]])
    const trayLine = second.po.lines.find(l => l.itemId === trays.id)!
    expect([trayLine.received, trayLine.damaged, openQty(trayLine)]).toEqual([38, 2, 0])
    const after = await stockMap()
    expect(after.get(soda.id)! - before.get(soda.id)!).toBe(24)
    expect(after.get(trays.id)! - before.get(trays.id)!).toBe(38) // the 2 damaged never entered stock
    await expect(receivePo(second.po, [], { date: t, billNo: '', billedFull: false, photo: '', note: '' })).rejects.toThrow(/closed/)
  })

  it('damaged goods on a part delivery are claimed, not waited for', async () => {
    const metro = party('Metro Beverage'), soda = item('Soda')
    const po = await savePo(newPo(metro, [{ itemId: soda.id, name: soda.name, unit: soda.unit, qty: 50, rate: 5.1, received: 0 }]))
    const r = await receivePo(po, [{ itemId: soda.id, good: 20, damaged: 5, rate: 5.1, batchNo: 'T-SO-2', expiry: '2099-01' }], { date: t, billNo: 'A3', billedFull: false, photo: '', note: '' })
    expect(r.po.status).toBe('part')
    expect(openQty(r.po.lines[0])).toBe(25) // 50 ordered - 20 on the shelf - 5 refused
    expect(r.claims.map(c => [c.reason, c.amount])).toEqual([['damaged', 25.5]])
    const row = (await restockPlan(items, await stockMap(), parties, (await db.pos.toArray()).filter(poIsOpen))).find(x => x.item.id === soda.id)
    if (row) expect(row.onOrder).toBe(25)
    const done = await receivePo(r.po, [{ itemId: soda.id, good: 25, damaged: 0, rate: 5.1, batchNo: 'T-SO-3', expiry: '2099-01' }], { date: t, billNo: 'A4', billedFull: false, photo: '', note: '' })
    expect(done.po.status).toBe('received')
  })

  it('lot-tracked goods cannot be received without their lot number', async () => {
    const metro = party('Metro Beverage'), candy = item('Mango candy')
    const po = await savePo(newPo(metro, [{ itemId: candy.id, name: candy.name, unit: candy.unit, qty: 24, rate: 1.9, received: 0 }]))
    await expect(receivePo(po, [{ itemId: candy.id, good: 24, damaged: 0, rate: 1.9, batchNo: '', expiry: '' }], { date: t, billNo: '', billedFull: false, photo: '', note: '' })).rejects.toThrow(/batch/i)
    await cancelPo(po)
    expect((await db.pos.get(po.id))!.status).toBe('cancelled')
  })

  it('the reorder list counts what is already on order and how long the vendor takes', async () => {
    await reload()
    const open = (await db.pos.toArray()).filter(poIsOpen)
    const plan = await restockPlan(items, await stockMap(), parties, open)
    const flour = plan.find(r => r.item.name.startsWith('Whole wheat'))
    expect(flour?.onOrder).toBe(20)
    expect(flour?.lead).toBe(5)
    expect(flour?.late).toBe(false) // something is already on its way
    const bare = await restockPlan(items, await stockMap(), parties)
    expect(bare.find(r => r.item.name.startsWith('Whole wheat'))!.suggest).toBeGreaterThan(flour!.suggest)
    for (const r of plan) if (r.item.packSize && r.item.packSize > 1) expect(r.suggest % r.item.packSize).toBe(0) // whole cases
    const due = await payablesDue(parties, 14)
    expect(due.total).toBeGreaterThan(0)
  })
})

describe('cost changes', () => {
  it('keeps the margin: the price moves by the same share as the cost', () => {
    expect(repriced(14.6, 12.4, 13.3)).toBe(15.66)
    expect(repriced(10, 0, 5)).toBe(10)
  })

  it('finds the rise on the last delivery, prices it, and stops asking once it is dealt with', async () => {
    await reload()
    const changes = await costChanges(items, parties)
    const rice = changes.find(c => c.item.name === 'Basmati rice 10 lb')!
    expect([rice.oldCost, rice.newCost, rice.pct]).toEqual([12.4, 13.3, 7.26])
    expect(rice.marginNow).toBeLessThan(rice.marginBefore)
    expect(rice.newWholesale).toBe(15.66)
    expect(rice.agreed.map(a => [a.name, a.price, a.next])).toEqual([['Abilene Family Grocers', 14.2, 15.23]])
    expect(rice.monthlyHit).toBeGreaterThan(0)
    const lentils = changes.find(c => c.item.name.startsWith('Red lentils'))!
    expect(changes.some(c => c.item.name.startsWith('Whole wheat'))).toBe(false) // same cost as before
    await applyPrices(rice, rice.newWholesale, rice.newRetail, true)
    await keepPrices(lentils)
    await reload()
    expect(item('Basmati rice 10 lb').wholesaleRate).toBe(15.66)
    expect(party('Abilene').prices![rice.item.id]).toBe(15.23)
    expect(item('Red lentils').wholesaleRate).toBe(lentils.item.wholesaleRate)
    const again = await costChanges(items, parties)
    expect(again.some(c => c.item.id === rice.item.id || c.item.id === lentils.item.id)).toBe(false)
  })

  it('an agreed price is what the customer is quoted', async () => {
    const taj = party('Taj Mahal'), oil = item('Vegetable oil')
    await setAgreedPrice(taj.id, oil.id, 31.5)
    expect(await quoteRate(oil, (await db.parties.get(taj.id))!)).toBe(31.5)
    await setAgreedPrice(taj.id, oil.id, 0)
    expect(await quoteRate(oil, (await db.parties.get(taj.id))!)).not.toBe(31.5)
  })
})

describe('deliveries', () => {
  it('the sample run: one stop left, and the short delivery made its own credit memo', async () => {
    const list = await stops(7)
    expect(list.filter(s => !s.d).map(s => s.v.partyName)).toEqual(['Abilene Family Grocers'])
    const taj = list.find(s => s.d?.status === 'partial')!
    expect(taj.v.partyName).toBe('Taj Mahal Restaurant')
    expect(shortOf(taj.d!).map(l => [l.name, l.qty - l.delivered, l.reason])).toEqual([['Paneer 14 oz', 12, 'damaged'], ['Foil trays 10 ct', 20, 'short']])
    const credit = (await db.vouchers.get(taj.d!.creditId))!
    expect(credit.type).toBe('sale_return')
    expect(credit.totals.total).toBe(130.8) // 12 x 4.40 + 20 x 3.90, no tax for a resale customer
    expect(taj.d!.writeOff).toBe('done')
    expect(taj.d!.collected).toBe(300)
    const stock = await stockMap()
    expect(stock.get(item('Paneer').id)).toBe(720) // the warm case came back and was written off
    expect(stock.get(item('Foil trays').id)).toBe(298) // the case that never left is back on the shelf (plus 38 received above)
    const html = podHtml(await db.business.get('biz'), taj.d!)
    expect(html).toContain('Received by Ravi')
    expect(html).toContain(credit.no)
    const sum = await runSummary()
    expect(sum).toMatchObject({ stops: 1, problems: 1, credits: 130.8, collected: 300 })
  })

  it('a full delivery makes no credit, and an invoice cannot be delivered twice', async () => {
    const stop = (await stops(7)).find(s => !s.d)!
    const lines = linesFor(stop.v)
    expect(lines.every(l => l.delivered === l.qty)).toBe(true)
    expect(lines.some(l => l.name === 'Delivery fee')).toBe(false)
    await expect(completeDelivery(stop.v, { lines: lines.map((l, i) => (i ? l : { ...l, delivered: l.qty - 1 })), receivedBy: '', sign: '', photo: '', note: '', collected: 0, mode: 'cash', ref: '' })).rejects.toThrow(/why/)
    const r = await completeDelivery(stop.v, { lines, receivedBy: 'Dana', sign: '', photo: '', note: '', collected: 0, mode: 'cash', ref: '' })
    expect(r.d.status).toBe('delivered')
    expect(r.credit).toBeUndefined()
    await expect(completeDelivery(stop.v, { lines, receivedBy: '', sign: '', photo: '', note: '', collected: 0, mode: 'cash', ref: '' })).rejects.toThrow(/already/)
    expect((await stops(7)).filter(s => !s.d)).toHaveLength(0)
  })
})

describe('shelf counts', () => {
  it('the sample count posted one shortage and marked nine items as counted', async () => {
    const [c] = (await db.counts.toArray()).filter(x => x.status === 'posted')
    expect(c.lines).toHaveLength(9)
    expect(c.lines.filter(l => variance(l)).map(l => [l.name, variance(l), l.reason])).toEqual([['Ghee 32 oz', -2, 'Damaged or spoiled']])
    const adj = (await db.vouchers.get(c.adjustId))!
    expect(adj.type).toBe('adjust')
    expect(adj.lines.map(l => l.qty)).toEqual([-2])
    expect(adj.lines[0].batchNo).toBe('SD-GH-1125') // taken from the lot on the shelf
    const acc = await accuracy(await db.counts.toArray())
    expect([acc.counted, acc.matched, acc.pct]).toEqual([9, 8, 88.9])
    expect(acc.lossValue).toBe(19.2)
  })

  it('lists what is due in shelf order and posts extras and shortages', async () => {
    await reload()
    const plan = await countPlan(items, await stockMap())
    const due = plan.filter(r => r.due)
    expect(due.map(r => r.item.name).sort()).toEqual(['Frozen paratha 5 ct', 'Paneer 14 oz', 'Red lentils 4 lb', 'Vegetable oil 35 lb jug'])
    expect(plan.find(r => r.item.name === 'Ghee 32 oz')!.daysSince).toBe(0)
    const list = todaysList(plan, 12)
    expect(list.map(r => r.item.rack)).toEqual(['A4', 'A4', 'A5', 'A5'])
    const c = await startCount(list, 'Test count', true)
    const oil = item('Vegetable oil'), lentils = item('Red lentils')
    const before = await stockMap()
    const posted = await postCount({ ...c, lines: c.lines.map(l => l.itemId === oil.id ? { ...l, counted: l.expected + 3, reason: 'Found extra' } : l.itemId === lentils.id ? { ...l, counted: l.expected - 5, reason: 'Missing' } : l) })
    expect(posted.status).toBe('posted')
    const after = await stockMap()
    expect(after.get(oil.id)! - before.get(oil.id)!).toBe(3)
    expect(after.get(lentils.id)! - before.get(lentils.id)!).toBe(-5)
    expect((await db.stock.toArray()).filter(s => s.qty < 0)).toEqual([])
    const again = await countPlan((await db.items.toArray()).filter(i => !i.deleted), after)
    expect(again.filter(r => r.due).map(r => r.item.name).sort()).toEqual(['Frozen paratha 5 ct', 'Paneer 14 oz']) // the two not counted stay due
    await expect(postCount(posted)).rejects.toThrow(/already/)
  })
})

describe('lot trace', () => {
  it('follows one lot from the vendor to every customer and back', async () => {
    const hits = await findLots('gh-r20')
    expect(hits).toHaveLength(1)
    const tr = (await traceLot(hits[0].batch.id))!
    expect(tr.received.map(r => [r.supplier, r.qty])).toEqual([['Golden Harvest Imports', 600]])
    expect(tr.shipped.map(s => s.name)).toEqual(expect.arrayContaining(['Spice Route Market', 'Taj Mahal Restaurant', 'Frisco Community Church', 'Sunrise Catering']))
    expect(tr.totals.in - tr.totals.out + tr.totals.returned + tr.totals.adjusted - tr.totals.sentBack).toBe(tr.totals.onHand)
    expect(tr.totals.onHand).toBe(hits[0].onHand)
    const spice = tr.shipped.find(s => s.name === 'Spice Route Market')!
    expect(spice.qty).toBe(360) // 20 + 15 + 10 pallets of 8
    expect(spice.bills).toHaveLength(3)
    const csv = traceCsv(tr)
    expect(csv.split('\r\n')[0]).toContain('Customer,Phone,Email')
    expect(csv).toContain('Spice Route Market')
    expect(csv).toContain('RECEIVED FROM,Golden Harvest Imports')
    expect(recallText('Demo Wholesale Foods', tr, spice)).toContain('lot GH-R20-0924')
  })

  it('lists what is on the shelf with the soonest date first', async () => {
    const lots = await shelfLots()
    expect(lots.length).toBeGreaterThan(3)
    expect(lots.every(l => l.onHand > 0)).toBe(true)
    const dates = lots.map(l => l.batch.expiry || '9999')
    expect(dates).toEqual([...dates].sort())
    expect(await shelfLots(2)).toHaveLength(2)
  })

  it('finds lots by item name and returns nothing for an empty search', async () => {
    expect(await findLots('   ')).toEqual([])
    expect((await findLots('paneer')).map(h => h.batch.batchNo)).toEqual(['SD-PN-1225'])
    expect(await traceLot('nope')).toBeNull()
  })
})

describe('wording helpers', () => {
  it('says one day and many days', () => {
    expect([nDays(0), nDays(1), nDays(2)]).toEqual(['0 days', '1 day', '2 days'])
  })
  it('does not repeat a city the street address already names', () => {
    expect(addressOf('1402 Pine St, Abilene, TX 79601', 'Abilene')).toBe('1402 Pine St, Abilene, TX 79601')
    expect(addressOf('88 Legacy Dr', 'Plano')).toBe('88 Legacy Dr, Plano')
    expect(addressOf('', 'Plano')).toBe('Plano')
    expect(addressOf(undefined, undefined)).toBe('')
  })
})
