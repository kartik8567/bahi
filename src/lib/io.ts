// Excel / JSON import-export. Excel import is how a shop leaves its old sheets behind.
import type * as XT from 'xlsx'
// SheetJS is ~600 KB: load it only when someone imports or exports
const loadX = () => import('xlsx')
let XLSX: typeof XT
import { db, getMeta, saveRecord, setMeta, uid, SYNC_TABLES } from './db'
import { INDUSTRIES } from './industry'
import { fmtDate, r2, stateName, today, STATES } from './format'
import { calcLine, calcTotals, hsnSummary } from './gst'
import { batchIdFor, newVoucher, postPartyOpening, rebuildAll, saveVoucher, VT } from './post'
import type { Item, Line, Party, Voucher } from './types'

function download(wb: XT.WorkBook, name: string) {
  XLSX.writeFile(wb, name)
}

export const ITEM_COLS = ['Name', 'Company', 'HSN', 'GST %', 'Unit', 'MRP', 'Purchase Rate', 'Retail Rate', 'Wholesale Rate', 'Reorder Level',
  'Opening Qty', 'Batch No', 'Expiry (YYYY-MM)', 'Barcode', 'Category', 'Rack', 'Pack Size', 'Pack Name']
export const PARTY_COLS = ['Name', 'Type (customer/supplier)', 'Phone', 'GSTIN', 'State Code', 'City', 'PIN Code', 'Address', 'Drug Licence',
  'Credit Days', 'Credit Limit', 'Opening Balance (+ receivable / - payable)']

export async function downloadTemplate() {
  XLSX = await loadX()
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([ITEM_COLS,
    ['Paracetamol 650 Tab (15s)', 'Sunrise Labs', '30049099', 12, 'strip', 33.5, 19.2, 33.5, 21.5, 50, 200, 'PCM2401', '2028-03', '', 'Medicine', 'A-3']]), 'Items')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([PARTY_COLS,
    ['City Care Pharmacy', 'customer', '9837011111', '05AAKFC1234M1Z2', '05', 'Dehradun', 'Main Market', '20B/21B UK-1234', 30, 100000, 12500]]), 'Parties')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['State Code', 'State'], ...STATES]), 'State codes')
  download(wb, 'bahi-import-template.xlsx')
}

/** First column whose header starts with one of the keys. Earlier keys win, so 'itemname' beats a plain 'item' (which would catch "Item Code"). */
const pick = (row: Record<string, unknown>, ...keys: string[]) => pickIf(row, () => true, ...keys)
const pickIf = (row: Record<string, unknown>, ok: (header: string) => boolean, ...keys: string[]) => {
  const cols = Object.keys(row).map(k => [k.toLowerCase().replace(/[^a-z]/g, ''), k] as const).filter(([nk]) => ok(nk))
  if (keys.length === 1 && keys[0] === '') { const hit = cols[0]; return hit ? row[hit[1]] : '' } // no key: just the first column the filter accepts
  for (const key of keys) {
    const hit = cols.find(([nk]) => nk.startsWith(key))
    if (hit) return row[hit[1]]
  }
  return ''
}
/** "Pcs in Case", "Bottles per carton", "Qty/Box" and the like: how many units make one pack. */
const PACK_HEAD = /^(pcs|pieces|units|nos|qty|quantity|bottles|packets|pkts|cans)(in|per|pr|of)?(case|carton|box|crate|pack|dozen|bag|ctn)s?$/
const S = (v: unknown) => (v === undefined || v === null ? '' : String(v).trim())
const N = (v: unknown) => { const n = parseFloat(String(v ?? '').replace(/[₹,\s]/g, '')); return Number.isFinite(n) ? n : 0 }

/** Parse Excel serial dates, "03/28", "2028-03", "Mar-28" into YYYY-MM */
function toExpiry(v: unknown): string {
  if (typeof v === 'number' && v > 20000) {
    const d = XLSX.SSF.parse_date_code(v)
    return `${d.y}-${String(d.m).padStart(2, '0')}`
  }
  const s = S(v)
  let m = s.match(/^(\d{4})[-/](\d{1,2})/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}`
  m = s.match(/^(\d{1,2})[-/](\d{2,4})$/)
  if (m) return `${m[2].length === 2 ? '20' + m[2] : m[2]}-${m[1].padStart(2, '0')}`
  return ''
}

/** Words that show up in the header row of a stock or party sheet. Used to find that row when the sheet starts with a shop name or report title. */
const HEADER_WORDS = ['name', 'item', 'product', 'party', 'customer', 'supplier', 'mrp', 'hsn', 'gst', 'qty', 'quantity', 'stock', 'unit', 'rate', 'price', 'batch', 'expiry', 'phone', 'mobile', 'gstin',
  'balance', 'city', 'address', 'company', 'brand', 'mfg', 'barcode', 'category', 'pack', 'credit', 'outstanding', 'ptr', 'pts', 'opening']
const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z]/g, '')

/** Turns a worksheet into row objects keyed by header, skipping title lines above the header and blank or "Total" rows. */
export function sheetRows(grid: unknown[][]): Record<string, unknown>[] {
  let best = 0, bestScore = 0
  for (let i = 0; i < Math.min(grid.length, 25); i++) {
    const score = grid[i].filter(c => { const n = norm(c); return n && HEADER_WORDS.some(w => n.startsWith(w) || (w.length > 4 && n.includes(w))) }).length
    if (score > bestScore) { best = i; bestScore = score }
  }
  const head = (grid[best] ?? []).map((c, i) => String(c ?? '').trim() || 'col' + i)
  const used = new Map<string, number>()
  const keys = head.map(h => { const n = (used.get(h) ?? 0) + 1; used.set(h, n); return n > 1 ? h + ' ' + n : h }) // two columns called "Rate" must not overwrite each other
  const out: Record<string, unknown>[] = []
  for (const r of grid.slice(best + 1)) {
    if (!r || r.every(c => String(c ?? '').trim() === '')) continue
    const first = String(r.find(c => String(c ?? '').trim() !== '') ?? '').trim().toLowerCase()
    if (/^(grand )?total\b|^sub ?total\b/.test(first)) continue
    const o: Record<string, unknown> = {}
    keys.forEach((k, i) => { o[k] = r[i] ?? '' })
    out.push(o)
  }
  return out
}

/** Excel stores 12% as 0.12: bring it back to 12. */
const gstPct = (v: unknown) => { const n = N(v); return n > 0 && n < 1 && n !== 0.25 ? Math.round(n * 100) : n }

export type ImportResult = { items: number; updated: number; parties: number; skipped: number }
export async function importWorkbook(file: File): Promise<ImportResult> {
  XLSX = await loadX()
  const wb = XLSX.read(await file.arrayBuffer())
  let items = 0, parties = 0, skipped = 0
  const biz = await db.business.get('biz')
  const openingLines: Line[] = []
  // importing the same sheet twice must not double the stock list
  const have = new Map((await db.items.toArray()).filter(i => !i.deleted).map(i => [(i.name + '|' + i.company).toLowerCase(), i] as const))
  const moved = new Set((await db.moves.toArray()).map(m => m.itemId)) // items that already have stock history
  let updated = 0
  const haveParty = new Set((await db.parties.toArray()).filter(p => !p.deleted).map(p => (p.name + '|' + p.phone).toLowerCase()))
  for (const name of wb.SheetNames) {
    const rows = sheetRows(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, defval: '', blankrows: false }))
    if (!rows.length) continue
    const headers = Object.keys(rows[0]).join(' ').toLowerCase()
    const isParty = /party|customer|supplier|gstin|credit/.test(name.toLowerCase() + ' ' + headers) && !/hsn|mrp/.test(headers)
    for (const row of rows) {
      const nm = S(pick(row, 'itemname', 'productname', 'partyname', 'customername', 'suppliername', 'particulars', 'description', 'name', 'party', 'customer', 'supplier', 'item', 'product'))
      if (!nm) continue
      if (isParty) {
        const t = S(pick(row, 'type')).toLowerCase()
        const p: Party = {
          id: uid('p'), updatedAt: 0, deviceId: '', name: nm,
          type: t.startsWith('s') ? 'supplier' : t.startsWith('b') ? 'both' : 'customer',
          phone: S(pick(row, 'phone', 'mobile', 'contact')), email: '', gstin: S(pick(row, 'gstin', 'gst')).toUpperCase(),
          stateCode: S(pick(row, 'statecode', 'state')).padStart(2, '0').slice(0, 2) || biz?.stateCode || '05',
          city: S(pick(row, 'city', 'town')), pincode: S(pick(row, 'pin', 'pincode', 'postal')).replace(/\D/g, '').slice(0, 6), address: S(pick(row, 'address')), dlNo: S(pick(row, 'drug', 'dl', 'licence', 'license')),
          creditDays: N(pick(row, 'creditdays', 'days')) || biz?.defaultCreditDays || 30, creditLimit: N(pick(row, 'creditlimit', 'limit')),
          priceTier: 'wholesale', openingBalance: N(pick(row, 'opening', 'balance', 'outstanding')), notes: '',
        }
        if (p.gstin.length >= 2 && /^\d\d/.test(p.gstin)) p.stateCode = p.gstin.slice(0, 2)
        if (haveParty.has((p.name + '|' + p.phone).toLowerCase())) { skipped++; continue }
        haveParty.add((p.name + '|' + p.phone).toLowerCase())
        const s = await saveRecord('parties', p)
        await postPartyOpening(s)
        parties++
      } else {
        const mrp = N(pick(row, 'mrp'))
        const batchNo = S(pick(row, 'batch'))
        const item: Item = {
          id: uid('i'), updatedAt: 0, deviceId: '', name: nm, sku: S(pick(row, 'sku', 'code')), barcode: S(pick(row, 'barcode', 'ean')),
          hsn: S(pick(row, 'hsn')).replace(/\.0+$/, ''), gstRate: gstPct(pick(row, 'gst', 'tax')), unit: S(pickIf(row, h => !/per|price|rate|cost|case|pack|carton/.test(h), 'uom', 'unit')) || 'pcs', // not "Units per case" or "Unit price"
          company: S(pick(row, 'company', 'brand', 'manufacturer', 'mfg')), category: S(pick(row, 'category', 'group')),
          mrp, purchaseRate: N(pick(row, 'purchase', 'purrate', 'pur', 'prate', 'buyrate', 'buying', 'cost', 'landing', 'ptr')), saleRate: N(pick(row, 'retail', 'saleprice', 'sellingprice')) || mrp,
          wholesaleRate: N(pick(row, 'wholesale', 'pts', 'trade')) || N(pick(row, 'rate', 'price')),
          reorderLevel: N(pick(row, 'reorder', 'minimum', 'min')), rack: S(pick(row, 'rack', 'location', 'shelf')),
          trackBatch: !!batchNo || !!biz?.features.batches,
          packSize: N(pickIf(row, h => PACK_HEAD.test(h), '')) || N(pick(row, 'packsize', 'casesize', 'cartonsize', 'perbox', 'percase')) || 0, packUnit: S(pick(row, 'packname', 'packunit')) || undefined,
        }
        // no wholesale column: price a little above what you pay (else a little under the net MRP), never at MRP, which would double-charge GST
        if (!item.wholesaleRate) item.wholesaleRate = item.purchaseRate ? Math.round(item.purchaseRate * 1.06 * 100) / 100 : Math.round(item.mrp / (1 + item.gstRate / 100) * 0.92 * 100) / 100 || item.saleRate
        if (item.packSize && item.packSize > 1 && !item.packUnit) item.packUnit = biz ? INDUSTRIES[biz.industry].packUnit : 'case'
        // an item that is already in Bahi (the starter list, or an earlier import) is refreshed from the sheet, never duplicated
        const key = (item.name + '|' + item.company).toLowerCase(), same = have.get(key)
        if (same) {
          const fresh = (n: number, old: number) => n || old
          Object.assign(item, { id: same.id, updatedAt: same.updatedAt, deviceId: same.deviceId, sku: item.sku || same.sku, barcode: item.barcode || same.barcode, hsn: item.hsn || same.hsn,
            gstRate: item.gstRate || same.gstRate, mrp: fresh(item.mrp, same.mrp), purchaseRate: fresh(item.purchaseRate, same.purchaseRate), saleRate: fresh(N(pick(row, 'retail', 'saleprice', 'sellingprice')), same.saleRate) || item.mrp,
            wholesaleRate: fresh(N(pick(row, 'wholesale', 'pts', 'trade')) || N(pick(row, 'rate', 'price')), same.wholesaleRate), packSize: item.packSize || same.packSize, packUnit: item.packUnit || same.packUnit,
            unit: pickIf(row, h => !/per|price|rate|cost|case|pack|carton/.test(h), 'uom', 'unit') ? item.unit : same.unit, category: item.category || same.category, company: item.company || same.company, reorderLevel: item.reorderLevel || same.reorderLevel, rack: item.rack || same.rack, trackBatch: same.trackBatch })
          updated++
        } else items++
        have.set(key, item)
        await saveRecord('items', item)
        if (moved.has(item.id)) continue // it already has stock: the sheet must not add the same stock again
        const q = N(pick(row, 'opening', 'qty', 'closingstock', 'currentstock', 'stock', 'quantity', 'balanceqty', 'onhand'))
        if (q) {
          const bn = item.trackBatch ? batchNo || 'OPENING' : ''
          openingLines.push(calcLine({ itemId: item.id, name: item.name, hsn: item.hsn, unit: item.unit,
            batchId: bn ? batchIdFor(item.id, bn) : '', batchNo: bn, expiry: toExpiry(pick(row, 'expiry', 'exp')), mrp,
            qty: q, free: 0, rate: item.purchaseRate, discPct: 0, gstRate: 0, taxable: 0, tax: 0, amount: 0 }, false))
        }
      }
    }
  }
  if (openingLines.length) {
    const v = await newVoucher('adjust')
    v.category = 'Opening stock'
    v.notes = `Imported from ${file.name}`
    v.lines = openingLines
    v.totals = calcTotals(openingLines, false)
    await saveVoucher(v)
  }
  return { items, updated, parties, skipped }
}

/** Items that were never bought, sold or counted: the starter list you did not use. Hidden from every list (the record stays for the sync history). */
export async function removeUnusedItems(dry = false): Promise<number> {
  const used = new Set((await db.moves.toArray()).map(m => m.itemId))
  const open = new Set((await db.orders.toArray()).flatMap(o => o.lines.map(l => l.itemId)))
  let n = 0
  for (const i of await db.items.toArray()) {
    if (i.deleted || used.has(i.id) || open.has(i.id)) continue
    if (!dry) await saveRecord('items', { ...i, deleted: 1 as const })
    n++
  }
  return n
}

// ---------- exports ----------

export async function exportEverything() {
  XLSX = await loadX()
  const [items, parties, vouchers, stock, balances, batches] = await Promise.all([
    db.items.filter(x => !x.deleted).toArray(), db.parties.filter(x => !x.deleted).toArray(), db.vouchers.orderBy('date').toArray(),
    db.stock.toArray(), db.balances.toArray(), db.batches.toArray()])
  const wb = XLSX.utils.book_new()
  const qtyOf = (id: string) => stock.filter(s => s.itemId === id).reduce((a, s) => a + s.qty, 0)
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(items.map(i => ({
    Name: i.name, Company: i.company, HSN: i.hsn, 'GST %': i.gstRate, Unit: i.unit, MRP: i.mrp, 'Purchase Rate': i.purchaseRate,
    'Retail Rate': i.saleRate, 'Wholesale Rate': i.wholesaleRate, Stock: qtyOf(i.id), 'Stock Value': r2(qtyOf(i.id) * i.purchaseRate), 'Reorder Level': i.reorderLevel,
  }))), 'Items')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(stock.filter(s => s.qty !== 0).map(s => {
    const b = batches.find(x => x.id === s.batchKey); const i = items.find(x => x.id === s.itemId)
    return { Item: i?.name, Batch: b?.batchNo ?? '', Expiry: b?.expiry ?? '', MRP: b?.mrp ?? i?.mrp, Qty: s.qty, 'Cost Rate': b?.purchaseRate ?? i?.purchaseRate }
  })), 'Batch stock')
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(parties.map(p => ({
    Name: p.name, Type: p.type, Phone: p.phone, GSTIN: p.gstin, State: stateName(p.stateCode), City: p.city, 'PIN Code': p.pincode ?? '', 'Drug Licence': p.dlNo,
    'Credit Days': p.creditDays, 'Credit Limit': p.creditLimit, Balance: balances.find(b => b.partyId === p.id)?.balance ?? 0,
  }))), 'Parties')
  const rows: Record<string, unknown>[] = []
  for (const v of vouchers) {
    if (v.lines.length) for (const l of v.lines) rows.push({ Date: fmtDate(v.date), Type: VT[v.type].label, No: v.no, Party: v.partyName, Status: v.status,
      Item: l.name, Batch: l.batchNo, Qty: l.qty, Free: l.free, Rate: l.rate, 'Disc %': l.discPct, Taxable: l.taxable, 'GST %': l.gstRate, Tax: l.tax, 'Bill Total': v.totals.total })
    else rows.push({ Date: fmtDate(v.date), Type: VT[v.type].label, No: v.no, Party: v.partyName, Status: v.status, Item: v.category, 'Bill Total': v.amount, Mode: v.mode, Ref: v.ref })
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Day book')
  download(wb, `bahi-export-${today()}.xlsx`)
}

/** GSTR-1 style workbook for the accountant: B2B, B2CL, B2CS, CDNR, HSN, Docs. */
export async function exportGstr1(from: string, to: string) {
  XLSX = await loadX()
  const biz = (await db.business.get('biz'))!
  const all = (await db.vouchers.where('date').between(from, to, true, true).toArray()).filter(v => !v.deleted && v.status === 'final')
  const sales = all.filter(v => v.type === 'sale')
  const returns = all.filter(v => v.type === 'sale_return')
  const isB2B = (v: Voucher) => !!v.partyGstin
  const pos = (v: Voucher) => `${v.placeOfSupply || biz.stateCode}-${stateName(v.placeOfSupply || biz.stateCode)}`
  const byRate = (v: Voucher) => {
    const m = new Map<number, { taxable: number; tax: number }>()
    for (const l of v.lines) { const r = m.get(l.gstRate) ?? { taxable: 0, tax: 0 }; r.taxable += l.taxable; r.tax += l.tax; m.set(l.gstRate, r) }
    return [...m.entries()]
  }
  const b2b: Record<string, unknown>[] = [], b2cl: Record<string, unknown>[] = [], b2csMap = new Map<string, { taxable: number; tax: number }>()
  for (const v of sales) {
    for (const [rate, x] of byRate(v)) {
      if (isB2B(v)) b2b.push({ 'GSTIN of Recipient': v.partyGstin, 'Receiver Name': v.partyName, 'Invoice Number': v.no, 'Invoice date': fmtDate(v.date),
        'Invoice Value': v.totals.total, 'Place Of Supply': pos(v), 'Reverse Charge': 'N', 'Invoice Type': 'Regular B2B', Rate: rate, 'Taxable Value': r2(x.taxable), 'Cess Amount': 0 })
      else if (v.interState && v.totals.total > 100000) b2cl.push({ 'Invoice Number': v.no, 'Invoice date': fmtDate(v.date), 'Invoice Value': v.totals.total,
        'Place Of Supply': pos(v), Rate: rate, 'Taxable Value': r2(x.taxable), 'Cess Amount': 0 })
      else {
        const k = `${pos(v)}|${rate}`
        const r = b2csMap.get(k) ?? { taxable: 0, tax: 0 }
        r.taxable += x.taxable; r.tax += x.tax; b2csMap.set(k, r)
      }
    }
  }
  const b2cs = [...b2csMap.entries()].map(([k, x]) => { const [p, rate] = k.split('|'); return { Type: 'OE', 'Place Of Supply': p, Rate: Number(rate), 'Taxable Value': r2(x.taxable), 'Cess Amount': 0 } })
  const cdnr = returns.filter(isB2B).flatMap(v => byRate(v).map(([rate, x]) => ({ 'GSTIN of Recipient': v.partyGstin, 'Receiver Name': v.partyName,
    'Note Number': v.no, 'Note Date': fmtDate(v.date), 'Note Type': 'C', 'Place Of Supply': pos(v), 'Note Value': v.totals.total, Rate: rate, 'Taxable Value': r2(x.taxable) })))
  const hsnMap = new Map<string, ReturnType<typeof hsnSummary>[number] & { b2b: boolean }>()
  for (const v of sales) for (const h of hsnSummary(v.lines, v.interState)) {
    const k = `${isB2B(v) ? 'B2B' : 'B2C'}|${h.hsn}|${h.rate}`
    const r = hsnMap.get(k) ?? { ...h, qty: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, b2b: isB2B(v) }
    r.qty += h.qty; r.taxable = r2(r.taxable + h.taxable); r.cgst = r2(r.cgst + h.cgst); r.sgst = r2(r.sgst + h.sgst); r.igst = r2(r.igst + h.igst)
    hsnMap.set(k, r)
  }
  const hsn = [...hsnMap.values()].map(h => ({ Section: h.b2b ? 'B2B' : 'B2C', HSN: h.hsn, UQC: 'OTH-OTHERS', 'Total Quantity': h.qty, Rate: h.rate,
    'Taxable Value': h.taxable, 'Integrated Tax': h.igst, 'Central Tax': h.cgst, 'State/UT Tax': h.sgst, 'Total Value': r2(h.taxable + h.igst + h.cgst + h.sgst) }))
  const docs = [{ 'Nature of Document': 'Invoices for outward supply', 'Total Number': sales.length,
    Cancelled: all.filter(v => v.type === 'sale' && v.status === 'cancelled').length }, { 'Nature of Document': 'Credit Note', 'Total Number': returns.length, Cancelled: 0 }]
  const wb = XLSX.utils.book_new()
  const add = (rows: Record<string, unknown>[], name: string) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Note: 'No entries' }]), name)
  add(b2b, 'b2b'); add(b2cl, 'b2cl'); add(b2cs, 'b2cs'); add(cdnr, 'cdnr'); add(hsn, 'hsn'); add(docs, 'docs')
  download(wb, `GSTR1-${biz.gstin || 'draft'}-${from}-to-${to}.xlsx`)
}

// ---------- full backup ----------

export async function backupJson() {
  const data: Record<string, unknown> = { app: 'bahi', version: 1, exportedAt: new Date().toISOString() }
  for (const t of SYNC_TABLES) data[t] = await db[t].toArray()
  data.counters = (await db.meta.toArray()).filter(m => m.key.startsWith('no:') || m.key === 'deviceCode')
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `bahi-backup-${today()}.json`
  a.click()
  URL.revokeObjectURL(a.href)
  await setMeta('lastBackup', Date.now())
}

export async function restoreJson(file: File) {
  const data = JSON.parse(await file.text())
  if (data.app !== 'bahi') throw new Error('This is not a Bahi backup file')
  await db.transaction('rw', [...SYNC_TABLES.map(t => db[t]), db.meta, db.outbox], async () => {
    for (const t of SYNC_TABLES) {
      await db[t].clear()
      await (db[t] as any).bulkPut(data[t] ?? [])
      for (const r of data[t] ?? []) await db.outbox.put({ key: t + ':' + r.id, table: t, id: r.id, at: Date.now() })
    }
    for (const m of data.counters ?? []) await db.meta.put(m)
    await db.meta.put({ key: 'onboarded', value: true })
  })
  await rebuildAll()
}

export async function lastBackupAt() {
  return getMeta<number>('lastBackup', 0)
}
