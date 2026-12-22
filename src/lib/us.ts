// United States specifics: state sales-tax starting rates, overtime rules by state, UPC check digits and phone format.
// Rates are the STATE rates and the average local add-on from the Tax Foundation's table of 1 January 2026
// (https://taxfoundation.org/data/all/state/sales-tax-rates/). They are a starting point only: the real rate depends
// on the customer's city / county / district, changes during the year, and what is taxable differs by state. The shop
// (with its accountant) decides; every customer can carry their own rate.
import type { OtRule } from './types'

export type UsState = { code: string; name: string; rate: number; avgLocal: number }

export const US_STATES: UsState[] = [
  { code: 'AL', name: 'Alabama', rate: 4, avgLocal: 5.46 }, { code: 'AK', name: 'Alaska', rate: 0, avgLocal: 1.82 },
  { code: 'AZ', name: 'Arizona', rate: 5.6, avgLocal: 2.92 }, { code: 'AR', name: 'Arkansas', rate: 6.5, avgLocal: 2.96 },
  { code: 'CA', name: 'California', rate: 7.25, avgLocal: 1.74 }, { code: 'CO', name: 'Colorado', rate: 2.9, avgLocal: 4.99 },
  { code: 'CT', name: 'Connecticut', rate: 6.35, avgLocal: 0 }, { code: 'DE', name: 'Delaware', rate: 0, avgLocal: 0 },
  { code: 'DC', name: 'District of Columbia', rate: 6, avgLocal: 0 }, { code: 'FL', name: 'Florida', rate: 6, avgLocal: 0.98 },
  { code: 'GA', name: 'Georgia', rate: 4, avgLocal: 3.49 }, { code: 'HI', name: 'Hawaii', rate: 4, avgLocal: 0.5 },
  { code: 'ID', name: 'Idaho', rate: 6, avgLocal: 0.03 }, { code: 'IL', name: 'Illinois', rate: 6.25, avgLocal: 2.71 },
  { code: 'IN', name: 'Indiana', rate: 7, avgLocal: 0 }, { code: 'IA', name: 'Iowa', rate: 6, avgLocal: 0.94 },
  { code: 'KS', name: 'Kansas', rate: 6.5, avgLocal: 2.19 }, { code: 'KY', name: 'Kentucky', rate: 6, avgLocal: 0 },
  { code: 'LA', name: 'Louisiana', rate: 5, avgLocal: 5.11 }, { code: 'ME', name: 'Maine', rate: 5.5, avgLocal: 0 },
  { code: 'MD', name: 'Maryland', rate: 6, avgLocal: 0 }, { code: 'MA', name: 'Massachusetts', rate: 6.25, avgLocal: 0 },
  { code: 'MI', name: 'Michigan', rate: 6, avgLocal: 0 }, { code: 'MN', name: 'Minnesota', rate: 6.875, avgLocal: 1.26 },
  { code: 'MS', name: 'Mississippi', rate: 7, avgLocal: 0.06 }, { code: 'MO', name: 'Missouri', rate: 4.225, avgLocal: 4.22 },
  { code: 'MT', name: 'Montana', rate: 0, avgLocal: 0 }, { code: 'NE', name: 'Nebraska', rate: 5.5, avgLocal: 1.48 },
  { code: 'NV', name: 'Nevada', rate: 6.85, avgLocal: 1.39 }, { code: 'NH', name: 'New Hampshire', rate: 0, avgLocal: 0 },
  { code: 'NJ', name: 'New Jersey', rate: 6.625, avgLocal: 0 }, { code: 'NM', name: 'New Mexico', rate: 4.875, avgLocal: 2.79 },
  { code: 'NY', name: 'New York', rate: 4, avgLocal: 4.54 }, { code: 'NC', name: 'North Carolina', rate: 4.75, avgLocal: 2.25 },
  { code: 'ND', name: 'North Dakota', rate: 5, avgLocal: 2.09 }, { code: 'OH', name: 'Ohio', rate: 5.75, avgLocal: 1.54 },
  { code: 'OK', name: 'Oklahoma', rate: 4.5, avgLocal: 4.56 }, { code: 'OR', name: 'Oregon', rate: 0, avgLocal: 0 },
  { code: 'PA', name: 'Pennsylvania', rate: 6, avgLocal: 0.34 }, { code: 'RI', name: 'Rhode Island', rate: 7, avgLocal: 0 },
  { code: 'SC', name: 'South Carolina', rate: 6, avgLocal: 1.49 }, { code: 'SD', name: 'South Dakota', rate: 4.2, avgLocal: 1.91 },
  { code: 'TN', name: 'Tennessee', rate: 7, avgLocal: 2.61 }, { code: 'TX', name: 'Texas', rate: 6.25, avgLocal: 1.95 },
  { code: 'UT', name: 'Utah', rate: 6.1, avgLocal: 1.32 }, { code: 'VT', name: 'Vermont', rate: 6, avgLocal: 0.39 },
  { code: 'VA', name: 'Virginia', rate: 5.3, avgLocal: 0.47 }, { code: 'WA', name: 'Washington', rate: 6.5, avgLocal: 3.01 },
  { code: 'WV', name: 'West Virginia', rate: 6, avgLocal: 0.59 }, { code: 'WI', name: 'Wisconsin', rate: 5, avgLocal: 0.72 },
  { code: 'WY', name: 'Wyoming', rate: 4, avgLocal: 1.56 },
]
export const usState = (code: string) => US_STATES.find(s => s.code === (code || '').toUpperCase())

/** State rate plus the average local add-on, rounded to 3 places: a reasonable first guess for the shop's default. */
export function startingRate(code: string): number {
  const s = usState(code)
  return s ? Math.round((s.rate + s.avgLocal) * 1000) / 1000 : 0
}

/** Overtime rule a shop in this state most likely follows. Federal law is weekly over 40 h; CA, AK, NV and CO add a daily rule. */
export function otRuleFor(code: string): OtRule {
  switch ((code || '').toUpperCase()) {
    case 'CA': return 'ca'
    case 'AK': case 'NV': return 'daily8'
    case 'CO': return 'daily12'
    default: return 'weekly'
  }
}
export const OT_RULES: Record<OtRule, { label: string; hint: string }> = {
  weekly: { label: 'Weekly: over 40 hours', hint: 'Federal rule (FLSA). Most states.' },
  daily8: { label: 'Daily over 8 h + weekly over 40 h', hint: 'Alaska and Nevada (Nevada: for staff under a wage limit)' },
  daily12: { label: 'Daily over 12 h + weekly over 40 h', hint: 'Colorado' },
  ca: { label: 'California: daily 8 / double time 12, weekly 40', hint: '1.5x after 8 h in a day, 2x after 12 h; 1.5x after 40 h in a week; 7th straight day rules are not included' },
}

// ---------- barcodes ----------
/** Check digit of a UPC-A (12 digits), EAN-13 (13), GTIN-14 (14) or EAN-8 (8) number: true when the last digit is right. */
export function validGtin(code: string): boolean {
  const d = (code || '').trim()
  if (!/^\d+$/.test(d) || ![8, 12, 13, 14].includes(d.length)) return false
  let sum = 0
  for (let i = d.length - 2, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += Number(d[i]) * w
  return (10 - (sum % 10)) % 10 === Number(d[d.length - 1])
}
/** The check digit to put on the end of 11, 12 or 13 digits (UPC-A, EAN-13, GTIN-14). */
export function gtinCheckDigit(body: string): string {
  let sum = 0
  for (let i = body.length - 1, w = 3; i >= 0; i--, w = w === 3 ? 1 : 3) sum += Number(body[i]) * w
  return String((10 - (sum % 10)) % 10)
}

// ---------- phone ----------
/** 2145551234 -> (214) 555-1234. Anything that is not a 10-digit US number is returned as typed. */
export function fmtPhoneUS(raw: string): string {
  const d = (raw || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : raw
}
export const validZip = (z: string) => !z || /^\d{5}(-\d{4})?$/.test(z.trim())
