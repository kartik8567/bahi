import { db } from './db'
import { addDays, amountInWords, fmtDate, fmtExpiry, money, qty, stateName } from './format'
import { hsnSummary, rateSummary } from './gst'
import { payModeLabel, region, taxRows, waNumber } from './region'
import { CERT_TEXT, certStatus, earlyPayText, exemptKindLabel, termsText } from './ustax'
import { VT } from './post'
import type { Voucher } from './types'

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

const TITLE: Record<string, string> = {
  sale: 'TAX INVOICE', purchase: 'PURCHASE BILL', sale_return: 'CREDIT NOTE', purchase_return: 'DEBIT NOTE',
  receipt: 'RECEIPT', payment: 'PAYMENT VOUCHER', expense: 'EXPENSE VOUCHER', adjust: 'STOCK ADJUSTMENT',
}

const US_TITLE: Record<string, string> = {
  sale: 'INVOICE', purchase: 'PURCHASE RECORD', sale_return: 'CREDIT MEMO', purchase_return: 'VENDOR CREDIT',
  receipt: 'PAYMENT RECEIPT', payment: 'PAYMENT RECORD', expense: 'EXPENSE', adjust: 'INVENTORY ADJUSTMENT',
}

export async function invoiceHtml(v: Voucher): Promise<string> {
  const biz = (await db.business.get('biz'))!
  const party = v.partyId ? await db.parties.get(v.partyId) : undefined
  const f = biz.features
  const trade = v.lines.length > 0
  const R = region(), IN = R.indiaDocs, US = R.freeRate
  const title = US ? US_TITLE[v.type] : v.type === 'sale' && !v.partyGstin ? (v.channel === 'b2c' ? 'TAX INVOICE (B2C)' : 'TAX INVOICE') : TITLE[v.type]
  const hsn = trade && IN ? hsnSummary(v.lines, v.interState) : []
  const byRate = trade && !IN ? rateSummary(v.lines) : []
  const rows = v.lines.map((l, i) => `<tr>
    <td>${i + 1}</td><td class="l">${esc(l.name)}</td>${IN ? `<td>${esc(l.hsn)}</td>` : ''}
    ${f.batches ? `<td>${esc(l.batchNo)}</td>` : ''}${f.expiry ? `<td>${fmtExpiry(l.expiry)}</td>` : ''}
    ${f.mrp ? `<td class="r">${l.mrp ? l.mrp.toFixed(2) : ''}</td>` : ''}
    <td class="r">${qty(l.qty)} ${esc(l.unit)}</td>${f.freeQty ? `<td class="r">${l.free ? qty(l.free) : ''}</td>` : ''}
    <td class="r">${l.rate.toFixed(2)}</td><td class="r">${l.discPct ? l.discPct + '%' : ''}</td>
    <td class="r">${US && !l.gstRate ? (l.listRate ? 'exempt' : '') : l.gstRate + '%'}</td>${US ? '' : `<td class="r">${l.taxable.toFixed(2)}</td>`}<td class="r">${(US && !v.taxInclusive ? l.taxable : l.amount).toFixed(2)}</td></tr>`).join('')
  const t = v.totals
  const total = trade ? t.total : v.amount
  const irn = v.einv?.irn && v.einv.status === 'active' ? v.einv : undefined
  let qr = ''
  if (irn?.signedQr) {
    try { qr = await (await import('qrcode')).toDataURL(irn.signedQr, { errorCorrectionLevel: 'L', margin: 0, width: 170 }) } catch { qr = '' }
  }
  const eDocs = irn || v.ewb?.no ? `<div class="row edocs" style="border-bottom:1px solid #333"><div>
      ${irn ? `<div><b>IRN:</b> <span class="mono">${esc(irn.irn)}</span></div><div><b>Ack No:</b> ${esc(irn.ackNo)} · <b>Ack Date:</b> ${esc(irn.ackDt)}</div>` : ''}
      ${v.ewb?.no ? `<div><b>E-way bill:</b> ${esc(v.ewb.no)} · ${fmtDate(v.ewb.date)} · valid up to ${fmtDate(v.ewb.validUpto)}${v.ewb.vehicleNo ? ' · Vehicle ' + esc(v.ewb.vehicleNo) : ''}${v.ewb.transporterName ? ' · ' + esc(v.ewb.transporterName) : ''}</div>` : ''}
    </div>${qr ? `<div style="flex:0 0 auto;text-align:center"><img src="${qr}" width="110" height="110" alt="e-invoice QR"><div class="muted" style="font-size:9px">Signed QR (IRP)</div></div>` : ''}</div>` : ''
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(v.no)}</title><style>
  @page { size: ${US ? 'Letter' : 'A4'}; margin: 10mm }
  * { box-sizing: border-box } body { font: 11px/1.35 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: #111; margin: 0 }
  .box { border: 1px solid #333 } .row { display: flex } .row > div { flex: 1; padding: 6px 8px }
  .row > div + div { border-left: 1px solid #333 } h1 { font-size: 18px; margin: 0 } .muted { color: #444 }
  .title { text-align: center; font-weight: 700; letter-spacing: .08em; padding: 4px; border-bottom: 1px solid #333 }
  table { width: 100%; border-collapse: collapse } th, td { border: 1px solid #333; padding: 3px 4px; text-align: center; vertical-align: top }
  th { background: #f0f0f0; font-weight: 600 } .l { text-align: left } .r { text-align: right; font-variant-numeric: tabular-nums }
  .tot td { border: none; padding: 2px 6px } .grand { font-size: 14px; font-weight: 700 } .sign { height: 60px }
  .mono { font-family: ui-monospace, Consolas, monospace; font-size: 10px; word-break: break-all } .edocs > div { padding: 6px 8px }
  </style></head><body><div class="box">
  <div class="title">${title}${v.einv?.status === 'cancelled' ? ' — IRN CANCELLED' : ''}</div>
  ${eDocs}
  <div class="row" style="border-bottom:1px solid #333">
    <div><h1>${esc(biz.name)}</h1><div class="muted">${esc(biz.address)}</div>
      <div>Phone: ${esc(biz.phone)}${biz.email ? ' · ' + esc(biz.email) : ''}</div>
      ${biz.gstin ? `<div><b>${esc(R.taxIdLabel)}:</b> ${esc(biz.gstin)}${IN ? ` · State: ${esc(stateName(biz.stateCode))} (${biz.stateCode})` : ''}</div>` : ''}
      ${f.drugLicence && biz.dlNo ? `<div><b>D.L. No:</b> ${esc(biz.dlNo)}</div>` : ''}</div>
    <div style="flex:.7"><div><b>${US ? (v.type === 'sale' ? 'Invoice' : esc(VT[v.type].label)) : VT[v.type].label} No:</b> ${esc(v.no)}</div><div><b>Date:</b> ${fmtDate(v.date)}</div>
      ${US && v.po ? `<div><b>Customer PO:</b> ${esc(v.po)}</div>` : ''}
      ${US && trade && v.type === 'sale' && party ? `<div><b>Terms:</b> ${esc(termsText(party.creditDays, party))}</div>` : ''}
      ${trade && v.type === 'sale' && party ? `<div><b>Due date:</b> ${fmtDate(addDays(v.date, party.creditDays))}</div>` : ''}
      ${trade && IN ? `<div><b>Place of supply:</b> ${esc(stateName(v.placeOfSupply || biz.stateCode))} (${v.placeOfSupply || biz.stateCode})</div><div><b>Reverse charge:</b> No</div>` : ''}
      ${v.ref ? `<div><b>Ref:</b> ${esc(v.ref)}</div>` : ''}</div>
  </div>
  <div class="row" style="border-bottom:1px solid #333"><div>
    <div class="muted">${v.type === 'purchase' || v.type === 'purchase_return' || v.type === 'payment' ? (US ? 'Vendor' : 'Supplier') : US ? 'Bill to' : 'Billed to'}</div>
    <b>${esc(v.partyName || (v.type === 'expense' ? v.category : 'Walk-in customer'))}</b>
    ${party ? `<div>${esc(party.address)}${party.city && !party.address.toLowerCase().includes(party.city.toLowerCase()) ? ', ' + esc(party.city) : ''}</div><div>Phone: ${esc(party.phone)}</div>
      ${party.gstin ? `<div><b>${esc(R.taxIdLabel)}:</b> ${esc(party.gstin)}</div>` : IN ? `<div>State: ${esc(stateName(party.stateCode))} (${party.stateCode})</div>` : ''}
      ${party.taxExempt && !US ? '<div><b>Tax-exempt customer (resale)</b></div>' : ''}
      ${f.drugLicence && party.dlNo ? `<div><b>D.L. No:</b> ${esc(party.dlNo)}</div>` : ''}` : ''}
  </div>${US && v.type === 'sale' && (v.shipTo || party?.shipTo) ? `<div><div class="muted">Ship to</div><div>${esc(v.shipTo || party?.shipTo)}</div></div>` : ''}</div>
  ${trade ? `<table><thead><tr><th>#</th><th class="l">Item</th>${IN ? '<th>HSN</th>' : ''}${f.batches ? `<th>${US ? 'Lot' : 'Batch'}</th>` : ''}${f.expiry ? `<th>${US ? 'Best by' : 'Exp'}</th>` : ''}
    ${f.mrp ? '<th>MRP</th>' : ''}<th>Qty</th>${f.freeQty ? '<th>Free</th>' : ''}<th>Rate</th><th>Disc</th><th>${US ? 'Tax' : esc(R.taxName)}</th>${US ? '' : `<th>${IN ? 'Taxable' : 'Net'}</th>`}<th>Amount</th></tr></thead>
    <tbody>${rows}</tbody></table>
  <div class="row" style="border-top:1px solid #333">
    <div>${IN ? `<table><thead><tr><th>HSN</th><th>Taxable</th>${v.interState ? '<th>IGST</th>' : '<th>CGST</th><th>SGST</th>'}</tr></thead><tbody>
      ${hsn.map(h => `<tr><td>${esc(h.hsn)} @${h.rate}%</td><td class="r">${h.taxable.toFixed(2)}</td>${v.interState ? `<td class="r">${h.igst.toFixed(2)}</td>` : `<td class="r">${h.cgst.toFixed(2)}</td><td class="r">${h.sgst.toFixed(2)}</td>`}</tr>`).join('')}
    </tbody></table>` : `<table><thead><tr><th>${esc(R.taxName)} rate</th><th>Net</th><th>${esc(R.taxName)}</th></tr></thead><tbody>
      ${byRate.map(r => `<tr><td>${r.rate}%</td><td class="r">${r.taxable.toFixed(2)}</td><td class="r">${r.tax.toFixed(2)}</td></tr>`).join('')}
    </tbody></table>`}
    ${IN ? `<p><b>${esc(amountInWords(total))}</b></p>` : ''}
    ${US && v.exempt ? `<p><b>Sales tax exempt:</b> ${esc(exemptKindLabel(v.exempt.kind))}${v.exempt.cert ? `, certificate ${esc(v.exempt.cert)}${v.exempt.state ? ' (' + esc(v.exempt.state) + ')' : ''}` : ''}</p>${party && certStatus(party, v.date) !== 'ok' ? `<p class="muted">${esc(CERT_TEXT[certStatus(party, v.date)])}</p>` : ''}` : ''}
    ${US && v.type === 'sale' && party && earlyPayText(party, v.date, fmtDate) ? `<p><b>${esc(earlyPayText(party, v.date, fmtDate))}</b></p>` : ''}
    ${biz.bankDetails && v.type === 'sale' ? `<div class="muted">${US ? 'Pay by' : 'Bank'}: ${esc(biz.bankDetails)}</div>` : ''}</div>
    <div style="flex:.6"><table class="tot">
      ${t.discount || IN ? `<tr><td>Gross</td><td class="r">${money(t.gross)}</td></tr>` : ''}
      ${t.discount ? `<tr><td>Discount</td><td class="r">-${money(t.discount)}</td></tr>` : ''}
      <tr><td>${IN ? 'Taxable value' : US ? 'Subtotal' : 'Net total'}</td><td class="r">${money(t.taxable)}</td></tr>
      ${taxRows(t, v.interState).map(r => `<tr><td>${esc(r.label)}</td><td class="r">${money(r.amount)}</td></tr>`).join('')}
      ${R.roundToUnit ? `<tr><td>Round off</td><td class="r">${t.roundOff.toFixed(2)}</td></tr>` : ''}
      <tr class="grand"><td>Total</td><td class="r">${money(t.total)}</td></tr>
      ${v.paid ? `<tr><td>Paid (${esc(US ? payModeLabel(v.mode) : v.mode)})</td><td class="r">${money(v.paid)}</td></tr><tr><td>Balance</td><td class="r">${money(t.total - v.paid)}</td></tr>` : ''}
    </table></div></div>`
    : `<div style="padding:12px 8px"><p>Amount: <b class="grand">${money(v.amount)}</b> by ${esc(v.mode)}${v.ref ? ' · ' + esc(v.ref) : ''}${v.chequeDate ? ' · cheque date ' + fmtDate(v.chequeDate) : ''}</p>
      ${IN ? `<p><b>${esc(amountInWords(v.amount))}</b></p>` : ''}${v.notes ? `<p>${esc(v.notes)}</p>` : ''}</div>`}
  <div class="row" style="border-top:1px solid #333"><div class="muted">${esc(US && v.type !== 'sale' && v.type !== 'sale_return' ? '' : biz.terms)}</div>
    ${US ? (v.type === 'sale' || v.type === 'sale_return' ? '<div style="flex:.6;text-align:right"><div class="sign"></div>Thank you for your business</div>' : '<div style="flex:.6"></div>') : `<div style="flex:.6;text-align:right">For <b>${esc(biz.name)}</b><div class="sign"></div>Authorised signatory</div>`}</div>
  </div></body></html>`
}

export async function printVoucher(v: Voucher) {
  printHtml(await invoiceHtml(v))
}

export function printHtml(html: string) {
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  document.body.appendChild(frame)
  const doc = frame.contentDocument!
  doc.open(); doc.write(html); doc.close()
  setTimeout(() => {
    frame.contentWindow!.focus()
    frame.contentWindow!.print()
    setTimeout(() => frame.remove(), 1000)
  }, 250)
}

/** WhatsApp share: works on desktop (web.whatsapp) and Android, no API key needed. */
export function whatsappLink(phone: string, text: string, to?: { email?: string; subject?: string }) {
  // In the United States people use email and text messages, not WhatsApp. These open the owner's own mail app or phone: Bahi sends nothing itself.
  if (region().freeRate) {
    const email = (to?.email ?? '').trim()
    if (email) return `mailto:${encodeURIComponent(email).replace('%40', '@')}?subject=${encodeURIComponent(to?.subject || 'Message')}&body=${encodeURIComponent(text)}`
    const d = (phone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
    return `sms:${d ? '+1' + d : ''}?&body=${encodeURIComponent(text)}`
  }
  return `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`
}
/** Can this customer be reached the way this country does it (WhatsApp number, or in the US an email or a phone)? */
export const canMessage = (p: { phone?: string; email?: string } | undefined) => !!p && (!!p.phone || (region().freeRate && !!p.email))
