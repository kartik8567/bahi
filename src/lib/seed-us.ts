// Sample data for the United States edition: a made-up Texas grocery wholesaler with resale-certificate customers,
// Net 30 invoices, lots with best-by dates, and a small team with two weeks of time clock punches and a schedule.
// Everything here is invented. The tax rates and which items are taxable are EXAMPLES, not advice.
import { db, saveRecord, setMeta, uid } from './db'
import { addDays, daysBetween, fmtDate, today } from './format'
import { postCount, shelfOrder, startCount } from './counts'
import { completeDelivery, linesFor, stops } from './delivery'
import { aliasKey, parseOrder } from './intake'
import { newOrder, orderTaxRate, quoteRate, saveOrder } from './orders'
import { addClaim, markPoSent, newPo, receivePo, savePo, settleClaim } from './purchasing'
import { calcLine, calcTotals } from './gst'
import { INDUSTRIES, defaultBusiness } from './industry'
import { batchIdFor, newVoucher, postPartyOpening, saveVoucher } from './post'
import { setRegion } from './region'
import { hashSecret } from './auth'
import { weekStartOf } from './time'
import { gtinCheckDigit } from './us'
import { baseRate, exemptSnapshot } from './ustax'
import type { Business, Employee, FollowKind, FollowUp, Item, Line, OrderLine, Party, PayMode, PoLine, Punch, Shift, TimeOff, Voucher, VoucherType } from './types'

/** The clock-in PIN every demo employee has. */
export const DEMO_CLOCK_PIN = '1234'
const TAX = 8.25 // example combined sales-tax rate for the demo shop
/** A drawn squiggle standing in for a customer's signature on the sample deliveries. */
const SIGN = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 110"><path d="M18 78c22-40 38-58 46-44 6 12-18 44-8 46 14 2 30-52 44-44 10 6-12 38 2 38 12 0 22-30 34-28 10 2 0 26 12 26 16 0 26-36 44-34 12 2 4 30 22 28 18-2 30-18 62-22" fill="none" stroke="#111" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>')
/** The message a customer might text in; the sample order on the orders page was read from it. */
export const DEMO_TEXT_ORDER = 'Hi, the usual please plus 2 cases chickpeas and 6 paneer. No ghee this week.\nDeliver before 10am Friday. Thanks!'

/** A made-up UPC-A with a correct check digit. */
const upc = (n: number) => { const body = '0' + String(60000 + n).padStart(5, '0') + String(10000 + n * 7).slice(0, 5); return body + gtinCheckDigit(body) }

type Row = [name: string, brand: string, taxable: 0 | 1, unit: string, cost: number, wholesale: number, retail: number, pack: number, packName: string, category: string, reorder: number]
const ROWS: Row[] = [
  ['Basmati rice 20 lb', 'Golden Harvest', 0, 'bag', 20.8, 24.5, 29.99, 1, '', 'Rice & grains', 20],
  ['Basmati rice 10 lb', 'Golden Harvest', 0, 'bag', 12.4, 14.6, 17.99, 4, 'case', 'Rice & grains', 24],
  ['Whole wheat flour 20 lb', 'Golden Harvest', 0, 'bag', 12.9, 15.2, 18.99, 1, '', 'Flour & lentils', 20],
  ['Red lentils 4 lb', 'Golden Harvest', 0, 'bag', 4.9, 5.9, 7.49, 8, 'case', 'Flour & lentils', 32],
  ['Vegetable oil 35 lb jug', 'Prairie Gold', 0, 'each', 29.5, 34.0, 39.99, 1, '', 'Oil & ghee', 10],
  ['Ghee 32 oz', 'Sunrise Dairy', 0, 'each', 9.6, 11.4, 14.99, 12, 'case', 'Oil & ghee', 24],
  ['Turmeric powder 14 oz', 'Spice Garden', 0, 'each', 2.9, 3.6, 4.99, 12, 'case', 'Spices', 24],
  ['Chickpeas canned 15 oz', 'Spice Garden', 0, 'each', 0.82, 1.0, 1.29, 24, 'case', 'Canned & jarred', 48],
  ['Frozen paratha 5 ct', 'Sunrise Dairy', 0, 'pack', 2.4, 2.95, 3.99, 20, 'case', 'Frozen', 40],
  ['Paneer 14 oz', 'Sunrise Dairy', 0, 'each', 3.6, 4.4, 5.49, 12, 'case', 'Dairy', 24],
  ['Soda 12 pack', 'Metro Beverage', 1, 'each', 5.1, 6.2, 7.99, 2, 'case', 'Beverages', 12],
  ['Mango candy 8 oz', 'Metro Beverage', 1, 'each', 1.9, 2.4, 3.49, 24, 'case', 'Snacks', 24],
  ['Foil trays 10 ct', 'Metro Beverage', 1, 'pack', 3.2, 3.9, 5.49, 20, 'case', 'Supplies', 20],
]

export async function loadUsDemo() {
  setRegion('US')
  const biz: Business = defaultBusiness('us_grocery')
  Object.assign(biz, {
    region: 'US', name: 'Demo Wholesale Foods LLC (sample data)', address: '1200 Commerce Dr, Irving, TX 75061', city: 'Irving', pincode: '75061', stateCode: 'TX',
    phone: '(214) 555-0100', email: 'orders@example.com', gstin: '12-3456789', taxRate: TAX, otRule: 'weekly', autoBreakMin: 0,
    bankDetails: 'ACH or check payable to Demo Wholesale Foods LLC · ACH routing 000000000, account 000000000 (sample)',
    terms: 'A 1.5% monthly service charge may apply to late balances. Claims for damaged or short goods within 48 hours of delivery.',
    features: INDUSTRIES.us_grocery.features, defaultCreditDays: 30, einvoice: false,
  } as Partial<Business>)
  await saveRecord('business', biz)

  const items: Item[] = ROWS.map(([name, brand, taxable, unit, cost, wholesale, retail, pack, packName, category, reorder], i) => ({
    id: uid('i'), updatedAt: 0, deviceId: '', name, sku: 'DWF-' + String(100 + i), barcode: upc(i + 1), hsn: '', gstRate: taxable ? TAX : 0, taxable: !!taxable, unit, company: brand, category,
    mrp: 0, purchaseRate: cost, saleRate: retail, wholesaleRate: wholesale, reorderLevel: reorder, rack: 'A' + (1 + (i % 5)), trackBatch: true,
    ...(pack > 1 ? { packSize: pack, packUnit: packName } : {}),
  }))
  const delivery: Item = { id: uid('i'), updatedAt: 0, deviceId: '', name: 'Delivery fee', sku: 'DWF-SVC1', barcode: '', hsn: '', gstRate: 0, taxable: false, unit: 'each', company: '', category: 'Services',
    mrp: 0, purchaseRate: 0, saleRate: 25, wholesaleRate: 25, reorderLevel: 0, rack: '', trackBatch: false, service: true }
  for (const it of [...items, delivery]) await saveRecord('items', it)
  const [rice20, rice10, flour, lentils, oil, ghee, turmeric, chickpeas, paratha, paneer, soda, candy, trays] = items

  const t = today()
  const exp = (months: number) => { const d = new Date(); d.setMonth(d.getMonth() + months); return d.toISOString().slice(0, 7) }
  const mk = (name: string, type: Party['type'], city: string, zip: string, phone: string, days: number, limit: number, extra: Partial<Party> = {}, opening = 0): Party => ({
    id: uid('p'), updatedAt: 0, deviceId: '', name, type, phone, email: name.toLowerCase().replace(/[^a-z]+/g, '') + '@example.com', gstin: '', stateCode: 'TX',
    address: `${100 + Math.floor(Math.random() * 800)} Main St, ${city}, TX ${zip}`, city, pincode: zip, dlNo: '', creditDays: days, creditLimit: limit,
    priceTier: 'wholesale', openingBalance: opening, notes: '', ...extra,
  })
  const resale = (cert: string, expires = ''): Partial<Party> => ({ taxExempt: true, taxKind: 'resale', taxCert: cert, taxCertState: 'TX', taxCertExpires: expires })
  const parties: Party[] = [
    mk('Spice Route Market', 'customer', 'Irving', '75038', '(214) 555-0111', 30, 25000, { ...resale('RC-DEMO-1001'), earlyPct: 2, earlyDays: 10, shipTo: '455 Belt Line Rd, Irving, TX 75038',
      aliases: { [aliasKey('the big rice')]: rice20.id, [aliasKey('rotis')]: paratha.id }, prices: { [rice20.id]: 23.75, [ghee.id]: 11.1 } }),
    mk('Taj Mahal Restaurant', 'customer', 'Plano', '75074', '(972) 555-0122', 15, 8000, { ...resale('RC-DEMO-1002', addDays(t, 20)) }),
    mk('Plano Fresh Mart', 'customer', 'Plano', '75023', '(972) 555-0133', 30, 15000, { ...resale('RC-DEMO-1003', addDays(t, -40)) }, 1840),
    mk('Frisco Community Church', 'customer', 'Frisco', '75034', '(469) 555-0144', 0, 2000, { taxExempt: true, taxKind: 'nonprofit', taxCert: 'EX-DEMO-1004', taxCertState: 'TX', taxCertExpires: '' }),
    mk('Sunrise Catering', 'customer', 'Dallas', '75201', '(214) 555-0155', 15, 6000, { hold: 'on' }),
    mk('Abilene Family Grocers', 'customer', 'Abilene', '79601', '(325) 555-0166', 30, 10000, { taxRate: 7.25, prices: { [rice10.id]: 14.2 } }),
    mk('Golden Harvest Imports', 'supplier', 'Houston', '77002', '(713) 555-0177', 30, 0, { leadDays: 5, minOrder: 1500 }, -6200),
    mk('Prairie Dairy Supply', 'supplier', 'Fort Worth', '76102', '(817) 555-0188', 15, 0, { leadDays: 2 }),
    mk('Metro Beverage Distributing', 'supplier', 'Dallas', '75207', '(214) 555-0199', 30, 0, { leadDays: 3, minOrder: 500 }),
  ]
  for (const p of parties) { const s = await saveRecord('parties', p); await postPartyOpening(s) }
  const [spice, taj, plano, church, catering, abilene, harvest, prairie, metro] = parties

  type R = [Item, number] | [Item, number, string, string] | [Item, number, number]
  async function bill(type: VoucherType, daysAgo: number, p: Party | null, rows: R[], o: { paid?: number; mode?: PayMode; po?: string; name?: string; retail?: boolean } = {}) {
    const v = await newVoucher(type)
    v.date = addDays(t, -daysAgo)
    v.placeOfSupply = 'TX'
    const buy = type === 'purchase'
    if (p) {
      v.partyId = p.id; v.partyName = p.name; v.taxExempt = !buy && !!p.taxExempt
      if (!buy) { v.shipTo = p.shipTo || ''; if (p.taxExempt) v.exempt = exemptSnapshot(p) }
    } else v.partyName = o.name || 'Walk-in customer'
    if (o.po) v.po = o.po
    v.channel = o.retail ? 'b2c' : 'b2b'
    v.taxInclusive = false
    const lines: Line[] = []
    for (const r of rows) {
      const [item, q0] = r
      const q = item.service ? q0 : q0 * (buy ? 5 : o.retail ? 1 : 8) // wholesale invoices are by the pallet and case
      const lot = typeof r[2] === 'string' ? r[2] : ''
      const bestBy = typeof r[3] === 'string' ? r[3] : ''
      const rate = buy ? item.purchaseRate : o.retail ? item.saleRate : (typeof r[2] === 'number' ? r[2] : item.wholesaleRate)
      const list = buy ? 0 : baseRate(item, p ?? undefined, biz)
      let batchId = '', bNo = lot, ex = bestBy
      if (!buy && item.trackBatch) {
        const bs = (await db.batches.where('itemId').equals(item.id).toArray()).sort((a, b) => a.expiry.localeCompare(b.expiry))
        if (bs[0]) { batchId = bs[0].id; bNo = bs[0].batchNo; ex = bs[0].expiry }
      } else if (buy && bNo) batchId = batchIdFor(item.id, bNo)
      lines.push(calcLine({ itemId: item.id, name: item.name, hsn: '', unit: item.unit, batchId, batchNo: bNo, expiry: ex, mrp: 0, qty: q, free: 0, rate, discPct: 0,
        gstRate: v.taxExempt ? 0 : list, taxable: 0, tax: 0, amount: 0, ...(buy ? {} : { listRate: list }), ...(item.service ? { svc: true } : {}) }, false))
    }
    v.lines = lines
    v.totals = calcTotals(lines, false)
    v.paid = o.paid === -1 ? v.totals.total : o.paid ?? 0
    v.mode = o.mode ?? (v.paid ? 'bank' : 'credit')
    if (buy) v.ref = 'INV-' + Math.floor(10000 + Math.random() * 89999)
    return saveVoucher(v)
  }
  async function money(type: 'receipt' | 'payment', daysAgo: number, p: Party, amount: number, mode: PayMode, ref = '') {
    const v = await newVoucher(type)
    Object.assign(v, { date: addDays(t, -daysAgo), partyId: p.id, partyName: p.name, amount, mode, ref })
    return saveVoucher(v)
  }

  // stock in: lots with best-by dates (a few are short so the "use first" alerts show)
  await bill('purchase', 62, harvest, [[rice20, 120, 'GH-R20-0924', exp(14)], [rice10, 200, 'GH-R10-1124', exp(15)], [flour, 90, 'GH-WF-1024', exp(8)], [lentils, 240, 'GH-RL-0125', exp(18)],
    [oil, 40, 'PG-VO-0225', exp(10)], [turmeric, 288, 'SG-TU-0425', exp(20)], [chickpeas, 960, 'SG-CP-0325', exp(22)]], { paid: -1 })
  await bill('purchase', 40, prairie, [[ghee, 240, 'SD-GH-1125', exp(6)], [paratha, 400, 'SD-PA-1125', exp(2)], [paneer, 240, 'SD-PN-1225', exp(1)]], { paid: 0 })
  await bill('purchase', 33, metro, [[soda, 120, 'MB-SO-1125', exp(5)], [candy, 480, 'MB-MC-1025', exp(9)], [trays, 400, 'MB-FT-0925', exp(30)]], { paid: -1 })
  await bill('sale', 38, spice, [[rice20, 20], [flour, 12], [lentils, 48], [ghee, 24], [turmeric, 48], [delivery, 1]], { po: 'SR-2291' })
  await bill('sale', 34, taj, [[rice20, 6], [oil, 4], [paneer, 24], [chickpeas, 48], [trays, 60], [delivery, 1]], { po: 'TM-118' })
  await bill('sale', 30, plano, [[rice10, 40], [lentils, 32], [paratha, 60], [candy, 48], [delivery, 1]])
  await bill('sale', 27, church, [[rice20, 4], [chickpeas, 48], [trays, 40]], { paid: -1, mode: 'cheque', po: 'FCC-5' })
  await bill('sale', 24, catering, [[rice20, 3], [soda, 12], [trays, 60], [paneer, 12], [delivery, 1]], { paid: 0 })
  await bill('sale', 21, abilene, [[rice10, 24], [flour, 10], [soda, 8], [candy, 24], [delivery, 1]])
  await money('receipt', 18, spice, 1500, 'bank', 'ACH 6628101')
  await bill('sale', 14, spice, [[rice20, 15], [ghee, 12], [paratha, 40], [turmeric, 24], [delivery, 1]], { po: 'SR-2310' })
  await bill('sale', 10, taj, [[oil, 3], [paneer, 12], [ghee, 12], [soda, 6], [delivery, 1]], { po: 'TM-131' })
  await money('receipt', 9, taj, 900, 'cheque', 'Check 4418')
  await bill('sale', 7, catering, [[rice20, 4], [soda, 12], [trays, 40], [delivery, 1]], { paid: 0 })
  await bill('sale', 4, abilene, [[rice10, 16], [lentils, 24], [candy, 24]])
  await bill('sale', 3, plano, [[rice10, 24], [paratha, 40], [delivery, 1]])
  await bill('sale_return', 3, spice, [[ghee, 3]])
  await bill('sale', 2, spice, [[rice20, 10], [paratha, 20], [soda, 4], [delivery, 1]], { po: 'SR-2322' })
  await bill('sale', 1, taj, [[oil, 2], [paneer, 12], [trays, 20], [delivery, 1]], { po: 'TM-140' })
  await bill('sale', 0, abilene, [[rice10, 8], [candy, 12], [delivery, 1]])
  await bill('sale', 1, null, [[rice20, 1], [soda, 2], [candy, 3]], { retail: true, paid: -1, mode: 'card', name: 'Walk-in customer' })
  await bill('sale', 0, null, [[turmeric, 2], [chickpeas, 6]], { retail: true, paid: -1, mode: 'cash', name: 'Walk-in customer' })
  await money('payment', 12, harvest, 6200, 'bank', 'ACH 880112')
  const fuel = await newVoucher('expense')
  Object.assign(fuel, { date: addDays(t, -5), category: 'Delivery & fuel', amount: 186.4, mode: 'card', notes: 'Truck fuel, DFW routes' })
  await saveVoucher(fuel)

  // ---- the team ----
  const pin = await hashSecret(DEMO_CLOCK_PIN)
  const emp = (name: string, position: string, rate: number, extra: Partial<Employee> = {}): Employee => ({
    id: uid('e'), updatedAt: 0, deviceId: '', name, phone: '', email: '', position, payType: 'hourly', rate, startDate: addDays(t, -300), active: true, pinHash: pin.hash, pinSalt: pin.salt, notes: '', ...extra,
  })
  const team: Employee[] = [
    emp('Maria Gonzalez', 'Warehouse lead', 19.5), emp('James Carter', 'Driver', 22), emp('Aisha Khan', 'Sales and invoicing', 21),
    emp('Priya Nair', 'Office manager', 26, { payType: 'salary', otExempt: true }),
  ]
  for (const e of team) await saveRecord('employees', e)
  const [maria, james, aisha, priya] = team

  const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00`).getTime()
  const dow = (d: string) => new Date(d + 'T00:00:00').getDay()
  // two weeks of punches: weekdays for everyone, plus a short Saturday for the driver (a 45 hour week = overtime)
  const hoursFor = (e: Employee, w: number): [string, string, number] | null => {
    if (w >= 1 && w <= 5) return e === maria ? ['06:00', '14:30', 30] : e === james ? ['07:00', '16:00', 45] : e === aisha ? ['08:00', '17:00', 60] : ['08:30', '17:00', 30]
    if (w === 6 && e === james) return ['06:00', '10:30', 0]
    return null
  }
  for (let back = 14; back >= 1; back--) {
    const d = addDays(t, -back)
    for (const e of team) {
      const h = hoursFor(e, dow(d))
      if (!h) continue
      const drift = (((e.name.length + back) % 5) - 2) * 60000 // a few minutes either side, so the sheet looks real; the shift length stays the same
      const p: Punch = { id: uid('k'), updatedAt: 0, deviceId: '', employeeId: e.id, employeeName: e.name, date: d, in: at(d, h[0]) + drift, out: at(d, h[1]) + drift,
        breakMin: h[2], breakStart: 0, note: '', source: 'clock' }
      if (e === aisha && back === 5) { p.editedBy = 'Priya Nair'; p.note = 'Forgot to clock out, fixed by manager' }
      await saveRecord('punches', p)
    }
  }
  // Maria is on the clock right now
  const nowMs = Date.now()
  const inMs = Math.max(at(t, '00:00'), nowMs - 150 * 60000) // clocked in about two and a half hours ago
  await saveRecord('punches', { id: uid('k'), updatedAt: 0, deviceId: '', employeeId: maria.id, employeeName: maria.name, date: t, in: inMs, out: 0, breakMin: 0, breakStart: 0, note: '', source: 'clock' } as Punch)

  // schedule: last week, this week and next week (an open Saturday shift nobody has taken)
  const wk = weekStartOf(t)
  const pattern: [Employee, string, string, number[]][] = [
    [maria, '06:00', '14:00', [1, 2, 3, 4, 5]], [james, '07:00', '15:00', [1, 2, 3, 4, 5]], [aisha, '08:00', '16:00', [1, 2, 3, 4, 5]],
    [priya, '08:30', '16:30', [1, 2, 3, 4, 5]],
  ]
  for (const off of [-7, 0, 7]) {
    for (const [e, s, en, days] of pattern) for (const day of days) {
      const sh: Shift = { id: uid('s'), updatedAt: 0, deviceId: '', employeeId: e.id, date: addDays(wk, off + day), start: s, end: en, position: e.position, note: '' }
      await saveRecord('shifts', sh)
    }
    // the driver also takes Saturday deliveries, so he is the one planned past 40 hours
    await saveRecord('shifts', { id: uid('s'), updatedAt: 0, deviceId: '', employeeId: james.id, date: addDays(wk, off + 6), start: '07:00', end: '11:00', position: james.position, note: 'Saturday deliveries' } as Shift)
    await saveRecord('shifts', { id: uid('s'), updatedAt: 0, deviceId: '', employeeId: '', date: addDays(wk, off + 6), start: '06:00', end: '12:00', position: 'Loader', note: 'Extra hands for the weekend orders' } as Shift)
  }
  const nextFri = addDays(wk, 7 + 5)
  const off = (e: Employee, from: string, to: string, kind: TimeOff['kind'], status: TimeOff['status'], note: string): TimeOff =>
    ({ id: uid('t'), updatedAt: 0, deviceId: '', employeeId: e.id, employeeName: e.name, from, to, kind, hours: 8, status, note })
  await saveRecord('timeoff', off(james, nextFri, nextFri, 'pto', 'approved', 'Family event'))
  await saveRecord('timeoff', off(aisha, addDays(wk, 7 + 2), addDays(wk, 7 + 3), 'pto', 'pending', 'Two days, waiting for approval'))

  // ---- the day-to-day work, so every screen has something real on it ----
  const byId = new Map(items.map(i => [i.id, i]))
  // a festival order that runs the oil and flour low, so the reorder list has something to say
  await bill('sale', 6, church, [[oil, 12], [flour, 30]], { paid: -1, mode: 'cheque', po: 'FCC-9' })

  // an order read from a customer's text message, waiting for someone to approve it
  const past = (await db.vouchers.where('partyId').equals(spice.id).toArray()).filter(v => v.type === 'sale' && v.status === 'final')
  const read = parseOrder(DEMO_TEXT_ORDER, items, past, spice.aliases)
  const asked: OrderLine[] = []
  for (const l of read.lines) {
    const it = byId.get(l.itemId)
    if (it && l.qty > 0) asked.push({ itemId: it.id, name: it.name, unit: it.unit, qty: l.qty, free: 0, rate: await quoteRate(it, spice), discPct: 0, gstRate: orderTaxRate(it, spice, biz) })
  }
  if (asked.length) await saveOrder({ ...newOrder(spice), lines: asked, notes: read.notes.join(' · '), source: 'text', rawText: DEMO_TEXT_ORDER })

  // collections: a reminder being waited on, a promise that was broken, one still running, and a customer on hold
  const fu = (p: Party, daysAgo: number, kind: FollowKind, note: string, promise?: { inDays: number; amount: number }) => saveRecord('followups', {
    id: uid('f'), updatedAt: 0, deviceId: '', partyId: p.id, partyName: p.name, at: Date.now() - daysAgo * 86400000, date: addDays(t, -daysAgo), kind, note,
    promiseDate: promise ? addDays(t, promise.inDays) : '', promiseAmount: promise?.amount ?? 0, by: 'Aisha Khan' } as FollowUp)
  await fu(spice, 2, 'reminder', 'Reminder emailed')
  await fu(taj, 9, 'reminder', 'Reminder emailed')
  await fu(taj, 6, 'promise', 'Spoke to Ravi: a check will be ready Friday', { inDays: -2, amount: 1200 })
  await fu(plano, 1, 'promise', 'Owner is back next week and will clear the old balance', { inDays: 5, amount: 1840 })
  await fu(catering, 12, 'hold', 'Two checks came back. Cash or card only until the balance is cleared.')

  // buying: an order that is late, one that came in part with damage and a price rise, and credits vendors owe back
  const pl = (it: Item, qty: number): PoLine => ({ itemId: it.id, name: it.name, unit: it.unit, qty, rate: it.purchaseRate, received: 0 })
  const sentOn = (d: number) => new Date(addDays(t, d) + 'T09:30:00').getTime()
  await markPoSent(await savePo({ ...newPo(prairie, [pl(paneer, 240), pl(paratha, 200)], addDays(t, -4)), notes: 'Deliver before 9 am, dock 2' }), sentOn(-4))
  const part = await markPoSent(await savePo(newPo(harvest, [pl(rice10, 200), pl(lentils, 160), pl(flour, 60)], addDays(t, -6))), sentOn(-6))
  await receivePo(part, [
    { itemId: rice10.id, good: 200, damaged: 0, rate: 13.3, batchNo: 'GH-R10-0226', expiry: exp(16) },
    { itemId: lentils.id, good: 144, damaged: 16, rate: 5.2, batchNo: 'GH-RL-0326', expiry: exp(19) },
    { itemId: flour.id, good: 40, damaged: 0, rate: 12.9, batchNo: 'GH-WF-0126', expiry: exp(9) },
  ], { date: addDays(t, -1), billNo: 'GH-88214', billedFull: false, photo: '', note: 'Two cases of lentils crushed on the pallet. Driver: Luis.' })
  const metroPo = await markPoSent(await savePo(newPo(metro, [pl(soda, 60), pl(candy, 96)], addDays(t, -12))), sentOn(-12))
  await receivePo(metroPo, [
    { itemId: soda.id, good: 48, damaged: 0, rate: 5.1, batchNo: 'MB-SO-0126', expiry: exp(6) },
    { itemId: candy.id, good: 96, damaged: 0, rate: 1.9, batchNo: 'MB-MC-0126', expiry: exp(10) },
  ], { date: addDays(t, -9), billNo: 'MB-40771', billedFull: true, photo: '', note: 'One layer of soda missing from the pallet' })
  const firstMetro = (await db.vouchers.where('partyId').equals(metro.id).toArray()).find(v => v.type === 'purchase' && v.date === addDays(t, -33))
  if (firstMetro) {
    const c = await addClaim(firstMetro, 'dated', [{ itemId: candy.id, name: candy.name, unit: candy.unit, qty: 48, rate: 1.9 }], 'Two cases arrived with under 30 days of shelf life')
    await settleClaim({ ...c, date: addDays(t, -31) }, 'credited', 'Credit memo MB-CM-1180')
  }

  // deliveries: last week's stops were delivered and signed for; yesterday's invoice went out today and came back short
  const deliver = async (v: Voucher, daysAgo: number, receivedBy: string) => {
    const r = await completeDelivery(v, { lines: linesFor(v), receivedBy, sign: SIGN, photo: '', note: '', collected: 0, mode: 'cash', ref: '' })
    await saveRecord('deliveries', { ...r.d, driverName: 'James Carter', date: addDays(t, -daysAgo), at: at(addDays(t, -daysAgo), '10:40') })
  }
  const signers = ['Marcus', 'Grace', 'Dana', 'Mrs. Patel', 'Anil']
  let n = 0
  for (const s of await stops(7)) { const ago = daysBetween(s.v.date, t); if (ago >= 2) await deliver(s.v, ago - 1, signers[n++ % signers.length]) }
  const tajBill = (await db.vouchers.where('partyId').equals(taj.id).toArray()).find(v => v.type === 'sale' && v.date === addDays(t, -1))
  if (tajBill) {
    const dl = linesFor(tajBill).map(l => l.itemId === paneer.id ? { ...l, delivered: l.qty - 12, reason: 'damaged' as const } : l.itemId === trays.id ? { ...l, delivered: l.qty - 20, reason: 'short' as const } : l)
    const r = await completeDelivery(tajBill, { lines: dl, receivedBy: 'Ravi', sign: SIGN, photo: '', note: 'One case of paneer was warm and was refused. Trays were a case short on the truck.', collected: 300, mode: 'cheque', ref: 'Check 4502' })
    await saveRecord('deliveries', { ...r.d, driverName: 'James Carter' })
  }

  // this morning's shelf count: three bins, one shortage
  const onShelf = new Map<string, number>()
  for (const s of await db.stock.toArray()) onShelf.set(s.itemId, (onShelf.get(s.itemId) ?? 0) + s.qty)
  const count = await startCount(shelfOrder(items.filter(i => ['A1', 'A2', 'A3'].includes(i.rack)).map(item => ({ item, stock: onShelf.get(item.id) ?? 0 }))), `Bins A1 to A3 · ${fmtDate(t)}`, false)
  await postCount({ ...count, by: 'Maria Gonzalez', lines: count.lines.map(l => (l.itemId === ghee.id ? { ...l, counted: l.expected - 2, reason: 'Damaged or spoiled' } : { ...l, counted: l.expected })) })
  await setMeta('onboarded', true)
}
