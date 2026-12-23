// Read a customer's message into an order. Paste the text (or share it to Bahi from the phone's message app),
// check the lines it worked out, and save. Lines it is unsure of are marked, and the words a customer uses are
// remembered, so the same message next week needs no fixing.
import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { can } from '../lib/auth'
import { holdFor } from '../lib/collect'
import { money, qty as fq } from '../lib/format'
import { useBusiness, useItems, useParties, useStockByItem } from '../lib/hooks'
import { parseOrder, type Confidence, type ParsedLine } from '../lib/intake'
import { learnAliases, newOrder, orderEstimate, orderTaxRate, quoteRate, saveOrder } from '../lib/orders'
import { region } from '../lib/region'
import type { Item, OrderLine, Party, Voucher } from '../lib/types'
import { Empty, Icon, PageHead, NumInput, Picker, go, query, toast } from '../ui'

export const SHARE_KEY = 'bahi.shared-text'
type Row = ParsedLine & { key: number; rate: number; picked?: boolean }

const SAMPLE = 'Hi, the usual please plus 2 cases chickpeas and 6 paneer. No ghee this week.\nDeliver before 10am Friday. Thanks!'
const TONE: Record<Confidence, string> = { sure: 'good', check: 'warn', none: 'bad' }
/** "5 cases = 20 bag" when it was ordered by the case, else "20 bag". */
const howMany = (q: number, it: Item) => {
  const p = it.packSize && it.packSize > 1 ? it.packSize : 0
  if (!p || q < p || q % p) return `${fq(q)} ${it.unit}`
  const n = q / p, u = it.packUnit || 'case'
  return `${fq(n)} ${u}${n === 1 ? '' : 's'} = ${fq(q)} ${it.unit}`
}

export default function Intake() {
  const items = useItems()
  const parties = useParties()
  const stock = useStockByItem()
  const biz = useBusiness()
  const customers = useMemo(() => parties.filter(p => p.type !== 'supplier'), [parties])
  const [partyId, setPartyId] = useState(query('party'))
  const [text, setText] = useState('')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [note, setNote] = useState('')
  const [info, setInfo] = useState<{ usual: boolean; dropped: string[] }>({ usual: false, dropped: [] })
  const [picking, setPicking] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const party = customers.find(p => p.id === partyId)
  const byId = useMemo(() => new Map(items.map(i => [i.id, i])), [items])
  const bills = useLiveQuery(() => partyId ? db.vouchers.where('partyId').equals(partyId).filter(v => v.type === 'sale' && v.status === 'final' && !v.deleted).toArray() : Promise.resolve([] as Voucher[]), [partyId]) ?? []
  const hold = useLiveQuery(() => holdFor(party), [party?.id, party?.hold]) ?? { held: false, why: '', oldestDays: 0 }

  // text shared from the phone's message app (Share -> Bahi) lands here
  useEffect(() => {
    try { const s = sessionStorage.getItem(SHARE_KEY); if (s) { setText(s); sessionStorage.removeItem(SHARE_KEY) } } catch { /* storage blocked */ }
  }, [])

  async function read(p: Party = party!, body = text) {
    if (!p) return toast('Choose the customer first', 'bad')
    if (!body.trim()) return toast('Paste the message first', 'bad')
    const past = await db.vouchers.where('partyId').equals(p.id).filter(v => v.type === 'sale' && v.status === 'final' && !v.deleted).toArray()
    const r = parseOrder(body, items, past, p.aliases)
    const out: Row[] = []
    for (const [i, l] of r.lines.entries()) { const it = byId.get(l.itemId); out.push({ ...l, key: i, rate: it ? await quoteRate(it, p) : 0 }) }
    setRows(out); setNote(r.notes.join(' · ')); setInfo({ usual: r.usual, dropped: r.dropped }); setPicking(null)
  }
  const set = (key: number, patch: Partial<Row>) => setRows(rs => rs && rs.map(r => r.key === key ? { ...r, ...patch } : r))
  async function choose(row: Row, it: Item) {
    set(row.key, { itemId: it.id, rate: await quoteRate(it, party!), picked: true, confidence: 'sure', why: '', packs: 0, alts: [] })
    setPicking(null)
  }

  const ready = (rows ?? []).filter(r => r.itemId && r.qty > 0)
  const unsure = (rows ?? []).filter(r => r.confidence !== 'sure')
  const lines: OrderLine[] = ready.map(r => {
    const it = byId.get(r.itemId)!
    return { itemId: it.id, name: it.name, unit: it.unit, qty: r.qty, free: 0, rate: r.rate, discPct: 0, gstRate: orderTaxRate(it, party!, biz) }
  })
  const est = party ? orderEstimate(lines) : 0

  async function save(thenInvoice: boolean) {
    if (busy || !party) return
    if ((rows ?? []).some(r => !r.itemId)) return toast('Pick an item for the lines marked red, or remove them', 'bad')
    if (!lines.length) return toast('There is nothing to order yet', 'bad')
    setBusy(true)
    try {
      const o = newOrder(party)
      const saved = await saveOrder({ ...o, lines, notes: note.trim(), source: info.usual && !text.trim().replace(/the usual/i, '').trim() ? 'usual' : 'text', rawText: text.trim().slice(0, 4000) })
      // every approved line teaches Bahi this customer's words for that item
      const learned = await learnAliases(party.id, ready.filter(r => r.phrase && (r.picked || r.confidence !== 'sure')).map(r => ({ phrase: r.phrase, itemId: r.itemId })))
      toast(`Order ${saved.no} saved · ${money(saved.estTotal)}${learned ? ` · learned ${learned} of their names` : ''}`)
      go(thenInvoice ? `new/sale?order=${saved.id}` : 'orders')
    } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
  }

  if (!can('orders') && !can('sell')) return <Empty title="You cannot take orders"><p>Ask the owner to give you access.</p></Empty>

  return (
    <div className="intake">
      <PageHead back="orders" title="Read a customer's message"
        sub="Paste a text, WhatsApp or email order. Bahi works out the items and quantities; you check and approve." />

      <section className="card pad-card">
        <span className="lbl">Customer</span>
        {party
          ? <div className="row gap wrap"><b className="big-name">{party.name}</b><span className="muted small">{party.city}</span>
              <button className="btn sm ghost" onClick={() => { setPartyId(''); setRows(null) }}>Change</button>
              {bills.length > 0 && <button className="btn sm" onClick={() => { setText('The usual'); void read(party, 'The usual') }}><Icon name="refill" size={15} /> Their usual order</button>}</div>
          : <Picker items={customers} label={p => `${p.name} ${p.city} ${p.phone}`} placeholder="Who sent the message? Type a name…" autoFocus
              onPick={p => { setPartyId(p.id); setRows(null) }} render={p => <div className="opt"><span>{p.name}<small> {p.city}</small></span></div>} />}
        {hold.held && <div className="banner bad mt"><Icon name="lock" /> {party?.name} is on credit hold. {hold.why}. You can save the order, but an invoice needs payment or a manager.</div>}

        <label className="field mt"><span className="lbl">Their message</span>
          <textarea rows={5} value={text} placeholder={'Paste it here. For example:\n' + SAMPLE} onChange={e => setText(e.target.value)} /></label>
        <div className="row gap wrap">
          <button className="btn primary" disabled={!party || !text.trim()} onClick={() => read()}><Icon name="clip" /> Read the order</button>
          {!text && <button className="btn ghost" onClick={() => setText(SAMPLE)}>Try an example</button>}
          {text && <button className="btn ghost" onClick={() => { setText(''); setRows(null) }}>Clear</button>}
        </div>
      </section>

      {rows && (rows.length === 0
        ? <Empty title="No items found in that message"><p>Check that the customer is right, or add the items by hand from the order screen.</p></Empty>
        : <>
          <div className="row gap wrap mb">
            <span className="chip good">{rows.length - unsure.length} matched</span>
            {unsure.filter(r => r.confidence === 'check').length > 0 && <span className="chip warn">{unsure.filter(r => r.confidence === 'check').length} to check</span>}
            {unsure.filter(r => r.confidence === 'none').length > 0 && <span className="chip bad">{unsure.filter(r => r.confidence === 'none').length} not found</span>}
            {info.usual && <span className="chip info">Started from their last invoice</span>}
            {info.dropped.map(d => <span key={d} className="chip">Left out: {d}</span>)}
          </div>
          <div className="order-lines">
            {rows.map(r => {
              const it = byId.get(r.itemId)
              const have = it ? stock.get(it.id) ?? 0 : 0
              return (
                <div key={r.key} className={'iline card ' + TONE[r.confidence]}>
                  <div className="iline-said"><span className="muted small">They wrote</span> “{r.raw}”</div>
                  <div className="iline-main">
                    <div className="grow">
                      {it ? <b>{it.name}</b> : <b className="bad-t">Not found: pick the item</b>}
                      <div className="muted small">
                        {it && <>{howMany(r.qty, it)} · {money(r.rate)} each{party?.prices?.[it.id] ? ' (agreed price)' : ''} · </>}
                        {it && <span className={have < r.qty ? 'bad-t' : ''}>{have < r.qty ? `only ${fq(have)} in stock` : `${fq(have)} in stock`}</span>}
                      </div>
                      {r.why && <div className={'iline-why ' + (r.confidence === 'none' ? 'bad-t' : 'warn-t')}><Icon name="alert" size={13} /> {r.why}</div>}
                      {r.alts.length > 0 && r.confidence !== 'sure' && picking !== r.key && (
                        <div className="usual">{r.alts.slice(0, 3).map(id => byId.get(id)).filter((x): x is Item => !!x).map(a => <button key={a.id} className="chip-btn" onClick={() => choose(r, a)}>Use {a.name}</button>)}</div>
                      )}
                    </div>
                    <div className="stepper">
                      <button aria-label="Less" onClick={() => set(r.key, { qty: Math.max(0, r.qty - 1), packs: 0 })}>−</button>
                      <NumInput value={r.qty} aria-label={'Quantity of ' + (it?.name ?? r.raw)} onChange={n => set(r.key, { qty: n ?? 0, packs: 0 })} />
                      <button aria-label="More" onClick={() => set(r.key, { qty: r.qty + 1, packs: 0 })}>+</button>
                    </div>
                    <b className="num iline-amt">{it ? money(r.qty * r.rate) : ''}</b>
                    <span className="row gap">
                      <button className="btn sm" onClick={() => setPicking(picking === r.key ? null : r.key)}>{it ? 'Change' : 'Pick item'}</button>
                      <button className="btn icon ghost" aria-label="Remove this line" onClick={() => setRows(rs => rs && rs.filter(x => x.key !== r.key))}><Icon name="x" size={16} /></button>
                    </span>
                  </div>
                  {picking === r.key && <Picker items={items.filter(i => !i.service)} label={i => `${i.name} ${i.company} ${i.sku}`} placeholder="Type the item they meant…" autoFocus onPick={i => choose(r, i)}
                    render={i => <div className="opt"><span>{i.name}<small> {i.company}</small></span><small>{fq(stock.get(i.id) ?? 0)} {i.unit}</small></div>} />}
                </div>
              )
            })}
          </div>
          <label className="field"><span className="lbl">Note for the office and driver</span><input value={note} placeholder="Delivery time, door, anything else they said" onChange={e => setNote(e.target.value)} /></label>
          <div className="order-foot">
            <span>Estimate <b>{money(est)}</b> <small className="muted">{region().freeRate && lines.every(l => !l.gstRate) ? 'no ' : 'incl. '}{region().taxName.toLowerCase()} · {ready.length} {ready.length === 1 ? 'item' : 'items'}</small></span>
            <span className="row gap wrap">
              <button className="btn" disabled={busy || !ready.length} onClick={() => save(false)}>Save as order</button>
              {can('sell') && <button className="btn primary" disabled={busy || !ready.length} onClick={() => save(true)}><Icon name="bill" /> Save and make invoice</button>}
            </span>
          </div>
        </>)}
    </div>
  )
}
