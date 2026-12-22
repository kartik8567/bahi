// Loads the US sample business end to end and checks that what it shows adds up: tax by customer type, stock, certificates, timesheets.
import 'fake-indexeddb/auto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { db } from '../src/lib/db'
import { addDays, today } from '../src/lib/format'
import { setRegion } from '../src/lib/region'
import { DEMO_CLOCK_PIN, loadUsDemo } from '../src/lib/seed-us'
import { checkClockPin } from '../src/lib/team'
import { certAlerts, salesTaxReport } from '../src/lib/ustax'
import { timesheet, weekSchedule, weekStartOf } from '../src/lib/time'

beforeAll(async () => {
  await Promise.all(db.tables.map(t => t.clear()))
  await loadUsDemo()
}, 60_000)
afterAll(() => setRegion('IN'))

describe('US sample business', () => {
  it('has the expected records', async () => {
    const biz = (await db.business.get('biz'))!
    expect(biz.region).toBe('US')
    expect(biz.stateCode).toBe('TX')
    expect(await db.items.count()).toBe(14)
    expect((await db.items.toArray()).filter(i => i.service)).toHaveLength(1)
    expect(await db.parties.count()).toBe(9)
    expect(await db.employees.count()).toBe(4)
    expect((await db.vouchers.toArray()).length).toBeGreaterThan(18)
  })

  it('every bill adds up and exempt customers are charged no tax', async () => {
    const parties = new Map((await db.parties.toArray()).map(p => [p.id, p]))
    for (const v of await db.vouchers.toArray()) {
      if (!['sale', 'purchase', 'sale_return'].includes(v.type)) continue
      const lines = v.lines.reduce((a, l) => a + l.amount, 0)
      expect(Math.abs(v.totals.total - lines)).toBeLessThan(0.011)
      expect(v.totals.cgst).toBe(0)
      expect(v.totals.sgst).toBe(0)
      if (v.type === 'sale' && parties.get(v.partyId)?.taxExempt) {
        expect(v.totals.igst).toBe(0)
        expect(v.exempt?.cert).toBeTruthy()
      }
    }
  })

  it('stock never goes negative and services take no stock', async () => {
    const stock = await db.stock.toArray()
    expect(stock.length).toBeGreaterThan(0)
    const names = new Map((await db.items.toArray()).map(i => [i.id, i.name]))
    expect(stock.filter(s => s.qty < 0).map(s => (names.get(s.itemId) ?? s.itemId) + ' ' + s.qty)).toEqual([])
    const fee = (await db.items.toArray()).find(i => i.service)!
    expect(stock.filter(s => s.itemId === fee.id)).toHaveLength(0)
  })

  it('the sales tax report separates taxable, exempt and non-taxable sales', async () => {
    const r = salesTaxReport(await db.vouchers.toArray(), await db.parties.toArray(), addDays(today(), -120), today())
    expect(r.taxable).toBeGreaterThan(0)
    expect(r.tax).toBeGreaterThan(0)
    expect(r.exempt).toBeGreaterThan(0)
    expect(r.nonTaxable).toBeGreaterThan(0)
    expect(Math.abs(r.gross - (r.taxable + r.exempt + r.nonTaxable))).toBeLessThan(0.011)
    expect(r.byRate.map(x => x.rate)).toEqual(expect.arrayContaining([8.25]))
    const status = new Map(r.exemptBy.map(x => [x.name, x.status]))
    expect(status.get('Plano Fresh Mart')).toBe('expired')
    expect(status.get('Taj Mahal Restaurant')).toBe('expiring')
  })

  it('flags the certificates that need attention', async () => {
    const alerts = certAlerts(await db.parties.toArray())
    const by = new Map(alerts.map(a => [a.party.name, a.status]))
    expect(by.get('Plano Fresh Mart')).toBe('expired')
    expect(by.get('Taj Mahal Restaurant')).toBe('expiring')
    expect(by.has('Spice Route Market')).toBe(false)
  })
})

describe('US sample team', () => {
  it('has a clock PIN that works and one person on the clock', async () => {
    const maria = (await db.employees.toArray()).find(e => e.name === 'Maria Gonzalez')!
    expect((await checkClockPin(maria, DEMO_CLOCK_PIN)).ok).toBe(true)
    expect((await checkClockPin(maria, '0000')).ok).toBe(false)
    const open = (await db.punches.toArray()).filter(p => !p.out)
    expect(open.map(p => p.employeeName)).toEqual(['Maria Gonzalez'])
  })

  it('last week: the driver is over 40 hours, the lead is exactly at 40', async () => {
    const from = weekStartOf(addDays(today(), -7))
    const to = addDays(from, 6)
    const rows = timesheet(await db.employees.toArray(), await db.punches.toArray(), await db.timeoff.toArray(), from, to, { rule: 'weekly', autoBreakMin: 0, now: Date.now(), weekStart: 0 })
    const by = new Map(rows.map(r => [r.employee.name, r]))
    expect(by.get('James Carter')!.hours.ot).toBeGreaterThan(4)
    expect(by.get('Maria Gonzalez')!.hours.ot).toBe(0)
    expect(by.get('Maria Gonzalez')!.hours.total).toBeCloseTo(40, 1)
    expect(rows.every(r => r.pay >= 0)).toBe(true)
  })

  it('this week has a schedule with an open Saturday shift', async () => {
    const rows = weekSchedule((await db.employees.toArray()).filter(e => e.active), (await db.shifts.toArray()).filter(s => !s.deleted), weekStartOf(today()))
    expect(rows.some(r => !r.employee && r.hours > 0)).toBe(true)
    expect(rows.filter(r => r.employee).every(r => r.hours > 0)).toBe(true)
  })
})
