import { formats, region } from './region'

// Amounts follow the shop's country: ₹ with lakh/crore grouping in India, £ $ € elsewhere.
export const money = (n: number) => (n < 0 ? '−' : '') + formats().money.format(Math.abs(n || 0))
export const money0 = (n: number) => (n < 0 ? '-' : '') + formats().money0.format(Math.abs(Math.round(n || 0)))
export const qty = (n: number) => formats().num.format(n || 0)
/** The currency symbol on its own, for labels like "Rate (₹)". */
export const sym = () => region().symbol
/** "2 case 4 bottle" for items sold by the case and loose. Returns '' when the item has no pack or the quantity is less than one pack. */
export function packText(q: number, it?: { packSize?: number; packUnit?: string; unit: string }): string {
  const p = it?.packSize ?? 0
  if (!it || p <= 1 || Math.abs(q) < p) return ''
  const packs = Math.trunc(q / p), rest = Math.round((Math.abs(q) - Math.abs(packs) * p) * 1000) / 1000
  return `${packs} ${it.packUnit || 'pack'}${rest ? ` ${formats().num.format(rest)} ${it.unit}` : ''}`
}
export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export function today(): string {
  const d = new Date()
  return iso(d)
}
export function iso(d: Date): string {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
  return z.toISOString().slice(0, 10)
}
export function addDays(date: string, days: number): string {
  const d = new Date(date + 'T00:00:00')
  d.setDate(d.getDate() + days)
  return iso(d)
}
/** Street address plus the city, unless the address already names it. */
export const addressOf = (street?: string, city?: string) => [street, city && !(street ?? '').toLowerCase().includes(city.toLowerCase()) ? city : ''].filter(Boolean).join(', ')
/** "1 day", "2 days". */
export const nDays = (n: number) => `${n} day${n === 1 ? '' : 's'}`
export function daysBetween(a: string, b: string): number {
  return Math.round((new Date(b + 'T00:00:00').getTime() - new Date(a + 'T00:00:00').getTime()) / 86400000)
}
export function fmtDate(s: string): string {
  if (!s) return ''
  const [y, m, d] = s.split('-')
  return region().dateFmt === 'mdy' ? `${m}/${d}/${y}` : `${d}-${m}-${y}`
}
export function fmtExpiry(s: string): string {
  if (!s) return ''
  const [y, m] = s.split('-')
  return `${m}/${y.slice(2)}`
}
/** Reads what a person types for an expiry (0228, 02/28, 2-28, 02/2028, Feb 28) into 'YYYY-MM'. Returns '' when it can't make sense of it. */
export function parseExpiry(text: string): string {
  const t = text.trim().toLowerCase()
  if (!t) return ''
  if (/^\d{4}-\d{2}$/.test(t)) return t
  const names = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
  let m: number, y: number
  const named = t.match(/^([a-z]{3})[a-z]*[\s\/.-]*(\d{2}|\d{4})$/)
  if (named) { m = names.indexOf(named[1]) + 1; y = Number(named[2]) }
  else {
    const d = t.match(/^(\d{1,2})[\s\/.-]*(\d{2}|\d{4})$/) // 0228, 02/28, 2/28, 02/2028
    if (!d) return ''
    m = Number(d[1]); y = Number(d[2])
  }
  if (!(m >= 1 && m <= 12)) return ''
  if (y < 100) y += 2000
  if (y < 2000 || y > 2100) return ''
  return y + '-' + String(m).padStart(2, '0')
}
/** months until expiry (negative = expired). Expiry 'YYYY-MM' means end of that month. */
export function monthsToExpiry(expiry: string, from = today()): number {
  if (!expiry) return Infinity
  const [y, m] = expiry.split('-').map(Number)
  const [fy, fm] = from.split('-').map(Number)
  return (y - fy) * 12 + (m - fm)
}

/** Financial year label for invoice numbers: "2627" for an April-start year (India, UK), "26" for a calendar year. */
export function fyCode(date: string): string {
  const [y, m] = date.split('-').map(Number)
  const fm = region().fyMonth
  const start = m >= fm ? y : y - 1
  return fm === 1 ? String(start).slice(2) : String(start).slice(2) + String(start + 1).slice(2)
}
export function fyStart(date: string): string {
  const [y, m] = date.split('-').map(Number)
  const fm = region().fyMonth
  return `${m >= fm ? y : y - 1}-${String(fm).padStart(2, '0')}-01`
}

const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
function two(n: number): string {
  return n < 20 ? ones[n] : tens[Math.floor(n / 10)] + (n % 10 ? ' ' + ones[n % 10] : '')
}
function three(n: number): string {
  const h = Math.floor(n / 100), rest = n % 100
  return (h ? ones[h] + ' Hundred' + (rest ? ' ' : '') : '') + (rest ? two(rest) : '')
}
/** Indian numbering words: crore / lakh / thousand */
export function amountInWords(amount: number): string {
  let n = Math.floor(Math.abs(amount))
  const paise = Math.round((Math.abs(amount) - n) * 100)
  if (n === 0 && !paise) return 'Rupees Zero Only'
  const parts: string[] = []
  const crore = Math.floor(n / 10000000); n %= 10000000
  const lakh = Math.floor(n / 100000); n %= 100000
  const thousand = Math.floor(n / 1000); n %= 1000
  if (crore) parts.push(three(crore) + ' Crore')
  if (lakh) parts.push(two(lakh) + ' Lakh')
  if (thousand) parts.push(two(thousand) + ' Thousand')
  if (n) parts.push(three(n))
  let s = 'Rupees ' + parts.join(' ')
  if (paise) s += ' and ' + two(paise) + ' Paise'
  return s + ' Only'
}

export const STATES: [string, string][] = [
  ['01', 'Jammu & Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'],
  ['05', 'Uttarakhand'], ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'],
  ['10', 'Bihar'], ['11', 'Sikkim'], ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'], ['14', 'Manipur'],
  ['15', 'Mizoram'], ['16', 'Tripura'], ['17', 'Meghalaya'], ['18', 'Assam'], ['19', 'West Bengal'],
  ['20', 'Jharkhand'], ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'], ['24', 'Gujarat'],
  ['26', 'Dadra & Nagar Haveli and Daman & Diu'], ['27', 'Maharashtra'], ['29', 'Karnataka'], ['30', 'Goa'],
  ['31', 'Lakshadweep'], ['32', 'Kerala'], ['33', 'Tamil Nadu'], ['34', 'Puducherry'],
  ['35', 'Andaman & Nicobar'], ['36', 'Telangana'], ['37', 'Andhra Pradesh'], ['38', 'Ladakh'], ['97', 'Other Territory'],
]
export const stateName = (code: string) => STATES.find(s => s[0] === code)?.[1] ?? code

export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
/** The 15th character of a GSTIN is a check digit over the first 14, so most typing mistakes can be caught on the spot. */
export function gstinCheckChar(first14: string): string {
  let sum = 0
  for (let i = 0; i < 14; i++) { const p = B36.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2); sum += Math.floor(p / 36) + (p % 36) }
  return B36[(36 - (sum % 36)) % 36]
}
export function validGstin(g: string): boolean {
  if (!g) return true
  const x = g.trim().toUpperCase()
  return GSTIN_RE.test(x) && gstinCheckChar(x.slice(0, 14)) === x[14]
}
