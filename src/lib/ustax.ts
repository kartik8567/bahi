// United States sales tax, the way a small wholesaler needs it.
//
// Tax in the US follows where the goods are delivered, not a single national rate, so each customer can carry their own
// rate. Sales to resellers are tax-free when the seller holds a valid resale (exemption) certificate, so each exempt customer
// carries a certificate number and an expiry, and the app warns before an exempt sale goes out without one. Items are either
// taxable or not (many foods are not). None of this decides what is taxable in a state: that is for the shop's accountant.
import { addDays, daysBetween, r2, today } from './format'
import type { Business, Item, Party, Voucher } from './types'

/** What an item is taxed at before any exemption: the customer's rate (or the shop's default) for a taxable item, 0 for a non-taxable one. */
export function baseRate(item: Pick<Item, 'gstRate' | 'taxable'>, party: Pick<Party, 'taxRate'> | undefined, biz: Pick<Business, 'taxRate'> | undefined): number {
  if (!itemIsTaxable(item)) return 0
  if (party && typeof party.taxRate === 'number' && Number.isFinite(party.taxRate) && party.taxRate >= 0) return party.taxRate
  return biz && typeof biz.taxRate === 'number' && biz.taxRate >= 0 ? biz.taxRate : item.gstRate
}

export type CertStatus = 'ok' | 'expiring' | 'expired' | 'missing'
/** Is the exemption certificate on file good for a sale on `date`? */
export function certStatus(p: Pick<Party, 'taxExempt' | 'taxCert' | 'taxCertExpires'>, date = today(), warnDays = 30): CertStatus {
  if (!p.taxExempt) return 'ok'
  if (!(p.taxCert || '').trim()) return 'missing'
  const exp = p.taxCertExpires || ''
  if (!exp) return 'ok'
  if (exp < date) return 'expired'
  return daysBetween(date, exp) <= warnDays ? 'expiring' : 'ok'
}
export const CERT_TEXT: Record<CertStatus, string> = {
  ok: 'Certificate on file', expiring: 'Certificate expires soon', expired: 'Certificate expired', missing: 'No certificate number on file',
}

export const EXEMPT_KINDS: [NonNullable<Party['taxKind']>, string][] = [
  ['resale', 'Resale (buys to resell)'], ['nonprofit', 'Nonprofit'], ['government', 'Government'], ['other', 'Other exemption'],
]
export const exemptKindLabel = (k?: string) => EXEMPT_KINDS.find(e => e[0] === k)?.[1].replace(/ \(.*/, '') ?? 'Exempt'

/** The note kept on an invoice for why no tax was charged. */
export function exemptSnapshot(p: Party): NonNullable<Voucher['exempt']> {
  return { kind: p.taxKind || 'resale', cert: (p.taxCert || '').trim(), state: (p.taxCertState || '').toUpperCase() }
}

/** Exempt customers whose certificate is missing, expired, or runs out within `days`. For the home screen. */
export function certAlerts(parties: Party[], date = today(), days = 30): { party: Party; status: CertStatus }[] {
  return parties.filter(p => !p.deleted && p.taxExempt && p.type !== 'supplier')
    .map(p => ({ party: p, status: certStatus(p, date, days) })).filter(x => x.status !== 'ok')
    .sort((a, b) => (a.party.taxCertExpires || '').localeCompare(b.party.taxCertExpires || '') || a.party.name.localeCompare(b.party.name))
}

// ---------- the report a state return is filled in from ----------
export type TaxRateRow = { rate: number; taxable: number; tax: number }
export type ExemptRow = { partyId: string; name: string; kind: string; cert: string; state: string; amount: number; invoices: number; status: CertStatus }
export type SalesTaxReport = {
  /** all sales before tax, net of discounts and returns */
  gross: number
  taxable: number
  exempt: number
  nonTaxable: number
  tax: number
  byRate: TaxRateRow[]
  exemptBy: ExemptRow[]
  invoices: number
}

/** Sales and sale returns between two dates (inclusive). Returns count as negatives so the report nets out. */
export function salesTaxReport(vouchers: Voucher[], parties: Party[], from: string, to: string): SalesTaxReport {
  const byRate = new Map<number, TaxRateRow>()
  const ex = new Map<string, ExemptRow>()
  const pmap = new Map(parties.map(p => [p.id, p]))
  let gross = 0, taxable = 0, exempt = 0, nonTaxable = 0, tax = 0, invoices = 0
  for (const v of vouchers) {
    if (v.deleted || v.status !== 'final' || (v.type !== 'sale' && v.type !== 'sale_return')) continue
    if (v.date < from || v.date > to) continue
    const sign = v.type === 'sale' ? 1 : -1
    invoices += sign
    for (const l of v.lines) {
      const net = r2(sign * (l.taxable || 0))
      gross = r2(gross + net)
      if ((l.gstRate || 0) > 0) {
        taxable = r2(taxable + net); tax = r2(tax + sign * (l.tax || 0))
        const row = byRate.get(l.gstRate) ?? { rate: l.gstRate, taxable: 0, tax: 0 }
        row.taxable = r2(row.taxable + net); row.tax = r2(row.tax + sign * (l.tax || 0)); byRate.set(l.gstRate, row)
      } else if (v.taxExempt && (l.listRate ?? 1) > 0) {
        exempt = r2(exempt + net)
        const p = pmap.get(v.partyId)
        const key = v.partyId || v.partyName
        const row = ex.get(key) ?? {
          partyId: v.partyId, name: v.partyName || p?.name || 'Customer', kind: v.exempt?.kind || p?.taxKind || 'resale',
          cert: v.exempt?.cert || p?.taxCert || '', state: v.exempt?.state || p?.taxCertState || '', amount: 0, invoices: 0,
          status: p ? certStatus(p, to) : (v.exempt?.cert ? 'ok' : 'missing'),
        }
        row.amount = r2(row.amount + net)
        ex.set(key, row)
      } else nonTaxable = r2(nonTaxable + net)
    }
    if (v.taxExempt) { const row = ex.get(v.partyId || v.partyName); if (row) row.invoices += sign }
  }
  return {
    gross, taxable, exempt, nonTaxable, tax, invoices,
    byRate: [...byRate.values()].sort((a, b) => b.rate - a.rate),
    exemptBy: [...ex.values()].sort((a, b) => b.amount - a.amount),
  }
}

/** CSV of the report, for the accountant or to key into the state's website. */
export function salesTaxCsv(r: SalesTaxReport, from: string, to: string): string {
  const q = (s: string | number) => { const x = String(s); return /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x }
  const rows: (string | number)[][] = [
    ['Sales tax summary', from, to], [],
    ['Total sales before tax', r.gross.toFixed(2)], ['Taxable sales', r.taxable.toFixed(2)], ['Exempt sales (resale and other)', r.exempt.toFixed(2)],
    ['Non-taxable items', r.nonTaxable.toFixed(2)], ['Tax collected', r.tax.toFixed(2)], [],
    ['Rate %', 'Taxable sales', 'Tax collected'], ...r.byRate.map(x => [x.rate, x.taxable.toFixed(2), x.tax.toFixed(2)]), [],
    ['Exempt customer', 'Reason', 'Certificate', 'State', 'Exempt sales', 'Certificate status'],
    ...r.exemptBy.map(x => [x.name, exemptKindLabel(x.kind), x.cert || 'NONE ON FILE', x.state, x.amount.toFixed(2), x.status]),
  ]
  return rows.map(r => r.map(q).join(',')).join('\r\n')
}

/** Early-payment terms as printed, e.g. "2% discount if paid within 10 days (by 01/10/2027)". */
export function earlyPayText(p: Pick<Party, 'earlyPct' | 'earlyDays'> | undefined, invoiceDate: string, fmt: (d: string) => string): string {
  if (!p || !(p.earlyPct && p.earlyPct > 0) || !(p.earlyDays && p.earlyDays > 0)) return ''
  return `${p.earlyPct}% discount if paid within ${p.earlyDays} days (by ${fmt(addDays(invoiceDate, p.earlyDays))})`
}
/** "Net 30" for 30 credit days; "Due on receipt" for 0. */
export const termsText = (days: number, p?: Pick<Party, 'earlyPct' | 'earlyDays'>) =>
  (p?.earlyPct && p.earlyDays ? `${p.earlyPct}/${p.earlyDays} ` : '') + (days > 0 ? `Net ${days}` : 'Due on receipt')

export function itemIsTaxable(i: Pick<Item, 'gstRate' | 'taxable'>) { return i.taxable !== undefined ? i.taxable : i.gstRate > 0 }
