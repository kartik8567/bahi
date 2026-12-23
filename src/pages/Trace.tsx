// Lot trace: type a lot number, see where it came from and every customer who received it.
import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { fmtDate, fmtExpiry, qty as fq } from '../lib/format'
import { useBusiness } from '../lib/hooks'
import { whatsappLink } from '../lib/print'
import { region } from '../lib/region'
import { findLots, recallText, shelfLots, traceCsv, traceLot, type TraceOut } from '../lib/trace'
import { Empty, Icon, PageHead, Stat, go, query, toast } from '../ui'

export default function Trace() {
  const biz = useBusiness()
  const lot = query('lot')
  const [q, setQ] = useState('')
  const hits = useLiveQuery(() => (q.trim() ? findLots(q) : shelfLots()), [q]) ?? []
  const t = useLiveQuery(async () => (lot ? (await traceLot(lot)) ?? null : null), [lot])

  if (lot && t === undefined) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>

  if (!lot || !t) return (
    <div>
      <PageHead title="Lot trace" sub="When a supplier recalls a lot, find every customer who received it in seconds." />
      <section className="card pad-card">
        <div className="picker-input"><Icon name="search" size={16} /><input autoFocus value={q} placeholder="Type a lot number or an item name…" aria-label="Lot number or item name" onChange={e => setQ(e.target.value)} /></div>
      </section>
      {lot && !t && <Empty title="We can't find that lot" />}
      {q.trim() && hits.length === 0 && <Empty title="No lot matches that"><p>Only items with lot tracking turned on are traced. Turn it on for an item and enter the lot number when you receive it.</p></Empty>}
      {!q.trim() && hits.length === 0 && <Empty title="Search for a lot"><p>Every purchase, invoice, return and adjustment of a lot-tracked item carries its lot number, so the trail is always complete.</p></Empty>}
      {!q.trim() && hits.length > 0 && <div className="panel-head spaced"><h3>Batches on your shelf</h3><span className="muted small ux">Soonest expiry first. Open one to see who received it.</span></div>}
      {hits.length > 0 && <div className="table-wrap"><table className="list">
        <thead><tr><th className="l">Lot</th><th className="l">Item</th><th className="l hide-sm">Best by</th><th className="r">On hand</th></tr></thead>
        <tbody>{hits.map(h => (
          <tr key={h.batch.id} className="click" onClick={() => go('trace?lot=' + encodeURIComponent(h.batch.id))}>
            <td className="l mono"><b>{h.batch.batchNo}</b></td><td className="l">{h.item?.name}<br /><span className="muted small">{h.item?.company}</span></td>
            <td className="l hide-sm">{fmtExpiry(h.batch.expiry) || '–'}</td><td className="r num">{fq(h.onHand)} {h.item?.unit}</td>
          </tr>
        ))}</tbody>
      </table></div>}
    </div>
  )

  const unit = t.item?.unit ?? ''
  const reach = t.shipped.filter(s => s.partyId)
  const emails = reach.map(s => s.email).filter(Boolean)
  const stillOut = (s: TraceOut) => Math.max(0, s.qty - s.returned)
  function download() {
    const blob = new Blob(['\ufeff' + traceCsv(t!)], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob); a.download = `lot-${t!.batch.batchNo}-customers.csv`
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }
  const notify = (s: TraceOut) => window.open(whatsappLink(s.phone, recallText(biz?.name ?? '', t, s), { email: s.email, subject: `Product recall: ${t.item?.name ?? ''} lot ${t.batch.batchNo}` }), '_blank', 'noopener')
  async function copyEmails() {
    try { await navigator.clipboard.writeText(emails.join(', ')); toast(`${emails.length} email ${emails.length === 1 ? 'address' : 'addresses'} copied`) } catch { toast('Could not copy. Use the spreadsheet instead.', 'bad') }
  }

  return (
    <div>
      <PageHead back="trace" title={<>Lot <span className="mono">{t.batch.batchNo}</span></>} sub={<>{t.item ? <a href={'#/item/' + t.item.id}>{t.item.name}</a> : 'Item removed'}{t.batch.expiry ? ' · best by ' + fmtExpiry(t.batch.expiry) : ''}</>}
        actions={<>
          <button className="btn primary" onClick={download}><Icon name="download" /> Customer list (spreadsheet)</button>
          {emails.length > 0 && <button className="btn" onClick={copyEmails}>Copy {emails.length} email {emails.length === 1 ? 'address' : 'addresses'}</button>}
        </>} />
      <div className="stats">
        <Stat label="Received" value={`${fq(t.totals.in)} ${unit}`} sub={t.received.length ? `${t.received.length} ${t.received.length === 1 ? 'delivery' : 'deliveries'}` : 'No purchase on record'} />
        <Stat label="Sent to customers" value={`${fq(t.totals.out)} ${unit}`} sub={`${t.shipped.length} ${t.shipped.length === 1 ? 'customer' : 'customers'}${t.totals.returned ? ` · ${fq(t.totals.returned)} came back` : ''}`} tone={t.totals.out ? 'warn' : undefined} />
        <Stat label="Still on your shelf" value={`${fq(t.totals.onHand)} ${unit}`} sub={t.totals.onHand > 0 ? 'Pull it and set it aside' : 'None left'} tone={t.totals.onHand > 0 ? 'bad' : 'good'} />
        <Stat label="Written off or sent back" value={`${fq(Math.abs(t.totals.adjusted) + t.totals.sentBack)} ${unit}`} sub={t.totals.sentBack ? `${fq(t.totals.sentBack)} returned to the supplier` : 'Adjustments'} />
      </div>

      <div className="panel-head spaced"><h3>Where it came from</h3></div>
      {t.received.length === 0 ? <p className="muted">No purchase of this lot is on record (it may be opening stock).</p> : (
        <div className="table-wrap"><table className="list">
          <thead><tr><th className="l">Supplier</th><th className="l">Their bill no.</th><th className="l">Received</th><th className="r">Quantity</th></tr></thead>
          <tbody>{t.received.map(r => (
            <tr key={r.voucherId} className="click" onClick={() => go('voucher/' + r.voucherId)}>
              <td className="l"><b>{r.supplier}</b></td><td className="l mono">{r.ref || r.no}</td><td className="l">{fmtDate(r.date)}</td><td className="r num">{fq(r.qty)} {unit}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}

      <div className="panel-head spaced"><h3>Who received it</h3><span className="muted small">{t.shipped.length ? 'Largest quantity first' : ''}</span></div>
      {t.shipped.length === 0 ? <Empty title="None of this lot has been sold" /> : (
        <div className="order-lines">{t.shipped.map(s => (
          <div key={s.partyId || s.name} className={'iline card ' + (stillOut(s) > 0 ? 'warn' : 'good')}>
            <div className="iline-main">
              <div className="grow">
                <b>{s.partyId ? <a href={'#/party/' + s.partyId}>{s.name}</a> : s.name}</b>
                <div className="small">{[s.phone, s.email].filter(Boolean).join(' · ') || <span className="muted">No phone or email on file</span>}</div>
                {s.address && <div className="muted small">{s.address}</div>}
                <div className="chips">{s.bills.map(b => <a key={b.voucherId} className="chip-btn" href={'#/voucher/' + b.voucherId}>{b.no} · {fmtDate(b.date)} · {fq(b.qty)} {unit}</a>)}</div>
              </div>
              <span className="trace-q"><b className="num">{fq(s.qty)} {unit}</b>{s.returned > 0 && <small className="muted">{fq(s.returned)} returned</small>}</span>
              <span className="row gap wrap">
                {s.phone && <a className="btn sm" href={'tel:' + s.phone}><Icon name="phone" size={15} /> Call</a>}
                {(s.phone || (region().freeRate && s.email)) && <button className="btn sm primary" onClick={() => notify(s)}><Icon name="share" size={15} /> Send recall notice</button>}
              </span>
            </div>
          </div>
        ))}</div>
      )}
      <p className="hint mt">The notice opens in your own email or text app with the customer's invoices filled in. Check it before sending. Keep the spreadsheet with your recall records.</p>
    </div>
  )
}
