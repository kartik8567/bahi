// Selling outside India: VAT and sales tax, pounds, dollars and euros, no rupee rounding, no Indian-only fields on bills.
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { db, saveRecord } from '../src/lib/db'
import { fyCode, fyStart, money, money0 } from '../src/lib/format'
import { calcLine, calcTotals, rateSummary } from '../src/lib/gst'
import { defaultBusiness } from '../src/lib/industry'
import { newVoucher, saveVoucher } from '../src/lib/post'
import { invoiceHtml } from '../src/lib/print'
import { region, setRegion, taxRows, waNumber } from '../src/lib/region'
import { salesCsv } from '../src/lib/accounting'
import type { Line } from '../src/lib/types'

afterEach(() => setRegion('IN'))

const line = (rate: number, qty: number, gstRate: number, inclusive = false): Line =>
  calcLine({ itemId: 'i', name: 'Widget', hsn: '', unit: 'pcs', batchId: '', batchNo: '', expiry: '', mrp: 0, qty, free: 0, rate, discPct: 0, gstRate, taxable: 0, tax: 0, amount: 0 }, inclusive)

describe('money in each country', () => {
  it('uses the right symbol and grouping', () => {
    setRegion('IN'); expect(money(1234567.5)).toBe('₹12,34,567.50')
    setRegion('GB'); expect(money(1234567.5)).toBe('£1,234,567.50')
    setRegion('US'); expect(money(1234567.5)).toBe('$1,234,567.50'); expect(money0(1234.56)).toBe('$1,235')
    setRegion('DE'); expect(money(1234567.5)).toBe('€1,234,567.50')
    setRegion('GB'); expect(money(-5)).toBe('−£5.00')
  })
  it('defaults to India, and an unknown code falls back to India', () => {
    setRegion(undefined); expect(region().code).toBe('IN')
    setRegion('XX'); expect(region().code).toBe('IN')
  })
})

describe('VAT and sales tax', () => {
  it('UK: one VAT line, no rupee rounding, and the bill totals to the penny', () => {
    setRegion('GB')
    const lines = [line(19.99, 3, 20), line(4.5, 2, 5)]     // 59.97 + 9.00 net
    const t = calcTotals(lines, false)
    expect(t.cgst).toBe(0); expect(t.sgst).toBe(0)
    expect(t.igst).toBe(11.99 + 0.45)                        // 11.994 -> 11.99, 0.45
    expect(t.roundOff).toBe(0)
    expect(t.total).toBe(Math.round((59.97 + 9 + 11.99 + 0.45) * 100) / 100)
    expect(taxRows(t, false)).toEqual([{ label: 'VAT', amount: t.igst }])
  })
  it('the same bill in India is split CGST+SGST and rounds to a whole rupee', () => {
    setRegion('IN')
    const t = calcTotals([line(19.99, 3, 18)], false)
    expect(t.cgst + t.sgst).toBeCloseTo(t.total - t.taxable - t.roundOff, 2)
    expect(Number.isInteger(t.total)).toBe(true)
    expect(taxRows(t, false).map(r => r.label)).toEqual(['CGST', 'SGST'])
  })
  it('prices that include VAT are taken apart correctly', () => {
    setRegion('GB')
    const l = line(120, 1, 20, true)
    expect(l.taxable).toBe(100); expect(l.tax).toBe(20); expect(l.amount).toBe(120)
  })
  it('US sales tax takes any rate, and a tax-exempt line is zero', () => {
    setRegion('US')
    expect(region().freeRate).toBe(true)
    const t = calcTotals([line(100, 1, 8.875)], false)
    expect(t.igst).toBe(8.88); expect(t.total).toBe(108.88)
    const ex = calcTotals([line(100, 1, 0)], false)
    expect(ex.igst).toBe(0); expect(ex.total).toBe(100)
  })
  it('groups tax by rate for the invoice summary', () => {
    setRegion('IE')
    const rows = rateSummary([line(10, 1, 23), line(20, 1, 23), line(5, 1, 9)])
    expect(rows).toEqual([{ rate: 23, taxable: 30, tax: 6.9 }, { rate: 9, taxable: 5, tax: 0.45 }])
  })
})

describe('numbers, dates and phones', () => {
  it('financial year follows the country', () => {
    setRegion('IN'); expect(fyCode('2026-12-20')).toBe('2627'); expect(fyStart('2026-12-20')).toBe('2026-04-01'); expect(fyCode('2027-02-01')).toBe('2627')
    setRegion('GB'); expect(fyCode('2026-12-20')).toBe('2627')
    setRegion('US'); expect(fyCode('2026-12-20')).toBe('26'); expect(fyStart('2026-12-20')).toBe('2026-01-01')
  })
  it('builds WhatsApp numbers for each country', () => {
    setRegion('IN'); expect(waNumber('98370 00000')).toBe('919837000000')
    setRegion('GB'); expect(waNumber('07700 900123')).toBe('447700900123'); expect(waNumber('+44 7700 900123')).toBe('447700900123')
    setRegion('US'); expect(waNumber('(212) 555-0100')).toBe('12125550100')
  })
})

describe('the printed invoice outside India', () => {
  it('shows VAT and the VAT number, and none of the Indian fields', async () => {
    setRegion('GB')
    await saveRecord('business', { ...defaultBusiness('general'), region: 'GB', name: 'Leicester Wholesale Ltd', gstin: 'GB123456789', stateCode: '', address: '1 High St', phone: '0116 000 0000' })
    const v = await newVoucher('sale')
    v.partyName = 'Corner Shop'; v.lines = [line(19.99, 3, 20), line(4.5, 2, 5)]; v.totals = calcTotals(v.lines, false)
    const html = await invoiceHtml(v)
    expect(html).toContain('VAT number'); expect(html).toContain('GB123456789')
    expect(html).toContain('£')
    expect(html).toContain('VAT rate')
    for (const indian of ['GSTIN', 'CGST', 'SGST', 'HSN', 'Place of supply', 'Reverse charge', 'Round off', 'Rupees']) expect(html).not.toContain(indian)
  })
  it('a US invoice lists each line before tax and puts the tax in the totals', async () => {
    setRegion('US')
    await saveRecord('business', { ...defaultBusiness('general'), region: 'US', name: 'Dist Co', stateCode: '', address: '1 Main St' })
    await saveRecord('parties', { id: 'pp', updatedAt: 0, deviceId: '', name: 'Cafe', type: 'customer', phone: '', email: '', gstin: '', address: '572 Main St, Dallas, TX 75201', city: 'Dallas', state: '', creditDays: 15, creditLimit: 0, openingBalance: 0, priceList: 'wholesale' } as never)
    const v = await newVoucher('sale')
    v.partyId = 'pp'; v.partyName = 'Cafe'; v.lines = [line(10, 1, 8.25), line(5, 2, 0)]; v.totals = calcTotals(v.lines, false)
    const html = await invoiceHtml(v)
    expect(html).not.toContain('<th>Net</th><th>Amount</th>') // one Amount column, not a Net and a taxed Amount side by side
    expect(html).toContain('<td class="r">10.00</td></tr>') // the taxed line shows its price before tax
    expect(html).not.toContain('<td>Gross</td>') // Gross only appears when there is a discount
    expect(html).toContain('Subtotal')
    expect(html).not.toContain('Dallas, TX 75201, Dallas') // the city is not repeated when the address already has it
  })
  it('and still shows the Indian fields for an Indian shop', async () => {
    setRegion('IN')
    await saveRecord('business', { ...defaultBusiness('general'), name: 'Shop', gstin: '05ABCDE1234F1Z6', stateCode: '05' })
    const v = await newVoucher('sale')
    v.partyName = 'X'; v.lines = [line(100, 1, 18)]; v.totals = calcTotals(v.lines, false)
    const html = await invoiceHtml(v)
    for (const f of ['GSTIN', 'CGST', 'SGST', 'HSN', 'Place of supply', 'Round off']) expect(html).toContain(f)
  })
})

describe('tax-exempt customers', () => {
  it('a resale customer is charged no tax once the exempt flag is on the bill', async () => {
    setRegion('US')
    await saveRecord('business', { ...defaultBusiness('general'), region: 'US', name: 'Dist Co', stateCode: '' })
    const v = await newVoucher('sale')
    v.partyName = 'Reseller'; v.taxExempt = true
    v.lines = [line(100, 1, 0)]; v.totals = calcTotals(v.lines, false)
    const saved = await saveVoucher(v)
    expect(saved.totals.igst).toBe(0)
    expect(saved.totals.total).toBe(100)
    expect((await db.vouchers.get(saved.id))?.taxExempt).toBe(true)
  })
})

describe('accountant export', () => {
  it('writes one row per line in Xero and QuickBooks layouts, with quoting and the right dates', async () => {
    setRegion('GB')
    const biz = { ...defaultBusiness('general'), region: 'GB' as const, name: 'W Ltd' }
    const v = await newVoucher('sale')
    Object.assign(v, { no: 'INV-A/2627/0001', date: '2026-12-21', partyName: 'Smith, "Sons" & Co', ref: 'PO 7' })
    v.lines = [line(19.99, 3, 20), line(4.5, 2, 5)]; v.totals = calcTotals(v.lines, false)
    const xero = salesCsv([v], [], biz, 'xero').trim().split('\r\n')
    expect(xero[0].startsWith('*ContactName,EmailAddress,*InvoiceNumber')).toBe(true)
    expect(xero).toHaveLength(3)
    expect(xero[1]).toContain('"Smith, ""Sons"" & Co"')
    expect(xero[1]).toContain('21/12/2026'); expect(xero[1]).toContain('VAT 20%'); expect(xero[1]).toContain(',GBP')
    const qb = salesCsv([v], [], biz, 'quickbooks').trim().split('\r\n')
    expect(qb[1].split(',').slice(-4)).toEqual(['59.97', 'VAT 20%', '11.99', 'GBP'])
    setRegion('US'); expect(salesCsv([v], [], biz, 'xero')).toContain('12/21/2026')
  })
})
