import { afterEach, describe, expect, it } from 'vitest'
import { setRegion } from '../src/lib/region'
import { fmtDate, today } from '../src/lib/format'
import { calcLine, calcTotals } from '../src/lib/gst'
import { baseRate, certAlerts, certStatus, earlyPayText, salesTaxCsv, salesTaxReport, termsText } from '../src/lib/ustax'
import { fmtPhoneUS, gtinCheckDigit, otRuleFor, startingRate, usState, validGtin, validZip } from '../src/lib/us'
import { copyWeek, payrollCsv, punchMinutes, shiftHours, shiftMinutes, splitHours, timesheet, weekSchedule, weekStartOf } from '../src/lib/time'
import type { Employee, Line, Party, Punch, Shift, TimeOff, Voucher } from '../src/lib/types'

afterEach(() => setRegion('IN'))

const party = (o: Partial<Party> = {}): Party => ({ id: 'p1', updatedAt: 1, deviceId: 'd', name: 'Lone Star Grocers', type: 'customer', phone: '', email: '', gstin: '', stateCode: 'TX',
  address: '', city: '', dlNo: '', creditDays: 30, creditLimit: 0, priceTier: 'wholesale', openingBalance: 0, notes: '', ...o })

describe('US sales tax', () => {
  it('starts from the state rate and lets a customer override it', () => {
    expect(usState('tx')?.rate).toBe(6.25)
    expect(startingRate('TX')).toBeCloseTo(8.2, 5)
    expect(startingRate('OR')).toBe(0)
    expect(startingRate('ZZ')).toBe(0)
    const biz = { taxRate: 8.25 }
    const item = { gstRate: 1 }
    expect(baseRate(item, undefined, biz)).toBe(8.25)
    expect(baseRate(item, party({ taxRate: 6.25 }), biz)).toBe(6.25)
    expect(baseRate(item, party({ taxRate: 0 }), biz)).toBe(0) // delivered to a place with no tax
    expect(baseRate({ gstRate: 0 }, party({ taxRate: 6.25 }), biz)).toBe(0) // non-taxable item stays non-taxable
    expect(baseRate({ gstRate: 0, taxable: true }, party({ taxRate: 6.25 }), { taxRate: 0 })).toBe(6.25) // taxable even when the shop's own state has no tax
    expect(baseRate({ gstRate: 8, taxable: false }, undefined, biz)).toBe(0)
  })

  it('works out a US invoice to the cent with a single tax and no rounding to dollars', () => {
    setRegion('US')
    const line = (rate: number, listRate: number): Line => calcLine({ itemId: 'i', name: 'Rice 20 lb', hsn: '', unit: 'each', batchId: '', batchNo: '', expiry: '', mrp: 0, qty: 3, free: 0, rate: 19.99,
      discPct: 0, gstRate: rate, listRate, taxable: 0, tax: 0, amount: 0 }, false)
    const a = line(8.25, 8.25), b = line(0, 0)
    const t = calcTotals([a, b], false)
    expect(a.taxable).toBe(59.97)
    expect(a.tax).toBe(4.95) // 59.97 x 8.25% = 4.947525
    expect(t.total).toBe(59.97 * 2 + 4.95)
    expect(t.roundOff).toBe(0)
    expect(fmtDate('2026-12-21')).toBe('12/21/2026')
    setRegion('GB')
    expect(fmtDate('2026-12-21')).toBe('21-12-2026')
  })

  it('knows when a resale certificate is missing, expiring or expired', () => {
    expect(certStatus(party())).toBe('ok')
    expect(certStatus(party({ taxExempt: true }), '2026-12-21')).toBe('missing')
    expect(certStatus(party({ taxExempt: true, taxCert: 'TX-123' }), '2026-12-21')).toBe('ok')
    expect(certStatus(party({ taxExempt: true, taxCert: 'TX-123', taxCertExpires: '2027-01-10' }), '2026-12-21')).toBe('expiring')
    expect(certStatus(party({ taxExempt: true, taxCert: 'TX-123', taxCertExpires: '2026-12-20' }), '2026-12-21')).toBe('expired')
    expect(certStatus(party({ taxExempt: true, taxCert: 'TX-123', taxCertExpires: '2028-01-01' }), '2026-12-21')).toBe('ok')
    const alerts = certAlerts([party({ id: 'a', name: 'B', taxExempt: true }), party({ id: 'b', name: 'A', taxExempt: true, taxCert: 'x' }), party({ id: 'c' })], '2026-12-21')
    expect(alerts.map(x => x.party.id)).toEqual(['a'])
  })

  it('splits a sales-tax report into taxable, exempt (with certificates) and non-taxable', () => {
    const mk = (id: string, date: string, p: Party | null, lines: [number, number, number][], type: 'sale' | 'sale_return' = 'sale'): Voucher => {
      const exempt = !!p?.taxExempt
      const ls = lines.map(([net, rate, listRate]) => ({ itemId: 'i', name: 'x', hsn: '', unit: 'ea', batchId: '', batchNo: '', expiry: '', mrp: 0, qty: 1, free: 0, rate: net, discPct: 0,
        gstRate: exempt ? 0 : rate, listRate, taxable: net, tax: exempt ? 0 : Math.round(net * rate) / 100, amount: net } as Line))
      return { id, updatedAt: 1, deviceId: 'd', type, no: id, date, partyId: p?.id ?? '', partyName: p?.name ?? 'Walk-in', partyGstin: '', taxExempt: exempt,
        exempt: exempt ? { kind: 'resale', cert: p!.taxCert ?? '', state: 'TX' } : undefined, channel: 'b2b', interState: false, placeOfSupply: '', taxInclusive: false, lines: ls,
        totals: { gross: 0, discount: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, roundOff: 0, total: 0 }, paid: 0, mode: 'credit', ref: '', chequeDate: '', category: '', amount: 0, notes: '', status: 'final' } as Voucher
    }
    const reseller = party({ id: 'r', name: 'Reseller', taxExempt: true, taxCert: 'TX-9', taxCertState: 'TX' })
    const noCert = party({ id: 'n', name: 'No Cert', taxExempt: true })
    const vs = [
      mk('1', '2026-12-01', null, [[100, 8, 8], [50, 0, 0]]), // taxable 100 (tax 8) + non-taxable 50
      mk('2', '2026-12-02', reseller, [[200, 8, 8], [40, 0, 0]]), // exempt 200, non-taxable 40
      mk('3', '2026-12-03', noCert, [[30, 8, 8]]),
      mk('4', '2026-12-04', null, [[10, 8, 8]], 'sale_return'), // return nets off
      mk('5', '2027-01-02', null, [[999, 8, 8]]), // outside period
    ]
    const r = salesTaxReport(vs, [reseller, noCert], '2026-12-01', '2026-12-31')
    expect(r.taxable).toBe(90)
    expect(r.tax).toBe(7.2)
    expect(r.exempt).toBe(230)
    expect(r.nonTaxable).toBe(90)
    expect(r.gross).toBe(410)
    expect(r.byRate).toEqual([{ rate: 8, taxable: 90, tax: 7.2 }])
    expect(r.exemptBy.map(x => [x.name, x.amount, x.status])).toEqual([['Reseller', 200, 'ok'], ['No Cert', 30, 'missing']])
    const csv = salesTaxCsv(r, '2026-12-01', '2026-12-31')
    expect(csv).toContain('No Cert,Resale,NONE ON FILE,TX,30.00,missing')
    expect(csv).toContain('Tax collected,7.20')
  })

  it('writes terms and early-pay text', () => {
    expect(termsText(30)).toBe('Net 30')
    expect(termsText(0)).toBe('Due on receipt')
    expect(termsText(30, { earlyPct: 2, earlyDays: 10 })).toBe('2/10 Net 30')
    expect(earlyPayText({ earlyPct: 2, earlyDays: 10 }, '2026-12-21', d => d)).toBe('2% discount if paid within 10 days (by 2026-12-31)')
    expect(earlyPayText({}, '2026-12-21', d => d)).toBe('')
  })
})

describe('US helpers', () => {
  it('checks UPC / EAN check digits', () => {
    expect(validGtin('036000291452')).toBe(true) // UPC-A
    expect(validGtin('036000291453')).toBe(false)
    expect(validGtin('4006381333931')).toBe(true) // EAN-13
    expect(validGtin('73513537')).toBe(true) // EAN-8
    expect(validGtin('12345')).toBe(false)
    expect(validGtin('03600029145a')).toBe(false)
    expect(gtinCheckDigit('03600029145')).toBe('2')
  })
  it('formats phones and ZIP codes', () => {
    expect(fmtPhoneUS('2145551234')).toBe('(214) 555-1234')
    expect(fmtPhoneUS('+1 214 555 1234')).toBe('(214) 555-1234')
    expect(fmtPhoneUS('555-12')).toBe('555-12')
    expect(validZip('75201')).toBe(true); expect(validZip('75201-1234')).toBe(true); expect(validZip('7520')).toBe(false); expect(validZip('')).toBe(true)
  })
  it('picks the overtime rule by state', () => {
    expect(otRuleFor('CA')).toBe('ca'); expect(otRuleFor('nv')).toBe('daily8'); expect(otRuleFor('AK')).toBe('daily8')
    expect(otRuleFor('CO')).toBe('daily12'); expect(otRuleFor('TX')).toBe('weekly'); expect(otRuleFor('')).toBe('weekly')
  })
})

describe('hours and overtime', () => {
  it('weekly rule: only hours over 40 are overtime', () => {
    expect(splitHours([8, 8, 8, 8, 8, 0, 0], 'weekly')).toEqual({ regular: 40, ot: 0, dt: 0, total: 40 })
    expect(splitHours([10, 10, 10, 10, 5, 0, 0], 'weekly')).toEqual({ regular: 40, ot: 5, dt: 0, total: 45 })
  })
  it('daily 8 + weekly 40 does not count a day twice', () => {
    // 10h x 4 = daily OT 8, regular 32; fifth day 8h -> regular 40 exactly, no extra
    expect(splitHours([10, 10, 10, 10, 8, 0, 0], 'daily8')).toEqual({ regular: 40, ot: 8, dt: 0, total: 48 })
    // 8h x 6 = regular capped at 40, 8 more hours of weekly overtime
    expect(splitHours([8, 8, 8, 8, 8, 8, 0], 'daily8')).toEqual({ regular: 40, ot: 8, dt: 0, total: 48 })
  })
  it('colorado: daily overtime only after 12 hours', () => {
    expect(splitHours([13, 0, 0, 0, 0, 0, 0], 'daily12')).toEqual({ regular: 12, ot: 1, dt: 0, total: 13 })
    expect(splitHours([10, 10, 10, 10, 0, 0, 0], 'daily12')).toEqual({ regular: 40, ot: 0, dt: 0, total: 40 })
  })
  it('california: 1.5x from 8h, 2x from 12h', () => {
    expect(splitHours([14, 0, 0, 0, 0, 0, 0], 'ca')).toEqual({ regular: 8, ot: 4, dt: 2, total: 14 })
    expect(splitHours([9, 9, 9, 9, 9, 0, 0], 'ca')).toEqual({ regular: 40, ot: 5, dt: 0, total: 45 })
  })
  it('works out shift lengths, including past midnight', () => {
    expect(shiftMinutes('09:00', '17:30')).toBe(510)
    expect(shiftMinutes('22:00', '06:00')).toBe(480)
    expect(shiftMinutes('xx', '06:00')).toBe(0)
    expect(shiftHours({ start: '08:00', end: '12:15' })).toBe(4.25)
  })
  it('counts break time and the automatic meal deduction', () => {
    const at = (h: number, m = 0) => new Date(2026, 11, 21, h, m).getTime()
    const p = { in: at(8), out: at(17), breakMin: 30, breakStart: 0 }
    expect(punchMinutes(p, at(18))).toBe(510)
    expect(punchMinutes({ ...p, breakMin: 0 }, at(18))).toBe(540)
    expect(punchMinutes({ ...p, breakMin: 0 }, at(18), 30)).toBe(510) // no break clocked on a 9 h shift: take 30 off
    expect(punchMinutes({ in: at(8), out: at(12), breakMin: 0, breakStart: 0 }, at(18), 30)).toBe(240) // short shift: nothing taken
    expect(punchMinutes({ in: at(8), out: 0, breakMin: 0, breakStart: at(12) }, at(12, 20))).toBe(240) // on a break right now
  })

  const emp = (o: Partial<Employee> = {}): Employee => ({ id: 'e1', updatedAt: 1, deviceId: 'd', name: 'Ana', phone: '', email: '', position: 'Cashier', payType: 'hourly', rate: 20, startDate: '2026-01-01', active: true, pinHash: '', pinSalt: '', notes: '', ...o })
  const punch = (date: string, h: number, len: number, o: Partial<Punch> = {}): Punch => {
    const d = new Date(date + 'T00:00:00'); d.setHours(h)
    return { id: date + h, updatedAt: 1, deviceId: 'd', employeeId: 'e1', employeeName: 'Ana', date, in: d.getTime(), out: d.getTime() + len * 3600_000, breakMin: 0, breakStart: 0, note: '', source: 'clock', ...o }
  }

  it('builds a timesheet with overtime per workweek and estimated pay', () => {
    // week of Sun 2026-12-13 .. Sat 12-19: 9h x 5 = 45h ; next week 6h
    const ps = [14, 15, 16, 17, 18].map(d => punch('2026-12-' + d, 8, 9)).concat([punch('2026-12-21', 8, 6)])
    const rows = timesheet([emp()], ps, [], '2026-12-13', '2026-12-26', { rule: 'weekly', now: Date.now() })
    expect(rows[0].hours).toEqual({ regular: 46, ot: 5, dt: 0, total: 51 })
    expect(rows[0].pay).toBe(46 * 20 + 5 * 30)
    const ex = timesheet([emp({ otExempt: true })], ps, [], '2026-12-13', '2026-12-26', { rule: 'weekly', now: Date.now() })
    expect(ex[0].hours.ot).toBe(0)
    const ca = timesheet([emp()], ps, [], '2026-12-13', '2026-12-26', { rule: 'ca', now: Date.now() })
    expect(ca[0].hours.ot).toBe(5 * 1 + 0) // 9h days: 1h daily OT x5 = 5; regular 8x5 = 40 exactly
  })
  it('adds approved paid time off but not unpaid, and flags a forgotten clock-out', () => {
    const t = (o: Partial<TimeOff>): TimeOff => ({ id: 't', updatedAt: 1, deviceId: 'd', employeeId: 'e1', employeeName: 'Ana', from: '2026-12-14', to: '2026-12-15', kind: 'pto', hours: 8, status: 'approved', note: '', ...o })
    const rows = timesheet([emp()], [], [t({}), t({ id: 'u', kind: 'unpaid' }), t({ id: 'p', status: 'pending' })], '2026-12-13', '2026-12-19', { rule: 'weekly', now: Date.now() })
    expect(rows[0].pto).toBe(16)
    expect(rows[0].pay).toBe(320)
    const forgot = punch('2026-12-14', 8, 0, { out: 0 })
    const f = timesheet([emp()], [forgot], [], '2026-12-13', '2026-12-19', { rule: 'weekly', now: forgot.in + 20 * 3600_000 })
    expect(f[0].open).toBe(true)
    expect(f[0].flags.length).toBe(1)
  })
  it('exports payroll hours as CSV', () => {
    const rows = timesheet([emp({ name: 'Ana, M.' })], [punch('2026-12-14', 8, 8)], [], '2026-12-13', '2026-12-19', { rule: 'weekly', now: Date.now() })
    const csv = payrollCsv(rows, '2026-12-13', '2026-12-19')
    expect(csv.split('\r\n')[0]).toContain('Regular hours,Overtime hours')
    expect(csv.split('\r\n')[1]).toBe('"Ana, M.",Cashier,hourly,20.00,8.00,0.00,0.00,0.00,8.00,160.00,2026-12-13,2026-12-19')
  })
})

describe('schedule', () => {
  const emp = (id: string, name: string, rate: number): Employee => ({ id, updatedAt: 1, deviceId: 'd', name, phone: '', email: '', position: '', payType: 'hourly', rate, startDate: '', active: true, pinHash: '', pinSalt: '', notes: '' })
  const sh = (id: string, e: string, date: string, start: string, end: string): Shift => ({ id, updatedAt: 1, deviceId: 'd', employeeId: e, date, start, end, position: '', note: '' })
  it('weeks start on Sunday and sum hours and cost, with overtime past 40', () => {
    expect(weekStartOf('2026-12-21')).toBe('2026-12-20') // a Monday -> the Sunday before
    expect(weekStartOf('2026-12-20')).toBe('2026-12-20')
    expect(weekStartOf('2026-12-21', 1)).toBe('2026-12-21')
    const shifts = ['20', '21', '22', '23', '24', '25'].map(d => sh('s' + d, 'a', '2026-12-' + d, '08:00', '16:30')).concat([sh('o', '', '2026-12-26', '09:00', '13:00')])
    const rows = weekSchedule([emp('a', 'Ana', 10), emp('b', 'Ben', 12)], shifts, '2026-12-20')
    expect(rows.map(r => r.employee?.name ?? 'OPEN')).toEqual(['Ana', 'Ben', 'OPEN'])
    expect(rows[0].hours).toBe(51)
    expect(rows[0].overtime).toBe(true)
    expect(rows[0].cost).toBe(40 * 10 + 11 * 15)
    expect(rows[1].hours).toBe(0)
    expect(rows[2].hours).toBe(4)
  })
  it('copies a week forward day for day', () => {
    const copy = copyWeek([sh('1', 'a', '2026-12-21', '08:00', '16:00'), sh('2', 'a', '2026-12-26', '10:00', '14:00')], '2026-12-20', '2026-12-27')
    expect(copy.map(c => c.date)).toEqual(['2026-12-28', '2027-01-02'])
  })
})

it('today() still works (sanity)', () => { expect(today()).toMatch(/^\d{4}-\d{2}-\d{2}$/) })
