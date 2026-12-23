// Deliveries: what happened at the customer's door.
//
// Disputes start where there is no record: the customer says two cases never came, the driver says they did, and the
// office gives a credit weeks later to keep the account. Here the driver records what was handed over line by line,
// the customer signs on the phone, and anything short, damaged or refused becomes a credit memo the same day.
import { db, saveRecord, uid } from './db'
import { actor, audit, can, requirePerm } from './auth'
import { addDays, fmtDate, money, qty as fq, r2, today } from './format'
import { calcLine, calcTotals } from './gst'
import { where } from './orders'
import { newVoucher, saveVoucher } from './post'
import type { Business, Delivery, DeliveryLine, DeliveryReason, Line, Party, PayMode, Voucher } from './types'

export const DELIVERY_REASONS: [Exclude<DeliveryReason, ''>, string][] = [['short', 'Not on the truck'], ['damaged', 'Damaged'], ['refused', 'Customer refused it'], ['wrong', 'Wrong item']]
export const reasonText = (r: DeliveryReason) => DELIVERY_REASONS.find(x => x[0] === r)?.[1] ?? ''
const units = (l: Line) => (l.qty || 0) + (l.free || 0)

/** The goods lines of an invoice as a delivery checklist, everything delivered until the driver says otherwise. */
export const linesFor = (v: Voucher): DeliveryLine[] =>
  v.lines.filter(l => !l.svc).map(l => ({ itemId: l.itemId, name: l.name, unit: l.unit, qty: units(l), delivered: units(l), reason: '' as DeliveryReason }))
export const shortOf = (d: Pick<Delivery, 'lines'>) => d.lines.filter(l => l.delivered < l.qty)

export type Stop = { v: Voucher; d?: Delivery; party?: Party; seq: number }
/** Wholesale invoices from the last `days` days, in route order, each with its delivery record if there is one. */
export async function stops(days = 7): Promise<Stop[]> {
  const from = addDays(today(), -days)
  const sales = (await db.vouchers.where('date').aboveOrEqual(from).toArray())
    .filter(v => v.type === 'sale' && v.status === 'final' && !v.deleted && v.channel === 'b2b' && v.partyId && v.lines.some(l => !l.svc))
  const done = new Map((await db.deliveries.toArray()).filter(d => !d.deleted).map(d => [d.voucherId, d]))
  const seq = new Map<string, number>()
  ;(await db.routes.toArray()).filter(r => !r.deleted).forEach((r, ri) => r.partyIds.forEach((id, i) => { if (!seq.has(id)) seq.set(id, ri * 1000 + i) }))
  const parties = new Map((await db.parties.toArray()).map(p => [p.id, p]))
  return sales.map(v => ({ v, d: done.get(v.id), party: parties.get(v.partyId), seq: seq.get(v.partyId) ?? 99999 }))
    .sort((a, b) => a.seq - b.seq || a.v.partyName.localeCompare(b.v.partyName) || a.v.no.localeCompare(b.v.no))
}

/** The credit memo for what was not handed over, priced exactly as it was invoiced. */
async function makeCredit(v: Voucher, d: Delivery): Promise<Voucher | undefined> {
  const goods = v.lines.filter(l => !l.svc)
  const lines: Line[] = []
  d.lines.forEach((dl, i) => {
    const src = goods[i]
    const miss = r2(dl.qty - dl.delivered)
    if (!src || miss <= 0) return
    const billed = Math.min(miss, src.qty)
    lines.push(calcLine({ ...src, qty: billed, free: r2(miss - billed) }, v.taxInclusive))
  })
  if (!lines.length) return undefined
  const cn = await newVoucher('sale_return')
  Object.assign(cn, {
    partyId: v.partyId, partyName: v.partyName, partyGstin: v.partyGstin, taxExempt: v.taxExempt, exempt: v.exempt, shipTo: v.shipTo, channel: v.channel,
    interState: v.interState, placeOfSupply: v.placeOfSupply, taxInclusive: v.taxInclusive, lines, totals: calcTotals(lines, v.interState), ref: v.no,
    notes: `Not delivered on ${v.no}: ` + shortOf(d).map(l => `${fq(l.qty - l.delivered)} ${l.unit} ${l.name} (${reasonText(l.reason).toLowerCase() || 'short'})`).join(', '),
  })
  return saveVoucher(cn)
}

/** Damaged goods came back on the truck: the credit memo put them back on the books, this takes them out again. */
async function writeOff(v: Voucher, d: Delivery): Promise<boolean> {
  const goods = v.lines.filter(l => !l.svc)
  const lines: Line[] = []
  d.lines.forEach((dl, i) => {
    const src = goods[i]
    if (!src || dl.reason !== 'damaged' || dl.delivered >= dl.qty) return
    lines.push(calcLine({ ...src, qty: -r2(dl.qty - dl.delivered), free: 0, discPct: 0, gstRate: 0, listRate: 0 }, false))
  })
  if (!lines.length) return true
  if (!can('stock_adjust')) return false
  const adj = await newVoucher('adjust')
  Object.assign(adj, { category: 'Damaged on delivery', notes: `${d.partyName} · ${v.no}`, lines, totals: calcTotals(lines, false) })
  await saveVoucher(adj)
  return true
}

export type StopInput = { lines: DeliveryLine[]; receivedBy: string; sign: string; photo: string; note: string; collected: number; mode: PayMode; ref: string; pickup?: boolean }

/**
 * Record a delivery. Makes the credit memo for anything not handed over (when this person may bill), writes damaged
 * goods out of stock, and records a payment taken at the door.
 */
export async function completeDelivery(v: Voucher, input: StopInput): Promise<{ d: Delivery; credit?: Voucher; receipt?: Voucher }> {
  if (!can('orders') && !can('sell')) throw new Error('You cannot record deliveries')
  if ((await db.deliveries.where('voucherId').equals(v.id).filter(x => !x.deleted).count()) > 0) throw new Error('This invoice already has a delivery record')
  for (const l of input.lines) {
    if (!Number.isFinite(l.delivered) || l.delivered < 0 || l.delivered > l.qty) throw new Error(l.name + ': check the quantity handed over')
    if (l.delivered < l.qty && !l.reason) throw new Error(l.name + ': say why it was not delivered')
  }
  if (!Number.isFinite(input.collected) || input.collected < 0) throw new Error('Check the amount collected')
  const none = input.lines.every(l => l.delivered <= 0), all = input.lines.every(l => l.delivered >= l.qty)
  const who = actor()
  let d: Delivery = {
    id: uid('dl'), updatedAt: 0, deviceId: '', voucherId: v.id, voucherNo: v.no, date: today(), partyId: v.partyId, partyName: v.partyName, driverId: who.id, driverName: who.name,
    status: input.pickup ? 'pickup' : none ? 'failed' : all ? 'delivered' : 'partial',
    lines: input.lines.map(l => ({ ...l, reason: l.delivered < l.qty ? l.reason : '' })), receivedBy: input.receivedBy.trim(), sign: input.sign, photo: input.photo, at: Date.now(),
    geo: await where(), note: input.note.trim(), creditId: '', creditNo: '', collected: 0,
  }
  d = await saveRecord('deliveries', d)
  let credit: Voucher | undefined, receipt: Voucher | undefined
  if (shortOf(d).length && can('sell')) ({ d, credit } = await creditForDelivery(d, v))
  else if (d.lines.some(l => l.reason === 'damaged' && l.delivered < l.qty)) d = await saveRecord('deliveries', { ...d, writeOff: 'pending' as const })
  if (input.collected > 0 && can('money_in')) {
    const r = await newVoucher('receipt')
    Object.assign(r, { partyId: v.partyId, partyName: v.partyName, amount: r2(input.collected), mode: input.mode, ref: input.ref.trim(), notes: `Collected on delivery of ${v.no}` })
    receipt = await saveVoucher(r)
    d = await saveRecord('deliveries', { ...d, collected: r2(input.collected) })
  }
  await audit('delivery.done', v.no, `${d.partyName} · ${d.status}${credit ? ' · credit ' + credit.no + ' ' + money(credit.totals.total) : ''}${receipt ? ' · collected ' + money(receipt.amount) : ''}`)
  return { d, credit, receipt }
}

/** The office's one tap when the driver could not make the credit memo. */
export async function creditForDelivery(d: Delivery, inv?: Voucher): Promise<{ d: Delivery; credit?: Voucher }> {
  requirePerm('sell', 'make a credit memo')
  const v = inv ?? (await db.vouchers.get(d.voucherId))
  if (!v) throw new Error('The invoice for this delivery is missing')
  if (d.creditId) return { d }
  const credit = await makeCredit(v, d)
  const damaged = d.lines.some(l => l.reason === 'damaged' && l.delivered < l.qty)
  const saved = await saveRecord('deliveries', { ...d, creditId: credit?.id ?? '', creditNo: credit?.no ?? '', writeOff: damaged ? ((await writeOff(v, d)) ? 'done' as const : 'pending' as const) : d.writeOff })
  return { d: saved, credit }
}

/** Take damaged goods that came back out of stock, once someone who may adjust stock is at the screen. */
export async function writeOffDelivery(d: Delivery): Promise<Delivery> {
  requirePerm('stock_adjust', 'write off damaged goods')
  const v = await db.vouchers.get(d.voucherId)
  if (!v || d.writeOff !== 'pending' || !d.creditId) return d
  await writeOff(v, d)
  return saveRecord('deliveries', { ...d, writeOff: 'done' as const })
}

export type RunSummary = { stops: number; delivered: number; problems: number; failed: number; credits: number; collected: number }
export async function runSummary(date = today()): Promise<RunSummary> {
  const ds = (await db.deliveries.where('date').equals(date).toArray()).filter(d => !d.deleted && d.status !== 'pickup')
  let credits = 0
  for (const d of ds) if (d.creditId) credits += (await db.vouchers.get(d.creditId))?.totals.total ?? 0
  return { stops: ds.length, delivered: ds.filter(d => d.status === 'delivered').length, problems: ds.filter(d => d.status === 'partial').length, failed: ds.filter(d => d.status === 'failed').length,
    credits: r2(credits), collected: r2(ds.reduce((a, d) => a + d.collected, 0)) }
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
/** Proof of delivery, to print or save as a PDF when a customer disputes an invoice. */
export function podHtml(biz: Business | undefined, d: Delivery): string {
  const rows = d.lines.map(l => `<tr><td>${esc(l.name)}</td><td class="r">${esc(fq(l.qty))} ${esc(l.unit)}</td><td class="r">${esc(fq(l.delivered))}</td><td>${l.delivered < l.qty ? esc(`${fq(l.qty - l.delivered)} ${reasonText(l.reason).toLowerCase()}`) : ''}</td></tr>`).join('')
  const when = new Date(d.at)
  return `<!doctype html><html><head><meta charset="utf-8"><title>Proof of delivery ${esc(d.voucherNo)}</title><style>
    body{font:13px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#111;margin:28px} h1{font-size:19px;margin:0;letter-spacing:.03em}
    .top{display:flex;justify-content:space-between;gap:24px;margin-bottom:16px} .muted{color:#555;font-size:12px}
    table{width:100%;border-collapse:collapse;margin:12px 0} th,td{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left} th{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#555} .r{text-align:right}
    .sig{display:flex;gap:28px;align-items:flex-end;margin-top:18px} .sig img{max-height:110px;max-width:320px;border-bottom:1px solid #111} .photo{max-width:320px;max-height:240px;margin-top:14px;border:1px solid #ddd}
    @media print{body{margin:10mm}}</style></head><body>
    <div class="top"><div><h1>PROOF OF DELIVERY</h1><div class="muted">Invoice ${esc(d.voucherNo)}</div></div>
      <div style="text-align:right"><b>${esc(biz?.name ?? '')}</b><br><span class="muted">${esc(biz?.address ?? '')}</span></div></div>
    <p><b>${esc(d.partyName)}</b><br><span class="muted">Delivered ${esc(fmtDate(d.date))} at ${esc(when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))} by ${esc(d.driverName)}${d.geo ? ` · location ${d.geo.lat}, ${d.geo.lng}` : ''}</span></p>
    <table><thead><tr><th>Item</th><th class="r">Invoiced</th><th class="r">Handed over</th><th>Not delivered</th></tr></thead><tbody>${rows}</tbody></table>
    ${d.creditNo ? `<p>Credit memo ${esc(d.creditNo)} was issued for what was not delivered.</p>` : ''}${d.collected ? `<p>Payment collected at the door: ${esc(money(d.collected))}</p>` : ''}${d.note ? `<p>Note: ${esc(d.note)}</p>` : ''}
    <div class="sig"><div>${d.sign ? `<img src="${esc(d.sign)}" alt="Signature">` : '<span class="muted">No signature taken</span>'}<br><span class="muted">Received by ${esc(d.receivedBy || 'not named')}</span></div></div>
    ${d.photo ? `<img class="photo" src="${esc(d.photo)}" alt="Photo at delivery">` : ''}
    </body></html>`
}
