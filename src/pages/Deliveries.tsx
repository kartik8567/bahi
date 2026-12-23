// Deliveries: the driver's list of stops, and the screen used at the customer's door.
import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { can } from '../lib/auth'
import { DELIVERY_REASONS, completeDelivery, creditForDelivery, linesFor, podHtml, reasonText, runSummary, shortOf, stops, writeOffDelivery, type Stop } from '../lib/delivery'
import { addressOf, fmtDate, money, qty as fq, today } from '../lib/format'
import { useBusiness } from '../lib/hooks'
import { printHtml } from '../lib/print'
import { payModes } from '../lib/region'
import type { Delivery, DeliveryLine, DeliveryReason, PayMode } from '../lib/types'
import { Empty, Field, Icon, Missing, PageHead, PhotoInput, NumInput, Stat, Tabs, go, numIn, query, toast } from '../ui'

const STATUS: Record<Delivery['status'], [string, string]> = { delivered: ['Delivered in full', 'good'], partial: ['Delivered with problems', 'warn'], failed: ['Not delivered', 'bad'], pickup: ['No delivery needed', ''] }
const mapLink = (addr: string) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr)
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

export default function Deliveries() {
  const biz = useBusiness()
  const [tab, setTab] = useState<'todo' | 'done'>(query('tab') === 'done' ? 'done' : 'todo')
  const list = useLiveQuery(() => stops(7), [])
  const sum = useLiveQuery(() => runSummary(), [list])
  const [busy, setBusy] = useState('')
  if (!list) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>
  const t = today()
  const todo = list.filter(s => !s.d)
  const done = list.filter(s => s.d && s.d.status !== 'pickup').sort((a, b) => b.d!.at - a.d!.at)
  const older = todo.filter(s => s.v.date < t)
  const needCredit = done.filter(s => shortOf(s.d!).length && !s.d!.creditId)
  const needWriteOff = done.filter(s => s.d!.writeOff === 'pending' && s.d!.creditId)

  async function skip(rows: Stop[]) {
    if (busy) return
    setBusy('skip')
    try {
      for (const s of rows) await completeDelivery(s.v, { lines: linesFor(s.v), receivedBy: '', sign: '', photo: '', note: '', collected: 0, mode: 'cash', ref: '', pickup: true })
      toast(rows.length === 1 ? 'Taken off the list' : `${rows.length} invoices taken off the list`)
    } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy('') }
  }
  async function credit(d: Delivery) {
    if (busy) return
    setBusy(d.id)
    try { const r = await creditForDelivery(d); toast(r.credit ? `Credit memo ${r.credit.no} made for ${money(r.credit.totals.total)}` : 'Nothing to credit') } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy('') }
  }
  async function scrap(d: Delivery) {
    if (busy) return
    setBusy(d.id)
    try { await writeOffDelivery(d); toast('Damaged goods taken out of stock') } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy('') }
  }

  return (
    <div>
      <PageHead title="Deliveries" sub="Each wholesale invoice is a stop. Record what was handed over and get a signature at the door." />
      <div className="stats">
        <Stat label="Stops left" value={String(todo.length)} sub={todo.length ? `${todo.filter(s => s.v.date === t).length} from today's invoices` : 'All done'} tone={todo.length ? 'warn' : 'good'} />
        <Stat label="Delivered today" value={String(sum?.stops ?? 0)} sub={sum?.problems || sum?.failed ? `${(sum?.problems ?? 0) + (sum?.failed ?? 0)} with a problem` : 'No problems'} tone={sum?.problems || sum?.failed ? 'warn' : undefined} />
        <Stat label="Credited at the door today" value={money(sum?.credits ?? 0)} sub="Short, damaged or refused" tone={sum?.credits ? 'bad' : undefined} />
        <Stat label="Collected today" value={money(sum?.collected ?? 0)} sub="Payments taken by drivers" tone={sum?.collected ? 'good' : undefined} />
      </div>
      {(needCredit.length > 0 || needWriteOff.length > 0) && (can('sell') || can('stock_adjust')) && (
        <div className="banner warn banner-row">
          <span className="grow">{needCredit.length > 0 && `${needCredit.length} ${needCredit.length === 1 ? 'delivery needs' : 'deliveries need'} a credit memo for goods that were not handed over. `}{needWriteOff.length > 0 && `${needWriteOff.length} damaged ${needWriteOff.length === 1 ? 'return is' : 'returns are'} still counted as stock.`}</span>
          <button className="btn sm" onClick={() => setTab('done')}>Show them</button>
        </div>
      )}
      <Tabs value={tab} onChange={setTab} tabs={[['todo', `To deliver${todo.length ? ` (${todo.length})` : ''}`], ['done', 'Delivered']]} />

      {tab === 'todo' && (todo.length === 0
        ? <Empty title="Nothing left to deliver"><p>Wholesale invoices from the last 7 days show here until a delivery is recorded for them.</p></Empty>
        : <>
          {older.length > 0 && can('sell') && <p className="hint mb">{older.length} of these are from earlier days. <button className="chip-btn" disabled={!!busy} onClick={() => skip(older)}>They were delivered already: clear them</button></p>}
          <div className="order-lines">{todo.map((s, i) => {
            const addr = addressOf(s.v.shipTo || s.party?.shipTo || s.party?.address, s.party?.city)
            const goods = s.v.lines.filter(l => !l.svc)
            return (
              <div key={s.v.id} className="iline card">
                <div className="iline-main">
                  <span className="stop-n" aria-hidden>{i + 1}</span>
                  <div className="grow">
                    <b>{s.v.partyName}</b> <span className="muted small">{s.v.no} · {fmtDate(s.v.date)}</span>
                    <div className="small">{addr || <span className="muted">No address on file</span>}</div>
                    <div className="muted small">{goods.length} {goods.length === 1 ? 'item' : 'items'} · {fq(goods.reduce((a, l) => a + l.qty + (l.free || 0), 0))} units · {money(s.v.totals.total)}{s.v.paid >= s.v.totals.total ? ' · paid' : ''}{s.v.notes ? ' · ' + s.v.notes : ''}</div>
                  </div>
                  <span className="row gap wrap">
                    {addr && <a className="btn sm" target="_blank" rel="noreferrer" href={mapLink(addr)}><Icon name="route" size={15} /> Directions</a>}
                    {s.party?.phone && <a className="btn sm" href={'tel:' + s.party.phone}><Icon name="phone" size={15} /> Call</a>}
                    <button className="btn sm primary" onClick={() => go('deliver/' + s.v.id)}><Icon name="truck" size={15} /> Deliver</button>
                    {can('sell') && <button className="btn sm ghost" disabled={!!busy} onClick={() => skip([s])}>Picked up</button>}
                  </span>
                </div>
              </div>
            )
          })}</div>
        </>)}

      {tab === 'done' && (done.length === 0
        ? <Empty title="No deliveries recorded yet"><p>Recorded deliveries from the last 7 days show here with who signed and what came back.</p></Empty>
        : <div className="order-lines">{done.map(s => {
          const d = s.d!
          const short = shortOf(d)
          return (
            <div key={d.id} className={'iline card ' + STATUS[d.status][1]}>
              <div className="iline-main">
                <div className="grow">
                  <b>{d.partyName}</b> <span className={'tag ' + STATUS[d.status][1]}>{STATUS[d.status][0]}</span>
                  <div className="muted small"><a href={'#/voucher/' + d.voucherId}>{d.voucherNo}</a> · {fmtDate(d.date)} {time(d.at)} · {d.driverName}{d.receivedBy ? ' · received by ' + d.receivedBy : ''}{d.sign ? ' · signed' : ''}</div>
                  {short.length > 0 && <div className="small bad-t">{short.map(l => `${fq(l.qty - l.delivered)} ${l.unit} ${l.name}: ${reasonText(l.reason).toLowerCase()}`).join(' · ')}</div>}
                  {d.creditId && <div className="small">Credit memo <a href={'#/voucher/' + d.creditId}>{d.creditNo}</a> made</div>}
                  {d.collected > 0 && <div className="small good-t">Collected {money(d.collected)}</div>}
                  {d.note && <div className="muted small">{d.note}</div>}
                </div>
                {d.sign && <img className="sig-thumb" src={d.sign} alt="Signature" />}
                <span className="row gap wrap">
                  {short.length > 0 && !d.creditId && can('sell') && <button className="btn sm primary" disabled={!!busy} onClick={() => credit(d)}>Make credit memo</button>}
                  {d.writeOff === 'pending' && d.creditId && can('stock_adjust') && <button className="btn sm" disabled={!!busy} onClick={() => scrap(d)}>Write off damaged goods</button>}
                  <button className="btn sm" onClick={() => printHtml(podHtml(biz, d))}><Icon name="print" size={15} /> Proof of delivery</button>
                </span>
              </div>
            </div>
          )
        })}</div>)}
    </div>
  )
}

/** Draw a signature with a finger or the mouse. Gives a PNG, or '' when cleared. */

export function SignaturePad({ onChange }: { onChange: (png: string) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const [has, setHas] = useState(false)
  useEffect(() => {
    const c = ref.current!
    const r = c.getBoundingClientRect(), k = Math.min(2, window.devicePixelRatio || 1)
    c.width = Math.round(r.width * k); c.height = Math.round(r.height * k)
    const g = c.getContext('2d')!
    g.scale(k, k); g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#111'
  }, [])
  const at = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const }
  function clear() {
    const c = ref.current!, g = c.getContext('2d')!
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height); g.restore()
    setHas(false); onChange('')
  }
  return (
    <div className="sigpad">
      <canvas ref={ref} aria-label="Signature area"
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); const [x, y] = at(e); const g = ref.current!.getContext('2d')!; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 0.1, y + 0.1); g.stroke(); drawing.current = true }}
        onPointerMove={e => { if (!drawing.current) return; const [x, y] = at(e); const g = ref.current!.getContext('2d')!; g.lineTo(x, y); g.stroke() }}
        onPointerUp={() => { if (!drawing.current) return; drawing.current = false; setHas(true); onChange(ref.current!.toDataURL('image/png')) }}
        onPointerLeave={() => { if (drawing.current) { drawing.current = false; setHas(true); onChange(ref.current!.toDataURL('image/png')) } }} />
      {!has && <span className="sig-hint">Customer signs here</span>}
      {has && <button type="button" className="btn sm ghost sig-clear" onClick={clear}>Clear</button>}
    </div>
  )
}

/** The screen used at the door for one invoice. */
export function DeliverStop({ id }: { id: string }) {
  const v = useLiveQuery(async () => (await db.vouchers.get(id)) ?? null, [id])
  const existing = useLiveQuery(() => db.deliveries.where('voucherId').equals(id).filter(d => !d.deleted).first(), [id])
  const party = useLiveQuery(() => (v?.partyId ? db.parties.get(v.partyId) : undefined), [v?.partyId])
  const balance = useLiveQuery(async () => (v?.partyId ? (await db.balances.get(v.partyId))?.balance ?? 0 : 0), [v?.partyId]) ?? 0
  const [lines, setLines] = useState<DeliveryLine[] | null>(null)
  const [f, setF] = useState({ receivedBy: '', sign: '', photo: '', note: '', collected: 0, mode: 'cash' as PayMode, ref: '' })
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (v && !lines) setLines(linesFor(v)) }, [v, lines])

  if (v === undefined || (v && !lines)) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>
  if (!v) return <Missing what="invoice" />
  if (existing) return <Empty title={'Delivery of ' + v.no + ' is already recorded'}><p><a href="#/deliver?tab=done">See delivered stops</a> or <a href={'#/voucher/' + v.id}>open the invoice</a>.</p></Empty>
  const rows = lines!
  const set = (i: number, patch: Partial<DeliveryLine>) => setLines(ls => ls && ls.map((l, n) => (n === i ? { ...l, ...patch } : l)))
  const short = rows.filter(l => l.delivered < l.qty)
  const goods = v.lines.filter(l => !l.svc)
  const creditAmt = rows.reduce((a, l, i) => { const src = goods[i]; const u = src ? src.qty + (src.free || 0) : 0; return a + (u ? (src.amount / u) * (l.qty - l.delivered) : 0) }, 0)
  const addr = addressOf(v.shipTo || party?.shipTo || party?.address, party?.city)

  async function save() {
    if (busy) return
    if (short.some(l => !l.reason)) return toast('Say why each missing item was not delivered', 'bad')
    setBusy(true)
    try {
      const r = await completeDelivery(v!, { lines: rows, ...f })
      toast(r.credit ? `Delivered. Credit memo ${r.credit.no} for ${money(r.credit.totals.total)} made.` : short.length ? 'Delivered. The office will make the credit memo.' : 'Delivered')
      go('deliver')
    } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
  }

  return (
    <div className="receive">
      <PageHead back="deliver" title={v.partyName} sub={<>{v.no} · {money(v.totals.total)}{addr ? ' · ' + addr : ''}</>} />
      {v.notes && <div className="banner info"><Icon name="msg" /> {v.notes}</div>}
      <div className="order-lines">{rows.map((l, i) => {
        const miss = l.qty - l.delivered
        return (
          <div key={i} className={'iline card ' + (miss > 0 ? 'bad' : 'good')}>
            <div className="iline-main">
              <div className="grow"><b>{l.name}</b><div className="muted small">Invoiced {fq(l.qty)} {l.unit}{goods[i]?.batchNo ? ' · ' + goods[i].batchNo : ''}</div></div>
              <label className="recv-q"><span className="lbl">Handed over</span>
                <div className="stepper">
                  <button aria-label="Less" onClick={() => set(i, { delivered: Math.max(0, l.delivered - 1) })}>−</button>
                  <NumInput zero value={l.delivered} aria-label={'Quantity handed over of ' + l.name} onChange={n => set(i, { delivered: Math.min(l.qty, n ?? 0) })} />
                  <button aria-label="More" onClick={() => set(i, { delivered: Math.min(l.qty, l.delivered + 1) })}>+</button>
                </div></label>
            </div>
            {miss > 0 && <div className="row gap wrap recv-quick"><span className="small bad-t">{fq(miss)} {l.unit} not delivered because:</span>
              {DELIVERY_REASONS.map(([k, label]) => <button key={k} className={'chip-btn' + (l.reason === k ? ' on' : '')} onClick={() => set(i, { reason: k as DeliveryReason })}>{label}</button>)}</div>}
          </div>
        )
      })}</div>
      <div className="row gap wrap mb">
        <button className="chip-btn" onClick={() => setLines(rows.map(l => ({ ...l, delivered: l.qty, reason: '' })))}>Everything delivered</button>
        <button className="chip-btn" onClick={() => setLines(rows.map(l => ({ ...l, delivered: 0, reason: l.reason || 'refused' })))}>Nothing delivered</button>
      </div>

      <section className="card pad-card">
        <div className="form-grid">
          <Field label="Received by" span={2}><input value={f.receivedBy} placeholder="Name of the person who took the goods" onChange={e => setF({ ...f, receivedBy: e.target.value })} /></Field>
          <Field label="Note" span={2}><input value={f.note} placeholder="Left at the back door, came back for the cooler items…" onChange={e => setF({ ...f, note: e.target.value })} /></Field>
        </div>
        <span className="lbl">Signature</span>
        <SignaturePad onChange={sign => setF(x => ({ ...x, sign }))} />
        <div className="mt"><PhotoInput value={f.photo} onChange={photo => setF({ ...f, photo })} label="Photo of the delivery or the damage" /></div>
      </section>

      {can('money_in') && (
        <section className="card pad-card">
          <span className="lbl">Payment taken at the door</span>
          <p className="hint">{balance > 0 ? `${v.partyName} owes ${money(balance)} in all, including this invoice.` : 'Nothing is owed on this account.'}</p>
          <div className="form-grid">
            <Field label="Amount"><input type="number" step="any" min="0" value={f.collected || ''} placeholder="0" onChange={e => setF({ ...f, collected: Math.max(0, numIn(e.target.value)) })} /></Field>
            <Field label="Paid by"><select value={f.mode} onChange={e => setF({ ...f, mode: e.target.value as PayMode })}>{payModes().map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="Cheque no. or reference" span={2}><input value={f.ref} onChange={e => setF({ ...f, ref: e.target.value })} /></Field>
          </div>
          {balance > 0 && <button className="chip-btn" onClick={() => setF({ ...f, collected: Math.round(Math.max(0, v.totals.total - v.paid) * 100) / 100 })}>This invoice: {money(Math.max(0, v.totals.total - v.paid))}</button>}
        </section>
      )}

      <div className="order-foot">
        <span className="recv-sum">
          <span>{short.length ? <b className="bad-t">{short.length} {short.length === 1 ? 'item' : 'items'} short</b> : <b className="good-t">Everything delivered</b>}</span>
          {creditAmt > 0 && <span className="bad-t">Credit to the customer about <b>{money(creditAmt)}</b></span>}
          {f.collected > 0 && <span className="good-t">Collected <b>{money(f.collected)}</b></span>}
        </span>
        <button className="btn primary" disabled={busy} onClick={save}><Icon name="check" /> {short.length ? 'Save delivery and credit' : 'Delivered'}</button>
      </div>
    </div>
  )
}
