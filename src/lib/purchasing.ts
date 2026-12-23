// Buying: purchase orders, receiving goods against them, and the credits suppliers owe back.
//
// Small distributors and shops lose money at the back door: a delivery comes short or damaged, the supplier's
// invoice is paid in full anyway, and the credit is never chased. Here a purchase order says what should arrive,
// receiving records what did, and anything billed but not received becomes a claim that stays open until the
// supplier's credit shows up.
import { db, getMeta, saveRecord, setMeta, uid } from './db'
import { actor, audit, requirePerm } from './auth'
import { addDays, fmtDate, fyCode, money, qty as fq, r2, today } from './format'
import { calcLine, calcTotals } from './gst'
import { deviceCode, newVoucher, openBills, saveVoucher } from './post'
import { region } from './region'
import type { Business, Claim, ClaimReason, Item, Line, Party, PoLine, PurchaseOrder, Voucher } from './types'

export const LEAD_DEFAULT = 3 // days from order to delivery when the supplier has none set
export const openQty = (l: PoLine) => Math.max(0, r2(l.qty - l.received - (l.damaged ?? 0)))
export const poIsOpen = (po: PurchaseOrder) => !po.deleted && (po.status === 'open' || po.status === 'part')
export const poTotal = (lines: PoLine[]) => r2(lines.reduce((a, l) => a + l.qty * l.rate, 0))

async function takePoNo(date: string) {
  const fy = fyCode(date)
  const key = `no:po:${fy}`
  const n = (await getMeta<number>(key, 0)) + 1
  await setMeta(key, n)
  return `PO-${await deviceCode()}/${fy}/${String(n).padStart(4, '0')}`
}

export function newPo(party: Party, lines: PoLine[], date = today()): PurchaseOrder {
  return {
    id: uid('po'), updatedAt: 0, deviceId: '', no: '', date, partyId: party.id, partyName: party.name, expected: addDays(date, party.leadDays || LEAD_DEFAULT),
    lines, notes: '', estTotal: poTotal(lines), status: 'open', sentAt: 0, billIds: [], createdBy: actor().name,
  }
}

export async function savePo(po: PurchaseOrder) {
  requirePerm('buy', 'make purchase orders')
  const rec = { ...po, lines: po.lines.filter(l => l.qty > 0), estTotal: poTotal(po.lines) }
  if (!rec.lines.length) throw new Error('Add at least one item')
  if (rec.lines.some(l => !Number.isFinite(l.qty) || !Number.isFinite(l.rate) || l.rate < 0)) throw new Error('Check the quantities and costs')
  const isNew = !rec.no
  if (isNew) rec.no = await takePoNo(rec.date)
  const saved = await saveRecord('pos', rec)
  await audit(isNew ? 'po.create' : 'po.edit', saved.no, `${saved.partyName} · ${money(saved.estTotal)}`)
  return saved
}
export async function markPoSent(po: PurchaseOrder, at = Date.now()) { return saveRecord('pos', { ...po, sentAt: at }) }
export async function cancelPo(po: PurchaseOrder) {
  requirePerm('buy', 'cancel purchase orders')
  if (po.billIds.length) throw new Error('Goods were already received on this order. Close it instead.')
  await saveRecord('pos', { ...po, status: 'cancelled' as const })
  await audit('po.cancel', po.no, po.partyName)
}
/** Nothing more is coming on this order: stop counting the rest as on its way. */
export async function closePo(po: PurchaseOrder) {
  requirePerm('buy', 'close purchase orders')
  await saveRecord('pos', { ...po, status: 'received' as const })
  await audit('po.close', po.no, po.partyName)
}

/** The order as a message for the supplier. It opens in the owner's own mail or text app. */
export function poText(biz: Business | undefined, po: PurchaseOrder, items: Map<string, Item>): string {
  const list = po.lines.map((l, i) => {
    const it = items.get(l.itemId)
    const p = it?.packSize && it.packSize > 1 && l.qty % it.packSize === 0 ? ` (${fq(l.qty / it.packSize)} ${it.packUnit || 'case'})` : ''
    return `${i + 1}. ${l.name}${it?.sku ? ' [' + it.sku + ']' : ''}: ${fq(l.qty)} ${l.unit}${p}`
  }).join('\n')
  return `Purchase order ${po.no} from ${biz?.name ?? ''}\nDate: ${fmtDate(po.date)}   Needed by: ${fmtDate(po.expected)}\n\n${list}\n\nDeliver to: ${biz?.address ?? ''}\n${po.notes ? po.notes + '\n' : ''}Please confirm prices and the delivery date. Thank you.`
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
export function poHtml(biz: Business | undefined, po: PurchaseOrder, party: Party | undefined, items: Map<string, Item>): string {
  const rows = po.lines.map((l, i) => {
    const it = items.get(l.itemId)
    return `<tr><td>${i + 1}</td><td>${esc(l.name)}<br><span class="muted">${esc([it?.sku, it?.company].filter(Boolean).join(' · '))}</span></td><td class="r">${esc(fq(l.qty))} ${esc(l.unit)}</td><td class="r">${esc(money(l.rate))}</td><td class="r">${esc(money(l.qty * l.rate))}</td></tr>`
  }).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(po.no)}</title><style>
    body{font:13px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#111;margin:28px} h1{font-size:20px;margin:0;letter-spacing:.04em}
    .top{display:flex;justify-content:space-between;gap:24px;margin-bottom:18px} .muted{color:#555;font-size:12px} .two{display:flex;gap:40px;margin-bottom:6px}
    table{width:100%;border-collapse:collapse;margin-top:12px} th,td{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left;vertical-align:top}
    th{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#555} .r{text-align:right} .total{text-align:right;font-size:16px;margin-top:12px}
    @media print{body{margin:10mm}}</style></head><body>
    <div class="top"><div><h1>PURCHASE ORDER</h1><div class="muted">${esc(po.no)} · ${esc(fmtDate(po.date))}</div></div>
      <div style="text-align:right"><b>${esc(biz?.name ?? '')}</b><br><span class="muted">${esc(biz?.address ?? '')}<br>${esc([biz?.phone, biz?.email].filter(Boolean).join(' · '))}</span></div></div>
    <div class="two"><div><span class="muted">To</span><br><b>${esc(po.partyName)}</b><br><span class="muted">${esc(party?.address ?? '')}</span></div>
      <div><span class="muted">Needed by</span><br><b>${esc(fmtDate(po.expected))}</b></div><div><span class="muted">Deliver to</span><br>${esc(biz?.address ?? '')}</div></div>
    <table><thead><tr><th>#</th><th>Item</th><th class="r">Quantity</th><th class="r">Cost</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="total">Order total (before tax): <b>${esc(money(po.estTotal))}</b></div>
    ${po.notes ? `<p>${esc(po.notes)}</p>` : ''}<p class="muted">Please confirm prices and the delivery date. Tell us before shipping if anything is short or substituted.</p>
    </body></html>`
}

// ---------- receiving ----------
export type GotLine = { itemId: string; good: number; damaged: number; rate: number; batchNo: string; expiry: string }
export type ReceiveInfo = { date: string; billNo: string; billedFull: boolean; photo: string; note: string }

/** What a claim line is worth: the quantity at the cost on the supplier's invoice. */
const claimAmount = (lines: Claim['lines']) => r2(lines.reduce((a, l) => a + l.qty * l.rate, 0))

function claimRec(party: { id: string; name: string }, reason: ClaimReason, lines: Claim['lines'], o: { date: string; billId?: string; billNo?: string; poId?: string; note?: string; photo?: string }): Claim {
  return {
    id: uid('cl'), updatedAt: 0, deviceId: '', date: o.date, partyId: party.id, partyName: party.name, billId: o.billId ?? '', billNo: o.billNo ?? '', poId: o.poId ?? '', reason, lines,
    amount: claimAmount(lines), note: o.note ?? '', photo: o.photo ?? '', status: 'open', closedAt: 0, closeNote: '', by: actor().name,
  }
}

/**
 * Receive goods against a purchase order. Only what arrived in good condition goes into stock and onto the purchase
 * entry. Damaged goods always become a claim. Goods that did not arrive become a claim when the supplier billed for
 * them (billedFull); otherwise they stay open on the order as still to come.
 */
export async function receivePo(po: PurchaseOrder, got: GotLine[], info: ReceiveInfo): Promise<{ bill?: Voucher; claims: Claim[]; po: PurchaseOrder }> {
  requirePerm('buy', 'receive goods')
  const cur = await db.pos.get(po.id)
  if (!cur || !poIsOpen(cur)) throw new Error('This purchase order is already closed')
  const party = await db.parties.get(cur.partyId)
  const biz = await db.business.get('biz')
  const us = region().freeRate
  const byItem = new Map(got.map(g => [g.itemId, g]))
  const lines: Line[] = []
  for (const g of got) {
    if (![g.good, g.damaged, g.rate].every(Number.isFinite) || g.good < 0 || g.damaged < 0 || g.rate < 0) throw new Error('Check the quantities and costs')
    if (g.good <= 0) continue
    const it = await db.items.get(g.itemId)
    if (!it) continue
    if (it.trackBatch && biz?.features.batches && !g.batchNo.trim()) throw new Error(`Enter the batch no. for ${it.name}`)
    if (it.trackBatch && biz?.features.expiry && !g.expiry) throw new Error(`Enter the expiry date for ${it.name}`)
    // goods bought for resale carry no US sales tax; elsewhere the item's own rate applies
    lines.push(calcLine({ itemId: it.id, name: it.name, hsn: it.hsn, unit: it.unit, batchId: '', batchNo: g.batchNo.trim(), expiry: g.expiry, mrp: it.mrp, qty: g.good, free: 0, rate: g.rate, discPct: 0,
      gstRate: us ? 0 : it.gstRate, taxable: 0, tax: 0, amount: 0 }, false))
  }
  let bill: Voucher | undefined
  if (lines.length) {
    const v = await newVoucher('purchase')
    const inter = !!party?.stateCode && !!biz && party.stateCode !== biz.stateCode
    Object.assign(v, { date: info.date, partyId: cur.partyId, partyName: cur.partyName, partyGstin: party?.gstin ?? '', interState: inter, placeOfSupply: party?.stateCode || biz?.stateCode || '',
      ref: info.billNo.trim(), notes: [`Received against ${cur.no}`, info.note.trim()].filter(Boolean).join(' · '), lines, totals: calcTotals(lines, inter) })
    bill = await saveVoucher(v)
  }
  const ref = { date: info.date, billId: bill?.id, billNo: bill?.no ?? info.billNo.trim(), poId: cur.id, photo: info.photo }
  const claims: Claim[] = []
  const damaged = cur.lines.filter(l => (byItem.get(l.itemId)?.damaged ?? 0) > 0).map(l => ({ itemId: l.itemId, name: l.name, unit: l.unit, qty: byItem.get(l.itemId)!.damaged, rate: byItem.get(l.itemId)!.rate }))
  if (damaged.length) claims.push(claimRec({ id: cur.partyId, name: cur.partyName }, 'damaged', damaged, { ...ref, note: info.note.trim() }))
  const newLines = cur.lines.map(l => { const g = byItem.get(l.itemId); return { ...l, received: r2(l.received + (g?.good ?? 0)), ...(g?.damaged ? { damaged: r2((l.damaged ?? 0) + g.damaged) } : {}) } })
  const missing = cur.lines.map(l => { const g = byItem.get(l.itemId); return { itemId: l.itemId, name: l.name, unit: l.unit, qty: r2(openQty(l) - (g?.good ?? 0) - (g?.damaged ?? 0)), rate: g?.rate ?? l.rate } }).filter(l => l.qty > 0)
  if (info.billedFull && missing.length) claims.push(claimRec({ id: cur.partyId, name: cur.partyName }, 'short', missing, { ...ref, note: 'Billed for the full order, but these did not arrive' }))
  for (const c of claims) await saveRecord('claims', c)
  // billed in full: the supplier treats the order as complete, so nothing more is expected and the gap is a claim
  const done = info.billedFull || newLines.every(l => openQty(l) <= 0)
  const saved = await saveRecord('pos', { ...cur, lines: newLines, status: done ? 'received' as const : 'part' as const, billIds: bill ? [...cur.billIds, bill.id] : cur.billIds })
  await audit('po.receive', cur.no, `${bill ? bill.no : 'nothing accepted'}${claims.length ? ` · ${claims.length} claim${claims.length > 1 ? 's' : ''} ${money(claims.reduce((a, c) => a + c.amount, 0))}` : ''}`)
  return { bill, claims, po: saved }
}

// ---------- credits owed by suppliers ----------
export const CLAIM_REASONS: [ClaimReason, string][] = [['short', 'Billed but not delivered'], ['damaged', 'Damaged'], ['wrong', 'Wrong item sent'], ['dated', 'Expired or short-dated'], ['other', 'Other']]
export const claimReason = (r: ClaimReason) => CLAIM_REASONS.find(x => x[0] === r)?.[1] ?? r

/** Log a problem with a purchase that was already entered: pick the lines and how many were wrong. */
export async function addClaim(bill: Voucher, reason: ClaimReason, lines: Claim['lines'], note: string, photo = '') {
  requirePerm('buy', 'log a supplier claim')
  const good = lines.filter(l => l.qty > 0)
  if (!good.length) throw new Error('Enter how many were wrong')
  const c = claimRec({ id: bill.partyId, name: bill.partyName }, reason, good, { date: today(), billId: bill.id, billNo: bill.ref || bill.no, note, photo })
  await saveRecord('claims', c)
  await audit('claim.open', c.partyName, `${claimReason(reason)} · ${money(c.amount)}`)
  return c
}
/** The supplier's credit arrived, or the claim is given up. */
export async function settleClaim(c: Claim, status: 'credited' | 'dropped', note: string) {
  requirePerm('buy', 'close a supplier claim')
  await saveRecord('claims', { ...c, status, closedAt: Date.now(), closeNote: note.trim() })
  await audit('claim.' + status, c.partyName, `${money(c.amount)}${note ? ' · ' + note : ''}`)
}

/** The claim as a message asking the supplier for a credit. */
export function claimText(bizName: string, c: Claim): string {
  const list = c.lines.map(l => `- ${l.name}: ${fq(l.qty)} ${l.unit} at ${money(l.rate)}`).join('\n')
  return `Credit request from ${bizName}\n${c.billNo ? 'Your invoice: ' + c.billNo + '\n' : ''}Received: ${fmtDate(c.date)}\nProblem: ${claimReason(c.reason)}\n${list}\nCredit due: ${money(c.amount)}\n${c.note ? c.note + '\n' : ''}Please send a credit memo for this amount. Thank you.`
}

/** Supplier bills that fall due in the next `days`: what a new order has to fit beside. */
export async function payablesDue(parties: Party[], days = 14): Promise<{ soon: number; overdue: number; total: number }> {
  const out = { soon: 0, overdue: 0, total: 0 }
  const limit = addDays(today(), days)
  for (const p of parties) {
    if (p.type === 'customer') continue
    const entries = await db.entries.where('partyId').equals(p.id).toArray()
    if (entries.reduce((a, e) => a + e.amount, 0) >= -0.5) continue // we do not owe them
    for (const b of openBills(entries, p.creditDays).bills) {
      const owe = Math.abs(b.open)
      out.total += owe
      if (b.overdueDays > 0) out.overdue += owe
      else if (b.due <= limit) out.soon += owe
    }
  }
  return { soon: r2(out.soon), overdue: r2(out.overdue), total: r2(out.total) }
}
