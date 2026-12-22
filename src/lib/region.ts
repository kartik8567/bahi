// Country settings: currency, number format, tax names and rates. India stays the default, so every existing shop is unchanged.
// Tax rates for other countries are the common standard and reduced rates, offered as a convenience. They change, and the right rate
// depends on the goods: the shop's accountant decides which one applies.

export type RegionCode = 'IN' | 'GB' | 'US' | 'IE' | 'DE' | 'FR' | 'NL' | 'ES' | 'IT'

export type Region = {
  code: RegionCode
  name: string
  currency: string
  symbol: string
  locale: string
  /** Name of the tax on bills: GST, VAT, Sales tax */
  taxName: string
  taxIdLabel: string
  taxIdHint: string
  /** Rates offered in the drop-down. Empty with freeRate: the shop types its own rate (US sales tax differs by state and county). */
  rates: number[]
  defaultRate: number
  freeRate: boolean
  /** Indian GST: tax is split into CGST + SGST, or IGST between states */
  split: boolean
  /** Round the bill to a whole rupee (India). Elsewhere bills total to the cent or penny. */
  roundToUnit: boolean
  /** GSTR-1, e-invoice, e-way bill, HSN, state codes: India only */
  indiaDocs: boolean
  /** Country code used to build WhatsApp numbers when none is typed */
  dial: string
  postcodeLabel: string
  /** First month of the financial year used for invoice series and 'This year' reports (4 = April) */
  fyMonth: number
  /** Order of day / month in dates on screen and bills: 'dmy' (21-12-2026) or 'mdy' (12/21/2026, United States) */
  dateFmt: 'dmy' | 'mdy'
  /** A sentence for the first-run screen */
  note: string
}

const eu = (code: RegionCode, name: string, rates: number[]): Region => ({
  code, name, currency: 'EUR', symbol: '€', locale: code === 'IE' ? 'en-IE' : 'en-IE', taxName: 'VAT', taxIdLabel: 'VAT number',
  taxIdHint: 'Printed on invoices. Leave empty if not VAT-registered.', rates, defaultRate: rates[0], freeRate: false,
  split: false, roundToUnit: false, indiaDocs: false, dial: ({ IE: '353', DE: '49', FR: '33', NL: '31', ES: '34', IT: '39' } as Record<string, string>)[code] ?? '',
  postcodeLabel: 'Postcode', fyMonth: 1, dateFmt: 'dmy', note: 'Check the VAT rate for your goods and your invoice rules with your accountant.',
})

export const REGIONS: Record<RegionCode, Region> = {
  IN: {
    code: 'IN', name: 'India', currency: 'INR', symbol: '₹', locale: 'en-IN', taxName: 'GST', taxIdLabel: 'GSTIN',
    taxIdHint: 'Leave empty if not registered', rates: [0, 0.25, 3, 5, 12, 18, 28, 40], defaultRate: 18, freeRate: false,
    split: true, roundToUnit: true, indiaDocs: true, dial: '91', postcodeLabel: 'PIN code', fyMonth: 4, dateFmt: 'dmy', note: '',
  },
  GB: {
    code: 'GB', name: 'United Kingdom', currency: 'GBP', symbol: '£', locale: 'en-GB', taxName: 'VAT', taxIdLabel: 'VAT number',
    taxIdHint: 'Printed on invoices. Leave empty if not VAT-registered.', rates: [20, 5, 0], defaultRate: 20, freeRate: false,
    split: false, roundToUnit: false, indiaDocs: false, dial: '44', postcodeLabel: 'Postcode', fyMonth: 4, dateFmt: 'dmy',
    note: 'Standard 20%, reduced 5%, zero 0%. Check which applies to your goods with your accountant.',
  },
  US: {
    code: 'US', name: 'United States', currency: 'USD', symbol: '$', locale: 'en-US', taxName: 'Sales tax', taxIdLabel: 'Tax ID (EIN)',
    taxIdHint: 'Printed on invoices if you want it shown', rates: [], defaultRate: 0, freeRate: true,
    split: false, roundToUnit: false, indiaDocs: false, dial: '1', postcodeLabel: 'ZIP code', fyMonth: 1, dateFmt: 'mdy',
    note: 'Sales tax depends on where the customer takes delivery. Pick your state to start from its rate, give each customer their own rate if it differs, and mark resale customers as tax-exempt with their certificate number.',
  },
  IE: eu('IE', 'Ireland', [23, 13.5, 9, 0]),
  DE: eu('DE', 'Germany', [19, 7, 0]),
  FR: eu('FR', 'France', [20, 10, 5.5, 2.1, 0]),
  NL: eu('NL', 'Netherlands', [21, 9, 0]),
  ES: eu('ES', 'Spain', [21, 10, 4, 0]),
  IT: eu('IT', 'Italy', [22, 10, 5, 4, 0]),
}

export const REGION_LIST = Object.values(REGIONS)

let cur: Region = REGIONS.IN
let fmts = build(cur)

function build(r: Region) {
  const opt = { style: 'currency' as const, currency: r.currency }
  return {
    money: new Intl.NumberFormat(r.locale, { ...opt, minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    money0: new Intl.NumberFormat(r.locale, { ...opt, minimumFractionDigits: 0, maximumFractionDigits: 0 }),
    num: new Intl.NumberFormat(r.locale, { maximumFractionDigits: 3 }),
  }
}

/** The country the app is currently showing. Set once from the shop's business record. */
export const region = (): Region => cur
export function setRegion(code: string | undefined) {
  const next = REGIONS[(code as RegionCode) || 'IN'] ?? REGIONS.IN
  if (next === cur) return
  cur = next
  fmts = build(cur)
}
export const formats = () => fmts

/** The tax lines of a bill: CGST + SGST or IGST in India, a single VAT or sales tax line elsewhere. */
export function taxRows(t: { cgst: number; sgst: number; igst: number }, interState: boolean): { label: string; amount: number }[] {
  const r = cur
  if (!r.split) return [{ label: r.taxName, amount: t.igst }]
  return interState ? [{ label: 'IGST', amount: t.igst }] : [{ label: 'CGST', amount: t.cgst }, { label: 'SGST', amount: t.sgst }]
}

/** A phone number as WhatsApp wants it: country code first, no leading zero. */
export function waNumber(phone: string): string {
  let d = phone.replace(/\D/g, '')
  if (!d) return ''
  if (phone.trim().startsWith('+') || phone.trim().startsWith('00')) return d.replace(/^00/, '')
  d = d.replace(/^0+/, '')
  if (cur.code === 'IN') return d.length === 10 ? '91' + d : d
  if (cur.code === 'US') return d.length === 10 ? '1' + d : d
  if (cur.dial && !d.startsWith(cur.dial)) return cur.dial + d
  return d
}

export type PayModeKey = 'cash' | 'upi' | 'bank' | 'cheque' | 'card'
/** Ways a customer can pay, named the way that country says them. UPI is India only; in the US 'upi' is kept as the key for Zelle and other app payments. */
export function payModes(): [PayModeKey, string][] {
  if (cur.code === 'IN') return [['cash', 'Cash'], ['upi', 'UPI'], ['bank', 'Bank / NEFT'], ['cheque', 'Cheque'], ['card', 'Card']]
  if (cur.code === 'US') return [['cash', 'Cash'], ['cheque', 'Check'], ['bank', 'ACH / wire'], ['card', 'Card'], ['upi', 'Zelle / app']]
  return [['cash', 'Cash'], ['bank', 'Bank transfer'], ['cheque', 'Cheque'], ['card', 'Card']]
}
export const payModeLabel = (m: string) => payModes().find(x => x[0] === m)?.[1] ?? (m === 'upi' ? 'UPI' : m.charAt(0).toUpperCase() + m.slice(1))
