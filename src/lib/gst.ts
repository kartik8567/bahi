import { r2 } from './format'
import { region } from './region'
import type { Line, Totals } from './types'

/** Compute one line. Free qty is never charged. */
export function calcLine(l: Line, inclusive: boolean): Line {
  const gross = l.qty * l.rate
  const net = gross - (gross * (l.discPct || 0)) / 100
  let taxable: number, tax: number
  if (inclusive) {
    taxable = net / (1 + l.gstRate / 100)
    tax = net - taxable
  } else {
    taxable = net
    tax = (taxable * l.gstRate) / 100
  }
  return { ...l, taxable: r2(taxable), tax: r2(tax), amount: r2(taxable + tax) }
}

/** Split one line's tax into CGST and SGST in whole paise, so the two always add back to the line's tax. */
export function splitTax(tax: number): { cgst: number; sgst: number } {
  const paise = Math.round(tax * 100)
  const c = Math.round(paise / 2)
  return { cgst: c / 100, sgst: (paise - c) / 100 }
}

export function calcTotals(lines: Line[], interState: boolean): Totals {
  let gross = 0, discount = 0, taxable = 0, tax = 0, cgstP = 0, sgstP = 0
  for (const l of lines) {
    const g = l.qty * l.rate
    gross += g
    taxable += l.taxable
    tax += l.tax
    discount += (g * (l.discPct || 0)) / 100
    // CGST/SGST are summed line by line, so the bill total and the HSN table (below) agree to the paisa
    const { cgst, sgst } = splitTax(l.tax)
    cgstP += Math.round(cgst * 100); sgstP += Math.round(sgst * 100)
  }
  // Outside India there is one tax (VAT or sales tax), kept in the 'igst' field, and bills total to the cent or penny
  const single = interState || !region().split
  const cgst = single ? 0 : cgstP / 100
  const sgst = single ? 0 : sgstP / 100
  const igst = single ? r2(tax) : 0
  const exact = r2(taxable + cgst + sgst + igst)
  const total = region().roundToUnit ? Math.round(exact) : exact
  return {
    gross: r2(gross), discount: r2(discount), taxable: r2(taxable),
    cgst, sgst, igst, roundOff: r2(total - exact), total,
  }
}

/** Tax summary grouped by HSN + rate, used on invoices and GSTR-1 HSN table. */
export function hsnSummary(lines: Line[], interState: boolean) {
  interState = interState || !region().split
  const map = new Map<string, { hsn: string; rate: number; qty: number; taxable: number; cgst: number; sgst: number; igst: number }>()
  for (const l of lines) {
    const k = l.hsn + '|' + l.gstRate
    const row = map.get(k) ?? { hsn: l.hsn, rate: l.gstRate, qty: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0 }
    row.qty += l.qty + (l.free || 0)
    row.taxable = r2(row.taxable + l.taxable)
    if (interState) row.igst = r2(row.igst + l.tax)
    else { const h = splitTax(l.tax); row.cgst = r2(row.cgst + h.cgst); row.sgst = r2(row.sgst + h.sgst) }
    map.set(k, row)
  }
  return [...map.values()]
}

/** Net and tax per rate, for VAT and sales-tax invoices (the equivalent of the HSN table). */
export function rateSummary(lines: Line[]) {
  const map = new Map<number, { rate: number; taxable: number; tax: number }>()
  for (const l of lines) {
    const row = map.get(l.gstRate) ?? { rate: l.gstRate, taxable: 0, tax: 0 }
    row.taxable = r2(row.taxable + l.taxable); row.tax = r2(row.tax + l.tax)
    map.set(l.gstRate, row)
  }
  return [...map.values()].sort((a, b) => b.rate - a.rate)
}
