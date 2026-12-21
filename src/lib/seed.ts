import { db, saveRecord, setMeta, uid } from './db'
import { addDays, today } from './format'
import { calcLine, calcTotals } from './gst'
import { INDUSTRIES, defaultBusiness } from './industry'
import { batchIdFor, newVoucher, postPartyOpening, saveVoucher } from './post'
import type { Item, Line, Party, PayMode, VoucherType } from './types'

const it = (name: string, company: string, hsn: string, gst: number, unit: string, mrp: number, pr: number, reorder: number): Item => ({
  id: uid('i'), updatedAt: 0, deviceId: '', name, sku: '', barcode: '', hsn, gstRate: gst, unit, company, category: 'Medicine',
  mrp, purchaseRate: pr, saleRate: mrp, wholesaleRate: Math.round(pr * 1.12 * 100) / 100, reorderLevel: reorder, rack: '', trackBatch: true,
})

// PIN code and road distance from Dehradun, for e-way bills
const PLACE: Record<string, [string, number]> = { Dehradun: ['248001', 6], Rishikesh: ['249201', 44], Haridwar: ['249401', 54], Saharanpur: ['247001', 68], Delhi: ['110006', 248] }

const party = (name: string, type: Party['type'], city: string, state: string, gstin: string, phone: string, days: number, limit: number, opening = 0): Party => ({
  id: uid('p'), updatedAt: 0, deviceId: '', name, type, phone, email: '', gstin, stateCode: state, address: `Main Market, ${city}`, city, pincode: PLACE[city]?.[0] ?? '', distanceKm: PLACE[city]?.[1] ?? 0,
  dlNo: type === 'customer' ? `UK-DDN-${Math.floor(10000 + Math.random() * 89999)}/20B, 21B` : '', creditDays: days, creditLimit: limit,
  priceTier: 'wholesale', openingBalance: opening, notes: '',
})

export async function loadDemo() {
  const biz = defaultBusiness('pharma')
  Object.assign(biz, {
    name: 'Shree Ganesh Medical Agencies', address: '14, Paltan Bazaar, Dehradun, Uttarakhand 248001',
    city: 'Dehradun', pincode: '248001', einvoice: true, phone: '98370 00000', gstin: '05ABCDE1234F1Z6', stateCode: '05', dlNo: '20B: UK-DDN-11021, 21B: UK-DDN-11022',
    bankDetails: 'State Bank of India · A/c 0000 1111 2222 · IFSC SBIN0000001', features: INDUSTRIES.pharma.features,
  })
  await saveRecord('business', biz)

  const items = [
    it('Paracetamol 650 mg Tablet (15s)', 'Sunrise Labs', '30049099', 5, 'strip', 33.5, 19.2, 50),
    it('Azithromycin 500 mg Tablet (3s)', 'Medivia Pharma', '30042019', 5, 'strip', 119.5, 68.0, 30),
    it('Pantoprazole 40 mg Tablet (15s)', 'Sunrise Labs', '30049099', 5, 'strip', 155.0, 72.5, 30),
    it('Cetirizine 10 mg Tablet (10s)', 'Kavach Healthcare', '30049099', 5, 'strip', 22.0, 9.8, 40),
    it('Amoxicillin + Clavulanate 625 mg (10s)', 'Medivia Pharma', '30041030', 5, 'strip', 204.0, 118.0, 25),
    it('ORS Orange Sachet 21.8 g', 'Kavach Healthcare', '30049099', 5, 'sachet', 21.0, 11.5, 100),
    it('Vitamin D3 60000 IU Capsule (4s)', 'Nutrilife Remedies', '30045090', 5, 'strip', 138.0, 64.0, 20),
    it('Metformin 500 mg Tablet (20s)', 'Glucare Pharma', '30049099', 5, 'strip', 42.0, 21.0, 40),
    it('Amlodipine 5 mg Tablet (15s)', 'Glucare Pharma', '30049099', 5, 'strip', 38.0, 17.5, 40),
    it('Cough Syrup 100 ml', 'Kavach Healthcare', '30049011', 5, 'bottle', 118.0, 61.0, 24),
    it('Ibuprofen 400 mg Tablet (15s)', 'Sunrise Labs', '30049099', 5, 'strip', 28.0, 12.6, 40),
    it('Surgical Gloves (pair)', 'SafeHands Medical', '40151900', 18, 'pair', 18.0, 7.5, 200),
  ]
  for (const i of items) await saveRecord('items', i)

  const parties = [
    party('City Care Pharmacy', 'customer', 'Dehradun', '05', '05AAKFC1234M1ZJ', '9837011111', 30, 150000, 18450),
    party('Jeevan Medicos', 'customer', 'Rishikesh', '05', '05BBNPJ5678K1Z1', '9837022222', 21, 80000),
    party('New Life Chemist', 'customer', 'Haridwar', '05', '', '9837033333', 15, 50000, 6200),
    party('Shiv Shakti Medical Store', 'customer', 'Saharanpur', '09', '09CCQPS9012L1ZS', '9837044444', 30, 100000),
    party('Doon Pharma Distributors', 'supplier', 'Dehradun', '05', '05DDRPD3456N1Z3', '9837055555', 30, 0, -42000),
    party('North India Pharma Traders', 'supplier', 'Delhi', '07', '07EEFPN7890P1ZG', '9811066666', 45, 0),
  ]
  for (const p of parties) { const s = await saveRecord('parties', p); await postPartyOpening(s) }
  const [cityCare, jeevan, newLife, shivShakti, doon, northIndia] = parties

  const t = today()
  const exp = (months: number) => { const d = new Date(); d.setMonth(d.getMonth() + months); return d.toISOString().slice(0, 7) }

  async function bill(type: VoucherType, daysAgo: number, p: Party | null, rows: [Item, number, number, string?, string?][], opts: { paid?: number; mode?: PayMode; b2c?: boolean; name?: string } = {}) {
    const v = await newVoucher(type)
    v.date = addDays(t, -daysAgo)
    const biz = (await db.business.get('biz'))!
    if (p) { v.partyId = p.id; v.partyName = p.name; v.partyGstin = p.gstin; v.interState = p.stateCode !== biz.stateCode; v.placeOfSupply = p.stateCode }
    else { v.partyName = opts.name || 'Walk-in customer'; v.placeOfSupply = biz.stateCode }
    v.channel = opts.b2c ? 'b2c' : 'b2b'
    v.taxInclusive = !!opts.b2c
    const lines: Line[] = []
    for (const [item, q, free, batchNo, expiry] of rows) {
      const rate = type === 'purchase' ? item.purchaseRate : opts.b2c ? item.saleRate : item.wholesaleRate
      let batchId = '', bNo = batchNo ?? '', ex = expiry ?? ''
      if (type !== 'purchase') {
        // pick the earliest-expiring batch we bought for this item
        const bs = (await db.batches.where('itemId').equals(item.id).toArray()).sort((a, b) => a.expiry.localeCompare(b.expiry))
        if (bs[0]) { batchId = bs[0].id; bNo = bs[0].batchNo; ex = bs[0].expiry }
      } else if (bNo) batchId = batchIdFor(item.id, bNo)
      lines.push(calcLine({ itemId: item.id, name: item.name, hsn: item.hsn, unit: item.unit, batchId, batchNo: bNo, expiry: ex, mrp: item.mrp,
        qty: q, free, rate, discPct: 0, gstRate: item.gstRate, taxable: 0, tax: 0, amount: 0 }, v.taxInclusive))
    }
    v.lines = lines
    v.totals = calcTotals(lines, v.interState)
    v.paid = opts.paid === -1 ? v.totals.total : opts.paid ?? 0
    v.mode = opts.mode ?? (v.paid ? 'cash' : 'credit')
    if (type === 'purchase') v.ref = 'SB-' + Math.floor(1000 + Math.random() * 8999)
    return saveVoucher(v)
  }
  async function money(type: 'receipt' | 'payment', daysAgo: number, p: Party, amount: number, mode: PayMode, ref = '') {
    const v = await newVoucher(type)
    Object.assign(v, { date: addDays(t, -daysAgo), partyId: p.id, partyName: p.name, amount, mode, ref })
    return saveVoucher(v)
  }

  const [para, azi, panto, cet, amox, ors, vitd, metf, amlo, syrup, ibu, gloves] = items
  await bill('purchase', 62, doon, [[para, 400, 40, 'PCM2401', exp(14)], [panto, 200, 20, 'PAN118', exp(20)], [cet, 300, 30, 'CTZ0921', exp(2)],
    [ors, 500, 0, 'ORS552', exp(9)], [metf, 300, 30, 'MET770', exp(18)], [amlo, 250, 25, 'AML331', exp(1)]])
  await bill('purchase', 40, northIndia, [[azi, 150, 15, 'AZ5012', exp(11)], [amox, 120, 12, 'AMC625B', exp(7)], [vitd, 100, 10, 'VD6K09', exp(16)],
    [syrup, 96, 0, 'CSY2207', exp(5)], [ibu, 200, 20, 'IBU4410', exp(0)], [gloves, 1000, 0, 'GLV01', exp(30)]])
  await bill('sale', 38, cityCare, [[para, 100, 10], [panto, 40, 0], [azi, 30, 3], [ors, 100, 0]])
  await bill('sale', 30, jeevan, [[para, 60, 6], [cet, 50, 0], [metf, 40, 4], [amlo, 30, 0]])
  await bill('sale', 26, shivShakti, [[amox, 40, 4], [vitd, 25, 0], [syrup, 24, 0], [gloves, 200, 0]])
  await bill('sale', 18, newLife, [[ors, 80, 0], [ibu, 40, 0], [cet, 30, 0]])
  await money('receipt', 15, cityCare, 25000, 'upi', 'UPI 4512 8890')
  await bill('sale', 12, cityCare, [[panto, 50, 5], [azi, 25, 0], [metf, 60, 6], [vitd, 20, 0]])
  await money('payment', 10, doon, 42000, 'bank', 'NEFT 88812')
  await bill('sale', 6, jeevan, [[para, 80, 8], [syrup, 24, 0], [amox, 20, 2]])
  await money('receipt', 4, jeevan, 15000, 'cheque', 'Chq 104455', )
  await bill('sale', 2, null, [[para, 2, 0], [cet, 1, 0], [ors, 4, 0]], { b2c: true, paid: -1, mode: 'upi', name: 'Walk-in customer' })
  await bill('sale', 1, newLife, [[panto, 30, 3], [amlo, 40, 0]])
  await bill('sale', 0, null, [[vitd, 1, 0], [para, 1, 0]], { b2c: true, paid: -1, mode: 'cash', name: 'Rakesh (walk-in)' })
  await bill('sale_return', 3, cityCare, [[azi, 5, 0]])
  const exp1 = await newVoucher('expense')
  Object.assign(exp1, { date: addDays(t, -5), category: 'Delivery & fuel', amount: 1850, mode: 'cash', notes: 'Rishikesh & Haridwar route' })
  await saveVoucher(exp1)
  await setMeta('onboarded', true)
}
