// E-invoice (IRN) and e-way bill files.
//
// Bahi does not talk to the government portals directly: that needs a GSP/ERP
// API licence and the taxpayer's API credentials. Instead it produces the JSON
// files the portals accept for bulk upload, and reads the portal's result back:
//   e-invoice:  einvoice1.gst.gov.in → Bulk upload → IRN, Ack no., signed QR
//   e-way bill: ewaybillgst.gov.in   → Bulk generation → EWB no.
// Both work from any device, offline, until the moment of upload.
import type * as XT from 'xlsx'
import { db, saveRecord } from './db'
import { addDays, r2 } from './format'
import { splitTax } from './gst'
import type { Business, EInvoice, EWayBill, Line, Party, Voucher } from './types'

// ---------- small helpers ----------
const dmy = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '')
const digits = (s = '') => s.replace(/\D/g, '')
const cut = (s = '', n: number) => s.trim().replace(/\s+/g, ' ').slice(0, n)
/** Expiry is stored as YYYY-MM: use the month's last day. */
function expiryDmy(e: string) {
  if (!/^\d{4}-\d{2}$/.test(e)) return ''
  const [y, m] = e.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${String(last).padStart(2, '0')}/${e.slice(5, 7)}/${y}`
}
/** Indian unit quantity codes (UQC) the portals accept. Anything unknown goes as OTH. */
const UQC = new Set('BAG BAL BDL BKL BOU BOX BTL BUN CAN CBM CCM CMS CTN DOZ DRM GGK GMS GRS GYD KGS KLR KME LTR MLT MTR MTS NOS OTH PAC PCS PRS QTL ROL SET SQF SQM SQY TBS TGM THD TON TUB UGS UNT YDS'.split(' '))
const UNIT_MAP: Record<string, string> = {
  pcs: 'PCS', piece: 'PCS', nos: 'NOS', no: 'NOS', box: 'BOX', bottle: 'BTL', btl: 'BTL', tube: 'TUB', vial: 'NOS', sachet: 'PAC',
  pkt: 'PAC', packet: 'PAC', pack: 'PAC', pair: 'PRS', case: 'CTN', carton: 'CTN', kg: 'KGS', g: 'GMS', gm: 'GMS', ltr: 'LTR', l: 'LTR',
  ml: 'MLT', dozen: 'DOZ', mtr: 'MTR', m: 'MTR', set: 'SET', roll: 'ROL', bale: 'BAL', bag: 'BAG', can: 'CAN', drum: 'DRM', ton: 'TON',
  quintal: 'QTL', bundle: 'BDL', strip: 'OTH', coil: 'OTH',
}
export function uqc(unit: string) {
  const u = unit.trim().toLowerCase()
  if (UNIT_MAP[u]) return UNIT_MAP[u]
  return UQC.has(u.toUpperCase()) ? u.toUpperCase() : 'OTH'
}

/** Split one line's tax the same way every time, so totals always add up. */
function lineTax(l: Line, inter: boolean) {
  if (inter) return { igst: r2(l.tax), cgst: 0, sgst: 0 }
  return { igst: 0, ...splitTax(l.tax) } // same split as the bill total and the HSN table
}

function sums(v: Voucher) {
  let ass = 0, cgst = 0, sgst = 0, igst = 0
  for (const l of v.lines) {
    const t = lineTax(l, v.interState)
    ass += l.taxable; cgst += t.cgst; sgst += t.sgst; igst += t.igst
  }
  ass = r2(ass); cgst = r2(cgst); sgst = r2(sgst); igst = r2(igst)
  return { ass, cgst, sgst, igst, other: r2(v.totals.total - (ass + cgst + sgst + igst)) }
}

// ---------- which documents a voucher needs ----------
export const EWB_LIMIT = 50000

/** E-invoice applies to B2B (registered buyer) tax invoices and their credit notes. */
export function einvDocType(v: Voucher): 'INV' | 'CRN' | null {
  if (v.status !== 'final' || !v.lines.length || !v.partyGstin) return null
  if (v.type === 'sale') return 'INV'
  if (v.type === 'sale_return') return 'CRN'
  return null
}

export function einvApplies(v: Voucher, biz?: Business) {
  return !!biz?.einvoice && !!biz.gstin && einvDocType(v) !== null
}

export const hasIrn = (v: Voucher) => !!v.einv?.irn && v.einv.status === 'active'

/** Goods-moving vouchers that can carry an e-way bill. */
export function ewbKind(v: Voucher) {
  if (v.status !== 'final' || !v.lines.length) return null
  switch (v.type) {
    case 'sale': return { supplyType: 'O', subSupplyType: 1, subSupplyDesc: '', docType: 'INV', outward: true }
    case 'purchase_return': return { supplyType: 'O', subSupplyType: 8, subSupplyDesc: 'Purchase return', docType: 'CHL', outward: true }
    case 'sale_return': return { supplyType: 'I', subSupplyType: 7, subSupplyDesc: '', docType: 'CHL', outward: false }
    case 'purchase': return { supplyType: 'I', subSupplyType: 1, subSupplyDesc: '', docType: 'INV', outward: false }
    default: return null
  }
}

/** Above ₹50,000 an e-way bill is needed before the goods move (some states set a different intra-state limit). */
// Purchases are left out: the supplier normally generates the e-way bill for goods coming in.
export const ewbNeeded = (v: Voucher) => !!ewbKind(v) && v.type !== 'purchase' && v.totals.total > EWB_LIMIT

/** Each day of validity covers 200 km (20 km for over-dimensional cargo); it ends at midnight. */
export function ewbValidUpto(date: string, distance: number, vehicleType: 'R' | 'O' = 'R') {
  const perDay = vehicleType === 'O' ? 20 : 200
  return addDays(date, Math.max(1, Math.ceil((distance || 1) / perDay)))
}

export function blankTransport(party?: Party): EWayBill {
  return {
    transMode: '1', distance: party?.distanceKm ?? 0, vehicleNo: '', vehicleType: 'R', transporterId: '', transporterName: '',
    transDocNo: '', transDocDate: '', no: '', date: '', validUpto: '',
  }
}

// ---------- checks before a file is made ----------
const PIN_RE = /^[1-9]\d{5}$/
export const VEHICLE_RE = /^[A-Z]{2}[0-9A-Z]{1,3}[A-Z]{0,3}[0-9]{4}$|^TM[0-9A-Z]{6}$|^(DF|BP|NP)[0-9A-Z]+$/

function placeProblems(who: string, x: { address?: string; city?: string; pincode?: string } | undefined, fix: string) {
  const out: string[] = []
  if (!x) return [`${who}: details missing`]
  if (!x.address?.trim()) out.push(`${who}: address missing (${fix})`)
  if ((x.city ?? '').trim().length < 3) out.push(`${who}: city / place missing (${fix})`)
  if (!PIN_RE.test(x.pincode ?? '')) out.push(`${who}: 6-digit PIN code missing (${fix})`)
  return out
}

/** Errors stop the file; warnings (4-digit HSN) are shown but the IRP may still accept it. */
export function einvProblems(v: Voucher, biz: Business, party?: Party): { errors: string[]; warnings: string[] } {
  const p: string[] = [], w: string[] = []
  if (!biz.gstin) p.push('Your GSTIN is missing (Settings)')
  p.push(...placeProblems('Your business', biz, 'Settings'))
  if (!party) p.push('Buyer must be a saved party, not a walk-in')
  else p.push(...placeProblems(party.name, party, 'edit the party'))
  if (v.no.length > 16) p.push(`Bill number ${v.no} is longer than 16 characters`)
  v.lines.forEach((l, i) => {
    const h = digits(l.hsn)
    if (![4, 6, 8].includes(h.length)) p.push(`Line ${i + 1} (${l.name}): HSN must be 4, 6 or 8 digits`)
    else if (h.length === 4) w.push(`Line ${i + 1} (${l.name}): use the 6-digit HSN (required above ₹5 crore turnover)`)
  })
  return { errors: p, warnings: w }
}

export function ewbProblems(v: Voucher, biz: Business, party?: Party, t?: EWayBill): string[] {
  const p: string[] = []
  if (!biz.gstin) p.push('Your GSTIN is missing (Settings)')
  p.push(...placeProblems('Your business', biz, 'Settings'))
  if (!party) p.push('E-way bill needs a saved party with an address, not a walk-in')
  else p.push(...placeProblems(party.name, party, 'edit the party'))
  if (!t) return [...p, 'Fill in the transport details']
  if (!(t.distance >= 1 && t.distance <= 4000)) p.push('Distance must be between 1 and 4000 km')
  if (t.transMode === '1' && !t.vehicleNo && !t.transporterId) p.push('Give a vehicle number or a transporter ID')
  if (t.vehicleNo && !VEHICLE_RE.test(t.vehicleNo)) p.push('Vehicle number looks wrong (format UK07AB1234)')
  if (t.transporterId && t.transporterId.length !== 15) p.push('Transporter ID must be 15 characters (GSTIN or TRANSIN)')
  if (t.transMode !== '1' && !t.transDocNo) p.push('Rail, air and ship need the transport document number')
  v.lines.forEach((l, i) => { if (digits(l.hsn).length < 4) p.push(`Line ${i + 1} (${l.name}): HSN code missing`) })
  return p
}

// ---------- e-invoice JSON (IRP schema v1.1) ----------
function place(x: { address?: string; city?: string; pincode?: string; stateCode: string }) {
  return { Addr1: cut(x.address, 100), Loc: cut(x.city, 50), Pin: Number(x.pincode), Stcd: x.stateCode }
}
function contact(phone: string, email: string) {
  const ph = digits(phone).slice(-12)
  return { ...(ph.length >= 6 ? { Ph: ph } : {}), ...(/^\S+@\S+\.\S+$/.test(email) && email.length >= 6 ? { Em: cut(email, 100) } : {}) }
}

export function buildEinvoice(v: Voucher, biz: Business, party: Party) {
  const s = sums(v)
  const pos = v.placeOfSupply || party.stateCode
  const json: Record<string, unknown> = {
    Version: '1.1',
    TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: einvDocType(v), No: v.no, Dt: dmy(v.date) },
    SellerDtls: { Gstin: biz.gstin, LglNm: cut(biz.name, 100), ...place(biz), ...contact(biz.phone, biz.email) },
    BuyerDtls: { Gstin: v.partyGstin, LglNm: cut(party.name, 100), Pos: pos, ...place({ ...party, stateCode: party.gstin.slice(0, 2) || party.stateCode }), ...contact(party.phone, party.email) },
    ItemList: v.lines.map((l, i) => {
      const unitPrice = r2(v.taxInclusive ? l.rate / (1 + l.gstRate / 100) : l.rate)
      const totAmt = r2(unitPrice * l.qty)
      const t = lineTax(l, v.interState)
      return {
        SlNo: String(i + 1), PrdDesc: cut(l.name, 300), IsServc: 'N', HsnCd: digits(l.hsn),
        Qty: l.qty, FreeQty: l.free || 0, Unit: uqc(l.unit), UnitPrice: unitPrice, TotAmt: totAmt,
        Discount: Math.max(0, r2(totAmt - l.taxable)), AssAmt: l.taxable, GstRt: l.gstRate,
        IgstAmt: t.igst, CgstAmt: t.cgst, SgstAmt: t.sgst, CesRt: 0, CesAmt: 0, CesNonAdvlAmt: 0,
        StateCesRt: 0, StateCesAmt: 0, StateCesNonAdvlAmt: 0, OthChrg: 0,
        TotItemVal: r2(l.taxable + t.igst + t.cgst + t.sgst),
        ...(l.batchNo.trim().length >= 3 ? { BchDtls: { Nm: cut(l.batchNo, 20), ...(l.expiry ? { ExpDt: expiryDmy(l.expiry) } : {}) } } : {}),
      }
    }),
    ValDtls: {
      AssVal: s.ass, CgstVal: s.cgst, SgstVal: s.sgst, IgstVal: s.igst, CesVal: 0, StCesVal: 0,
      Discount: 0, OthChrg: 0, RndOffAmt: s.other, TotInvVal: v.totals.total,
    },
  }
  // Transport details given? Ask the IRP to make the e-way bill in the same step.
  const t = v.ewb
  if (t && t.distance >= 1 && (t.vehicleNo || t.transporterId) && v.type === 'sale') {
    json.EwbDtls = {
      ...(t.transporterId ? { TransId: t.transporterId } : {}), ...(t.transporterName.length >= 3 ? { TransName: cut(t.transporterName, 100) } : {}),
      TransMode: t.transMode, Distance: Math.round(t.distance),
      ...(t.transDocNo ? { TransDocNo: cut(t.transDocNo, 15), TransDocDt: dmy(t.transDocDate || v.date) } : {}),
      ...(t.vehicleNo ? { VehNo: t.vehicleNo, VehType: t.vehicleType } : {}),
    }
  }
  return json
}

// ---------- e-way bill bulk JSON (ewaybillgst.gov.in bulk generation) ----------
export function buildEwb(v: Voucher, biz: Business, party: Party) {
  const k = ewbKind(v)!
  const t = v.ewb ?? blankTransport(party)
  const s = sums(v)
  const us = { gstin: biz.gstin, name: biz.name, addr: biz.address, place: biz.city ?? '', pin: biz.pincode ?? '', state: biz.stateCode }
  const them = { gstin: party.gstin || 'URP', name: party.name, addr: party.address, place: party.city, pin: party.pincode ?? '', state: party.gstin.slice(0, 2) || party.stateCode }
  const [from, to] = k.outward ? [us, them] : [them, us]
  const pos = Number(v.placeOfSupply || to.state)
  const mainHsn = [...v.lines].sort((a, b) => b.taxable - a.taxable)[0]
  return {
    userGstin: biz.gstin, supplyType: k.supplyType, subSupplyType: k.subSupplyType, subSupplyDesc: k.subSupplyDesc,
    docType: k.docType, docNo: v.no, docDate: dmy(v.date), transType: 1,
    fromGstin: from.gstin, fromTrdName: cut(from.name, 100), fromAddr1: cut(from.addr, 120), fromAddr2: '', fromPlace: cut(from.place, 50),
    fromPincode: Number(from.pin), fromStateCode: Number(from.state), actualFromStateCode: Number(from.state),
    toGstin: to.gstin, toTrdName: cut(to.name, 100), toAddr1: cut(to.addr, 120), toAddr2: '', toPlace: cut(to.place, 50),
    toPincode: Number(to.pin), toStateCode: k.outward ? pos : Number(to.state), actualToStateCode: Number(to.state),
    totalValue: s.ass, cgstValue: s.cgst, sgstValue: s.sgst, igstValue: s.igst, cessValue: 0, cessNonAdvolValue: 0,
    OthValue: s.other, totInvValue: v.totals.total,
    transMode: Number(t.transMode), transDistance: String(Math.round(t.distance)),
    transporterName: cut(t.transporterName, 100), transporterId: t.transporterId,
    transDocNo: cut(t.transDocNo, 15), transDocDate: t.transDocNo ? dmy(t.transDocDate || v.date) : '',
    vehicleNo: t.vehicleNo, vehicleType: t.vehicleType,
    mainHsnCode: Number(digits(mainHsn?.hsn)),
    itemList: v.lines.map((l, i) => ({
      itemNo: i + 1, productName: cut(l.name, 100), productDesc: cut(l.name, 100), hsnCode: Number(digits(l.hsn)),
      quantity: l.qty + (l.free || 0), qtyUnit: uqc(l.unit), taxableAmount: l.taxable,
      sgstRate: v.interState ? 0 : l.gstRate / 2, cgstRate: v.interState ? 0 : l.gstRate / 2, igstRate: v.interState ? l.gstRate : 0,
      cessRate: 0, cessNonAdvol: 0,
    })),
  }
}

// ---------- files ----------
export function downloadJson(data: unknown, name: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
const safe = (s: string) => s.replace(/[^\w-]+/g, '_')

type Ctx = { v: Voucher; biz: Business; party: Party }
async function ctxFor(vs: Voucher[]): Promise<Ctx[]> {
  const biz = (await db.business.get('biz'))!
  const out: Ctx[] = []
  for (const v of vs) {
    const party = v.partyId ? await db.parties.get(v.partyId) : undefined
    if (party) out.push({ v, biz, party })
  }
  return out
}

/** The IRP's bulk upload takes an array of invoices. */
export async function downloadEinvoices(vs: Voucher[]) {
  const list = (await ctxFor(vs)).map(c => buildEinvoice(c.v, c.biz, c.party))
  if (!list.length) return 0
  downloadJson(list, vs.length === 1 ? `einvoice_${safe(vs[0].no)}.json` : `einvoices_${list.length}.json`)
  return list.length
}

export async function downloadEwbs(vs: Voucher[]) {
  const list = (await ctxFor(vs)).map(c => buildEwb(c.v, c.biz, c.party))
  if (!list.length) return 0
  downloadJson({ version: '1.0.1118', billLists: list }, vs.length === 1 ? `ewaybill_${safe(vs[0].no)}.json` : `ewaybills_${list.length}.json`)
  return list.length
}

// ---------- reading the portal's results back ----------
/** 21/12/2026 02:15:00 PM, 2026-12-21 14:15:00 → 2026-12-21 */
export function toIsoDate(s: unknown): string {
  const t = String(s ?? '').trim()
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return ''
}

type Row = Record<string, unknown>
const norm = (k: string) => k.toLowerCase().replace(/[^a-z0-9]/g, '')
function get(r: Row, ...keys: string[]) {
  for (const k of Object.keys(r)) if (keys.includes(norm(k)) && r[k] !== '' && r[k] != null) return String(r[k]).trim()
  return ''
}
/** Flatten nested JSON (API responses wrap results in data / results / arrays). */
function rowsFromJson(x: unknown, out: Row[] = []): Row[] {
  if (Array.isArray(x)) x.forEach(y => rowsFromJson(y, out))
  else if (x && typeof x === 'object') {
    const o = x as Row
    const flat: Row = {}
    for (const [k, val] of Object.entries(o)) {
      if (val && typeof val === 'object' && !Array.isArray(val)) Object.assign(flat, val as Row)
      else flat[k] = val
    }
    if (Object.keys(flat).some(k => ['irn', 'ewbno', 'ewaybillno'].includes(norm(k)))) out.push(flat)
    for (const val of Object.values(o)) if (val && typeof val === 'object') rowsFromJson(val, out)
  }
  return out
}

async function readRows(file: File): Promise<Row[]> {
  if (/\.json$/i.test(file.name)) return rowsFromJson(JSON.parse(await file.text()))
  const XLSX: typeof XT = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer())
  const rows: Row[] = []
  for (const n of wb.SheetNames) {
    // result sheets often have a title row first: find the header row that names IRN or EWB
    const grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, defval: '' })
    const h = grid.findIndex(r => r.some(c => /^(irn|ewb ?no|e-?way ?bill ?no)/i.test(String(c).trim())))
    if (h < 0) continue
    const head = grid[h].map(String)
    for (const r of grid.slice(h + 1)) rows.push(Object.fromEntries(head.map((k, i) => [k, r[i]])))
  }
  return rows
}

export type ImportResult = { irn: number; ewb: number; unmatched: string[] }

/**
 * Attach IRNs / e-way bill numbers from a portal result file (JSON or Excel).
 * Rows are matched by document number; `only` matches a single-voucher response with no doc number.
 */
export async function importPortalResult(file: File, only?: Voucher): Promise<ImportResult> {
  const rows = await readRows(file)
  const res: ImportResult = { irn: 0, ewb: 0, unmatched: [] }
  for (const r of rows) {
    const docNo = get(r, 'docno', 'documentno', 'documentnumber', 'no', 'invoiceno', 'billno')
    if (get(r, 'status').toLowerCase().startsWith('fail') || get(r, 'errordetails', 'errors', 'error')) { if (docNo) res.unmatched.push(docNo + ' (failed on portal)'); continue }
    let v = docNo ? await db.vouchers.where('no').equals(docNo).first() : undefined
    if (!v && only && (!docNo || docNo === only.no)) v = await db.vouchers.get(only.id)
    if (!v) { if (docNo) res.unmatched.push(docNo); continue }
    const irn = get(r, 'irn')
    const patch: Partial<Voucher> = {}
    if (/^[0-9a-f]{64}$/i.test(irn)) {
      patch.einv = {
        irn, ackNo: get(r, 'ackno', 'acknowledgementno', 'acknowledgementnumber'), ackDt: get(r, 'ackdt', 'ackdate', 'acknowledgementdate'),
        signedQr: get(r, 'signedqrcode', 'signedqr', 'qrcode'), status: 'active',
      }
      res.irn++
    }
    const ewbNo = digits(get(r, 'ewbno', 'ewaybillno', 'ewaybillnumber', 'ewbnumber'))
    if (ewbNo.length >= 12) {
      const date = toIsoDate(get(r, 'ewbdt', 'ewbdate', 'ewaybilldate', 'generateddate', 'date')) || v.date
      const t = v.ewb ?? blankTransport()
      patch.ewb = { ...t, no: ewbNo, date, validUpto: toIsoDate(get(r, 'ewbvalidtill', 'validupto', 'validtill', 'validuntil')) || ewbValidUpto(date, t.distance, t.vehicleType) }
      res.ewb++
    }
    if (patch.einv || patch.ewb) await saveRecord('vouchers', { ...v, ...patch })
  }
  return res
}

export async function setEinvoice(v: Voucher, einv: EInvoice | undefined) {
  return saveRecord('vouchers', { ...v, einv })
}
export async function setEwb(v: Voucher, ewb: EWayBill | undefined) {
  return saveRecord('vouchers', { ...v, ewb })
}
