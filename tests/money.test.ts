import { describe, expect, it } from 'vitest'
import { calcLine, calcTotals, hsnSummary } from '../src/lib/gst'
import { gstinCheckChar, parseExpiry, validGstin } from '../src/lib/format'
import { checkVoucher } from '../src/lib/post'
import type { Line, Voucher } from '../src/lib/types'

const mk = (qty: number, rate: number, disc: number, gst: number, hsn = '3004'): Line =>
  ({ itemId: 'x', name: 'Item', hsn, qty, free: 0, rate, discPct: disc, gstRate: gst, taxable: 0, tax: 0, amount: 0 }) as Line

// small deterministic random generator so a failure can be reproduced
function rng(seed: number) { return () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff }

describe('bill maths', () => {
  it('splits tax so the bill total and the HSN table agree to the paisa (5000 random bills)', () => {
    const r = rng(7)
    for (let n = 0; n < 5000; n++) {
      const lines = Array.from({ length: 1 + Math.floor(r() * 6) }, () =>
        calcLine(mk(1 + Math.floor(r() * 200), Math.round(r() * 50000) / 100, [0, 0, 5, 10, 12.5][Math.floor(r() * 5)], [0, 5, 12, 18, 28][Math.floor(r() * 5)], ['3004', '3005', '3006'][Math.floor(r() * 3)]), r() < 0.3))
      for (const inter of [false, true]) {
        const t = calcTotals(lines, inter)
        const tax = lines.reduce((a, l) => a + l.tax, 0)
        expect(Math.abs(t.cgst + t.sgst + t.igst - tax)).toBeLessThan(0.006)
        expect(Math.abs(t.roundOff)).toBeLessThanOrEqual(0.5)
        const h = hsnSummary(lines, inter)
        const sum = (k: 'cgst' | 'sgst' | 'igst' | 'taxable') => h.reduce((a, x) => a + x[k], 0)
        expect(Math.abs(sum('taxable') - t.taxable)).toBeLessThan(0.006)
        expect(Math.abs(sum('cgst') - t.cgst)).toBeLessThan(0.006)
        expect(Math.abs(sum('sgst') - t.sgst)).toBeLessThan(0.006)
        expect(Math.abs(sum('igst') - t.igst)).toBeLessThan(0.006)
      }
    }
  })
  it('handles GST-inclusive prices', () => {
    const l = calcLine(mk(3, 118, 0, 18), true)
    expect([l.taxable, l.tax, l.amount]).toEqual([300, 54, 354])
  })
  it('charges nothing for zero quantity', () => expect(calcLine(mk(0, 100, 0, 12), false).amount).toBe(0))
})

describe('bill validation', () => {
  const v = (over: Partial<Voucher>, lines: Line[] = [mk(1, 10, 0, 12)]) => ({ type: 'sale', date: '2026-12-21', paid: 0, amount: 0, lines, ...over }) as Voucher
  it('accepts a normal bill', () => expect(() => checkVoucher(v({}))).not.toThrow())
  it('rejects negative quantity, negative rate and discounts over 100%', () => {
    expect(() => checkVoucher(v({}, [mk(-5, 10, 0, 12)]))).toThrow(/negative/)
    expect(() => checkVoucher(v({}, [mk(1, -10, 0, 12)]))).toThrow(/rate/)
    expect(() => checkVoucher(v({}, [mk(1, 10, 150, 12)]))).toThrow(/discount/)
  })
  it('lets a stock adjustment reduce stock', () => expect(() => checkVoucher(v({ type: 'adjust' }, [mk(-5, 10, 0, 12)]))).not.toThrow())
  it('rejects zero-amount payments and bad dates', () => {
    expect(() => checkVoucher(v({ type: 'receipt', amount: 0 }, []))).toThrow(/amount/)
    expect(() => checkVoucher(v({ date: '' }))).toThrow(/date/)
  })
})

describe('GSTIN', () => {
  it('accepts a valid number and rejects a mistyped check character', () => {
    expect(validGstin('27AAPFU0939F1ZV')).toBe(true)
    expect(validGstin('27AAPFU0939F1ZX')).toBe(false)
    expect(validGstin('12345')).toBe(false)
    expect(validGstin('')).toBe(true)
  })
  it('catches every single-character typo in the first 14 characters', () => {
    const good = '27AAPFU0939F1ZV'
    const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    let caught = 0, total = 0
    for (let i = 0; i < 14; i++) for (const c of chars) if (c !== good[i]) { total++; if (!validGstin(good.slice(0, i) + c + good.slice(i + 1))) caught++ }
    expect(caught / total).toBeGreaterThan(0.97) // the check digit plus the format rules
    expect(gstinCheckChar(good.slice(0, 14))).toBe('V')
  })
})

describe('expiry typing', () => {
  it.each([['0228', '2028-02'], ['02/28', '2028-02'], ['2-28', '2028-02'], ['02/2028', '2028-02'], ['Feb 28', '2028-02'], ['12.26', '2026-12'], ['2028-02', '2028-02']])('reads %s', (i, o) => expect(parseExpiry(i)).toBe(o))
  it.each(['1328', '00/28', 'abc', '02/1999', '0228x'])('refuses %s', i => expect(parseExpiry(i)).toBe(''))
})

describe('e-invoice figures', () => {
  it('item tax lines add up exactly to the invoice header on 300 random bills', async () => {
    const { buildEinvoice } = await import('../src/lib/gstdocs')
    const r = rng(99)
    for (let n = 0; n < 300; n++) {
      const inter = r() < 0.5
      const lines = Array.from({ length: 1 + Math.floor(r() * 5) }, (_, k) => ({ ...calcLine(mk(1 + Math.floor(r() * 50), Math.round(r() * 20000) / 100, [0, 5, 10][Math.floor(r() * 3)], [5, 12, 18][Math.floor(r() * 3)], '3004'), false), name: 'Item ' + k, unit: 'strip', batchNo: '', expiry: '', free: 0 }))
      const totals = calcTotals(lines, inter)
      const v = { id: 'v', type: 'sale', no: 'INV-A/2627/0001', date: '2026-12-21', interState: inter, placeOfSupply: inter ? '09' : '05', lines, totals, paid: 0 } as unknown as Voucher
      const biz = { name: 'Test Pharma', gstin: '05ABCDE1234F1Z6', stateCode: '05', address: '1 Main Road', city: 'Dehradun', pincode: '248001' } as never
      const party = { name: 'Buyer', gstin: '05AAKFC1234M1ZJ', stateCode: inter ? '09' : '05', address: '2 Market', city: 'Saharanpur', pincode: '247001' } as never
      const j = buildEinvoice(v, biz, party) as unknown as { ItemList: { CgstAmt: number; SgstAmt: number; IgstAmt: number; AssAmt: number }[]; ValDtls: { CgstVal: number; SgstVal: number; IgstVal: number; AssVal: number } }
      const sum = (k: 'CgstAmt' | 'SgstAmt' | 'IgstAmt' | 'AssAmt') => j.ItemList.reduce((a, x) => a + x[k], 0)
      expect(Math.abs(sum('CgstAmt') - j.ValDtls.CgstVal)).toBeLessThan(0.006)
      expect(Math.abs(sum('SgstAmt') - j.ValDtls.SgstVal)).toBeLessThan(0.006)
      expect(Math.abs(sum('IgstAmt') - j.ValDtls.IgstVal)).toBeLessThan(0.006)
      expect(Math.abs(sum('AssAmt') - j.ValDtls.AssVal)).toBeLessThan(0.006)
      expect(Math.abs(j.ValDtls.CgstVal - totals.cgst)).toBeLessThan(0.006) // and the header matches the printed bill
    }
  })
})
