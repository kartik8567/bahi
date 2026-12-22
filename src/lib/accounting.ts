import { db } from './db'
import { addDays } from './format'
import { region } from './region'
import type { Business, Party, Voucher } from './types'

// One row per invoice line, in the column layout that Xero and QuickBooks Online use for importing sales invoices.
// Account codes and tax types are named after the tax rate; the accountant maps them to the chart of accounts on import.
// Check the column names against the template your own Xero or QuickBooks file offers, as they change between versions.

export type AccountingFormat = 'xero' | 'quickbooks'

const cell = (v: unknown) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }
const row = (cols: unknown[]) => cols.map(cell).join(',')

function dateText(iso: string): string {
  const [y, m, d] = iso.split('-')
  return region().code === 'US' ? `${m}/${d}/${y}` : `${d}/${m}/${y}`
}

export function salesCsv(vouchers: Voucher[], parties: Party[], biz: Business, format: AccountingFormat): string {
  const R = region()
  const byId = new Map(parties.map(p => [p.id, p]))
  const out: string[] = []
  out.push(format === 'xero'
    ? row(['*ContactName', 'EmailAddress', '*InvoiceNumber', 'Reference', '*InvoiceDate', '*DueDate', 'InventoryItemCode', '*Description', '*Quantity', '*UnitAmount', 'Discount', '*AccountCode', '*TaxType', 'Currency'])
    : row(['InvoiceNo', 'Customer', 'InvoiceDate', 'DueDate', 'Terms', 'Memo', 'Item(Product/Service)', 'ItemDescription', 'ItemQuantity', 'ItemRate', 'ItemAmount', 'ItemTaxCode', 'ItemTaxAmount', 'Currency']))
  for (const v of vouchers.slice().sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))) {
    const p = byId.get(v.partyId)
    const name = v.partyName || p?.name || 'Walk-in customer'
    const due = dateText(addDays(v.date, p?.creditDays ?? biz.defaultCreditDays ?? 0))
    for (const l of v.lines) {
      const net = l.qty ? Math.round((l.taxable / l.qty) * 10000) / 10000 : 0   // unit price after discount, before tax
      const taxText = l.gstRate ? `${R.taxName} ${l.gstRate}%` : `${R.taxName} 0%`
      out.push(format === 'xero'
        ? row([name, p?.email ?? '', v.no, v.ref, dateText(v.date), due, '', l.name, l.qty, net, '', '200', taxText, R.currency])
        : row([v.no, name, dateText(v.date), due, '', v.ref, l.name, l.name, l.qty, net, l.taxable, taxText, l.tax, R.currency]))
    }
  }
  return out.join('\r\n') + '\r\n'
}

export async function exportSalesCsv(from: string, to: string, format: AccountingFormat) {
  const biz = (await db.business.get('biz'))!
  const vs = (await db.vouchers.where('date').between(from, to, true, true).toArray()).filter(v => !v.deleted && v.status === 'final' && v.type === 'sale' && v.lines.length)
  const parties = await db.parties.toArray()
  const csv = salesCsv(vs, parties, biz, format)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' }))
  a.download = `bahi-sales-${format}-${from}-to-${to}.csv`
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  return vs.length
}
