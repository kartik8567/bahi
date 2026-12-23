// Buying: what to reorder, purchase orders, receiving at the back door, the credits suppliers owe back, and cost changes.
import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { can } from '../lib/auth'
import { daysBetween, fmtDate, money, nDays, qty as fq, r2, today } from '../lib/format'
import { useBusiness, useItems, useParties, useStockByItem } from '../lib/hooks'
import { restockPlan, RESTOCK_COVER, RESTOCK_WINDOW, type RestockRow } from '../lib/insights'
import { applyPrices, costChanges, keepPrices, type CostChange } from '../lib/pricing'
import { CLAIM_REASONS, addClaim, cancelPo, claimReason, claimText, closePo, markPoSent, newPo, openQty, payablesDue, poHtml, poIsOpen, poText, poTotal, receivePo, savePo, settleClaim } from '../lib/purchasing'
import { printHtml, whatsappLink } from '../lib/print'
import { region } from '../lib/region'
import type { Business, Claim, ClaimReason, Item, Party, PoLine, PurchaseOrder, Voucher } from '../lib/types'
import { Meter } from '../charts'
import { Empty, ExpiryInput, Field, Icon, Missing, Modal, PageHead, PhotoInput, Picker, NumInput, Stat, Tabs, go, numIn, query, toast } from '../ui'

export const RESTOCK_KEY = 'bahi.restock'
type Tab = 'reorder' | 'pos' | 'claims' | 'prices'

/** Open the owner's own mail, text or WhatsApp app with the message ready. Bahi sends nothing by itself. */
function openMsg(p: Party | undefined, text: string, subject: string) {
  const us = region().freeRate
  const url = p && (p.phone || (us && p.email)) ? whatsappLink(p.phone, text, { email: p.email, subject })
    : us ? `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}` : 'https://wa.me/?text=' + encodeURIComponent(text)
  window.open(url, '_blank', 'noopener')
}
const sendWord = () => (region().freeRate ? 'Email or text' : 'Send on WhatsApp')
const PO_STATUS: Record<PurchaseOrder['status'], [string, string]> = { open: ['Waiting for delivery', 'info'], part: ['Part received', 'warn'], received: ['Received', 'good'], cancelled: ['Cancelled', ''] }

export default function Buying() {
  const biz = useBusiness()
  const items = useItems()
  const parties = useParties()
  const stock = useStockByItem()
  const [tab, setTab] = useState<Tab>((['reorder', 'pos', 'claims', 'prices'] as Tab[]).find(t => t === query('tab')) ?? 'reorder')
  const posAll = useLiveQuery(() => db.pos.toArray(), [])
  const pos = useMemo(() => (posAll ?? []).filter(p => !p.deleted), [posAll])
  const openPos = useMemo(() => pos.filter(poIsOpen), [pos])
  const claimsAll = useLiveQuery(() => db.claims.toArray(), [])
  const claims = useMemo(() => (claimsAll ?? []).filter(c => !c.deleted), [claimsAll])
  const openClaims = claims.filter(c => c.status === 'open')
  const changes = useLiveQuery(() => (can('see_costs') ? costChanges(items, parties) : Promise.resolve([] as CostChange[])), [items, parties]) ?? []
  const n = (k: number) => (k ? ` (${k})` : '')
  const tabs: [Tab, string][] = [['reorder', 'What to order'], ['pos', 'Purchase orders' + n(openPos.length)], ['claims', 'Supplier credits' + n(openClaims.length)]]
  if (can('see_costs')) tabs.push(['prices', 'Price check' + n(changes.length)])

  return (
    <div>
      <PageHead title="Buying" sub="What to reorder, what is on its way, and what suppliers owe you back."
        actions={can('buy') && <button className="btn primary" onClick={() => go('po/new')}><Icon name="plus" /> New purchase order</button>} />
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'reorder' && <Reorder items={items} parties={parties} stock={stock} openPos={openPos} />}
      {tab === 'pos' && <PoList pos={pos} />}
      {tab === 'claims' && <Claims claims={claims} parties={parties} biz={biz} />}
      {tab === 'prices' && <PriceCheck changes={changes} />}
    </div>
  )
}

// ---------- what to order ----------
function Reorder({ items, parties, stock, openPos }: { items: Item[]; parties: Party[]; stock: Map<string, number>; openPos: PurchaseOrder[] }) {
  const plan = useLiveQuery(() => restockPlan(items, stock, parties, openPos), [items, stock, parties, openPos])
  const due = useLiveQuery(() => payablesDue(parties), [parties])
  const [qtys, setQtys] = useState<Record<string, number>>({})
  const [off, setOff] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)

  const groups = useMemo(() => {
    const m = new Map<string, { id: string; name: string; rows: RestockRow[] }>()
    for (const r of plan ?? []) {
      const k = r.supplierId || '-'
      if (!m.has(k)) m.set(k, { id: k, name: r.supplierName || 'Supplier not known yet', rows: [] })
      m.get(k)!.rows.push(r)
    }
    return [...m.values()].sort((a, b) => (a.id === '-' ? 1 : 0) - (b.id === '-' ? 1 : 0) || b.rows.length - a.rows.length)
  }, [plan])

  if (!plan) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>

  const q = (r: RestockRow) => qtys[r.item.id] ?? r.suggest
  const pick = (rows: RestockRow[]) => rows.filter(r => !off.has(r.item.id) && q(r) > 0)
  const estimate = (rows: RestockRow[]) => rows.reduce((a, r) => a + q(r) * r.lastCost, 0)
  const out = plan.filter(r => r.why === 'out').length
  const late = plan.filter(r => r.late).length
  const total = estimate(pick(plan))

  async function makePo(g: { id: string; rows: RestockRow[] }) {
    const sup = parties.find(p => p.id === g.id)
    if (!sup || busy) return
    setBusy(true)
    try {
      const lines: PoLine[] = pick(g.rows).map(r => ({ itemId: r.item.id, name: r.item.name, unit: r.item.unit, qty: q(r), rate: r.lastCost || r.item.purchaseRate || 0, received: 0 }))
      const po = await savePo(newPo(sup, lines))
      toast(`${po.no} is ready to send`)
      go('po/' + po.id)
    } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
  }
  function buyNow(g: { id: string; rows: RestockRow[] }) {
    sessionStorage.setItem(RESTOCK_KEY, JSON.stringify({ partyId: g.id === '-' ? '' : g.id, lines: pick(g.rows).map(r => ({ itemId: r.item.id, qty: q(r) })) }))
    go('new/purchase?restock=1')
  }

  return (
    <>
      <div className="stats">
        <Stat label="Items to order" value={String(plan.length)} sub={plan.length ? 'Running low or below reorder level' : 'Stock looks fine'} tone={plan.length ? 'warn' : 'good'} />
        <Stat label="Already out" value={String(out)} sub={late > out ? `${late - out} more will run out before a delivery can arrive` : out ? 'Sales are being missed' : 'None'} tone={out || late ? 'bad' : 'good'} />
        {can('see_costs') && <Stat label="This order, about" value={money(total)} sub="At the last cost paid" />}
        {can('see_costs') && due && <Stat label="Supplier bills due in 14 days" value={money(due.soon + due.overdue)} sub={due.overdue ? `${money(due.overdue)} of it is already late` : 'Nothing is late'} tone={due.overdue ? 'warn' : undefined} />}
      </div>
      <p className="hint mb">Worked out from the last {RESTOCK_WINDOW} days of sales, what is already on order, and how long each supplier takes to deliver. Quantities cover about {RESTOCK_COVER} days and round up to whole cases.</p>

      {plan.length === 0 && <Empty title="Nothing to order right now"><p>When an item will not last until a new delivery could arrive, or falls to its reorder level, it shows here with a suggested quantity.</p></Empty>}

      {groups.map(g => {
        const sup = parties.find(p => p.id === g.id)
        const est = estimate(pick(g.rows))
        const under = !!sup?.minOrder && est > 0 && est < sup.minOrder
        return (
          <section key={g.id} className="card restock-group">
            <div className="panel-head">
              <div><h3>{g.name}</h3>
                <span className="muted small">{g.rows.length} {g.rows.length === 1 ? 'item' : 'items'}{can('see_costs') && est > 0 ? ' · about ' + money(est) : ''}{sup ? ` · delivers in ${g.rows[0].lead} ${g.rows[0].lead === 1 ? 'day' : 'days'}` : ''}</span>
                {under && can('see_costs') && <span className="chip warn">Below their {money(sup!.minOrder!)} minimum</span>}
              </div>
              <div className="row gap wrap">
                {can('buy') && <button className="btn sm" disabled={!pick(g.rows).length} onClick={() => buyNow(g)}>Already bought: enter the bill</button>}
                {can('buy') && sup && <button className="btn sm primary" disabled={busy || !pick(g.rows).length} onClick={() => makePo(g)}><Icon name="clip" size={15} /> Create purchase order</button>}
              </div>
            </div>
            <div className="table-wrap flat"><table className="list">
              <thead><tr><th className="c"></th><th className="l">Item</th><th className="r">In stock</th><th className="r hide-sm">On order</th><th className="r hide-sm">Sells / day</th><th className="l hide-sm">Lasts</th><th className="r">Order</th></tr></thead>
              <tbody>{g.rows.map(r => {
                const on = !off.has(r.item.id)
                const p = r.item.packSize && r.item.packSize > 1 ? r.item.packSize : 0
                return (
                  <tr key={r.item.id} className={on ? '' : 'dim-row'}>
                    <td className="c"><input type="checkbox" checked={on} aria-label={'Include ' + r.item.name} onChange={() => setOff(s => { const x = new Set(s); if (x.has(r.item.id)) x.delete(r.item.id); else x.add(r.item.id); return x })} /></td>
                    <td className="l"><a href={'#/item/' + r.item.id}><b>{r.item.name}</b></a><br /><span className="muted small">{r.item.company}</span>
                      {r.why === 'out' ? <span className="tag bad">Out of stock</span> : r.late && <span className="tag bad">Runs out before it can arrive</span>}</td>
                    <td className={'r num ' + (r.stock <= 0 ? 'bad-t' : '')}>{fq(r.stock)} {r.item.unit}</td>
                    <td className="r num hide-sm">{r.onOrder ? fq(r.onOrder) : <span className="muted">–</span>}</td>
                    <td className="r num hide-sm">{r.perDay >= 0.1 ? r.perDay.toFixed(1) : '<0.1'}</td>
                    <td className="l hide-sm">{r.daysLeft === null ? <span className="muted">no recent sales</span> : <><span className="num">{r.daysLeft < 1 ? 'under a day' : Math.round(r.daysLeft) + ' days'}</span><Meter value={Math.min(r.daysLeft, 20)} max={20} tone={r.daysLeft < 4 ? 'bad' : r.daysLeft < 10 ? 'warn' : 'good'} /></>}</td>
                    <td className="r"><input className="qty-in" type="number" min="0" inputMode="numeric" value={q(r)} aria-label={'Quantity of ' + r.item.name}
                      onChange={e => setQtys(m => ({ ...m, [r.item.id]: Math.max(0, Math.round(numIn(e.target.value))) }))} />
                      {p > 0 && q(r) >= p && q(r) % p === 0 && <div className="muted small">{fq(q(r) / p)} {r.item.packUnit || 'case'}</div>}</td>
                  </tr>
                )
              })}</tbody>
            </table></div>
          </section>
        )
      })}
    </>
  )
}

// ---------- purchase orders ----------
function PoList({ pos }: { pos: PurchaseOrder[] }) {
  const t = today()
  const rows = [...pos].sort((a, b) => Number(poIsOpen(b)) - Number(poIsOpen(a)) || (poIsOpen(a) ? a.expected.localeCompare(b.expected) : b.date.localeCompare(a.date))).slice(0, 80)
  const open = pos.filter(poIsOpen)
  const lateN = open.filter(p => p.expected < t).length
  if (!pos.length) return <Empty title="No purchase orders yet"><p>Create one from the reorder list, or start a blank one. When the delivery arrives, receive it against the order: anything short or damaged is tracked as a credit the supplier owes you.</p></Empty>
  return (
    <>
      <div className="stats">
        <Stat label="Waiting for delivery" value={String(open.length)} sub={open.length ? 'Orders not fully received' : 'Nothing on its way'} />
        <Stat label="Late" value={String(lateN)} sub={lateN ? 'Past the day they were expected' : 'None'} tone={lateN ? 'bad' : 'good'} />
        {can('see_costs') && <Stat label="Value on order" value={money(open.reduce((a, p) => a + p.lines.reduce((s, l) => s + openQty(l) * l.rate, 0), 0))} sub="Still to arrive" />}
      </div>
      <div className="table-wrap"><table className="list">
        <thead><tr><th className="l">Order</th><th className="l">Supplier</th><th className="l hide-sm">Expected</th><th className="l">Status</th><th className="l hide-sm">Received</th>{can('see_costs') && <th className="r hide-sm">Total</th>}<th className="r"></th></tr></thead>
        <tbody>{rows.map(p => {
          const ordered = p.lines.reduce((a, l) => a + l.qty, 0), got = p.lines.reduce((a, l) => a + Math.min(l.qty, l.received), 0)
          const isLate = poIsOpen(p) && p.expected < t
          return (
            <tr key={p.id} className="click" onClick={() => go('po/' + p.id)}>
              <td className="l"><b>{p.no}</b><br /><span className="muted small">{fmtDate(p.date)}{p.sentAt ? ' · sent' : poIsOpen(p) ? ' · not sent yet' : ''}</span></td>
              <td className="l">{p.partyName}</td>
              <td className="l hide-sm">{fmtDate(p.expected)}{isLate && <span className="tag bad">{nDays(daysBetween(p.expected, t))} late</span>}</td>
              <td className="l"><span className={'tag ' + PO_STATUS[p.status][1]}>{PO_STATUS[p.status][0]}</span></td>
              <td className="l hide-sm td-meter"><span className="num small">{fq(got)} of {fq(ordered)}</span><Meter value={got} max={ordered || 1} tone={got >= ordered ? 'good' : 'warn'} /></td>
              {can('see_costs') && <td className="r num hide-sm">{money(p.estTotal)}</td>}
              <td className="r">{poIsOpen(p) && can('buy') && <button className="btn sm primary" onClick={e => { e.stopPropagation(); go('receive/' + p.id) }}>Receive</button>}</td>
            </tr>
          )
        })}</tbody>
      </table></div>
    </>
  )
}

export function PoPage({ id }: { id: string }) {
  const biz = useBusiness()
  const items = useItems()
  const parties = useParties()
  const rec = useLiveQuery(async () => (id === 'new' ? null : (await db.pos.get(id)) ?? null), [id])
  const bills = useLiveQuery(async () => (rec?.billIds.length ? (await db.vouchers.bulkGet(rec.billIds)).filter((v): v is Voucher => !!v) : []), [rec?.billIds.join()]) ?? []
  const claims = useLiveQuery(() => db.claims.filter(c => c.poId === id && !c.deleted).toArray(), [id]) ?? []
  const [draft, setDraft] = useState<PurchaseOrder | null>(null)
  const [busy, setBusy] = useState(false)
  const byId = useMemo(() => new Map(items.map(i => [i.id, i])), [items])
  const suppliers = useMemo(() => parties.filter(p => p.type !== 'customer'), [parties])
  // a new order starts as a draft as soon as the supplier is known
  useEffect(() => {
    if (id !== 'new' || draft) return
    const p = parties.find(x => x.id === query('party'))
    if (p) setDraft(newPo(p, []))
  }, [id, parties, draft])

  if (rec === undefined) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>
  if (id !== 'new' && !rec) return <Missing what="purchase order" />

  if (id === 'new' && !draft) return (
    <div>
      <PageHead back="restock?tab=pos" title="New purchase order" sub="Choose who you are ordering from." />
      <section className="card pad-card">
        <Picker items={suppliers} label={p => `${p.name} ${p.city}`} placeholder={region().freeRate ? "Type the vendor's name…" : "Type the supplier's name…"} autoFocus onPick={p => setDraft(newPo(p, []))}
          render={p => <div className="opt"><span>{p.name}<small> {p.city}</small></span><small>{p.leadDays ? `delivers in ${nDays(p.leadDays)}` : ''}</small></div>} />
        {!suppliers.length && <p className="hint mt">Add a supplier first, from the customers and suppliers page.</p>}
      </section>
    </div>
  )

  if (draft) {
    const setLine = (itemId: string, patch: Partial<PoLine>) => setDraft(d => d && { ...d, lines: d.lines.map(l => (l.itemId === itemId ? { ...l, ...patch } : l)) })
    const add = (it: Item) => setDraft(d => d && (d.lines.some(l => l.itemId === it.id) ? d : { ...d, lines: [...d.lines, { itemId: it.id, name: it.name, unit: it.unit, qty: it.packSize && it.packSize > 1 ? it.packSize : 1, rate: it.purchaseRate, received: 0 }] }))
    async function save() {
      if (busy || !draft) return
      setBusy(true)
      try { const po = await savePo(draft); setDraft(null); toast(`${po.no} saved`); go('po/' + po.id) } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
    }
    return (
      <div>
        <PageHead back={rec ? 'po/' + rec.id : 'restock?tab=pos'} title={rec ? 'Edit ' + rec.no : 'New purchase order'} sub={draft.partyName} />
        <section className="card pad-card">
          <div className="form-grid">
            <Field label="Order date"><input type="date" value={draft.date} onChange={e => setDraft({ ...draft, date: e.target.value })} /></Field>
            <Field label="Needed by"><input type="date" value={draft.expected} min={draft.date} onChange={e => setDraft({ ...draft, expected: e.target.value })} /></Field>
            <Field label="Note for the supplier" span={2}><input value={draft.notes} placeholder="Delivery window, dock, substitutions allowed or not" onChange={e => setDraft({ ...draft, notes: e.target.value })} /></Field>
          </div>
          <Picker items={items.filter(i => !i.service && !draft.lines.some(l => l.itemId === i.id))} label={i => `${i.name} ${i.company} ${i.sku}`} placeholder="Add an item…" onPick={add}
            render={i => <div className="opt"><span>{i.name}<small> {i.company}</small></span><small>{can('see_costs') ? money(i.purchaseRate) : ''}</small></div>} />
        </section>
        {draft.lines.length === 0 ? <Empty title="No items yet"><p>Search above to add what you are ordering.</p></Empty> : (
          <div className="order-lines">{draft.lines.map(l => {
            const it = byId.get(l.itemId)
            const p = it?.packSize && it.packSize > 1 ? it.packSize : 1
            return (
              <div key={l.itemId} className="iline card">
                <div className="iline-main">
                  <div className="grow"><b>{l.name}</b><div className="muted small">{it?.company}{p > 1 ? ` · ${p} ${l.unit} per ${it?.packUnit || 'case'}` : ''}</div></div>
                  <div className="stepper">
                    <button aria-label="Less" onClick={() => setLine(l.itemId, { qty: Math.max(0, l.qty - p) })}>−</button>
                    <NumInput value={l.qty} aria-label={'Quantity of ' + l.name} onChange={n => setLine(l.itemId, { qty: n ?? 0 })} />
                    <button aria-label="More" onClick={() => setLine(l.itemId, { qty: l.qty + p })}>+</button>
                  </div>
                  <span className="muted small">{l.unit}</span>
                  {can('see_costs') && <label className="row gap"><span className="muted small">Cost</span><input className="qty-in" type="number" step="any" min="0" value={l.rate || ''} aria-label={'Cost of ' + l.name} onChange={e => setLine(l.itemId, { rate: numIn(e.target.value) })} /></label>}
                  {can('see_costs') && <b className="num iline-amt">{money(l.qty * l.rate)}</b>}
                  <button className="btn icon ghost" aria-label={'Remove ' + l.name} onClick={() => setDraft({ ...draft, lines: draft.lines.filter(x => x.itemId !== l.itemId) })}><Icon name="x" size={16} /></button>
                </div>
              </div>
            )
          })}</div>
        )}
        <div className="order-foot">
          <span>{can('see_costs') && <>Order total <b>{money(poTotal(draft.lines))}</b> </>}<small className="muted">{draft.lines.length} {draft.lines.length === 1 ? 'item' : 'items'}</small></span>
          <span className="row gap wrap">
            <button className="btn" onClick={() => (rec ? setDraft(null) : go('restock?tab=pos'))}>Cancel</button>
            <button className="btn primary" disabled={busy || !draft.lines.some(l => l.qty > 0)} onClick={save}>Save purchase order</button>
          </span>
        </div>
      </div>
    )
  }

  const po = rec!
  const sup = parties.find(p => p.id === po.partyId)
  const isOpen = poIsOpen(po)
  const isLate = isOpen && po.expected < today()
  const act = async (fn: () => Promise<unknown>, done: string) => { try { await fn(); toast(done) } catch (e) { toast((e as Error).message, 'bad') } }
  function send() {
    openMsg(sup, poText(biz, po, byId), `Purchase order ${po.no} from ${biz?.name ?? ''}`)
    void markPoSent(po)
  }
  return (
    <div>
      <PageHead back="restock?tab=pos" title={<>{po.no} <span className={'tag ' + PO_STATUS[po.status][1]}>{PO_STATUS[po.status][0]}</span></>}
        sub={<><a href={'#/party/' + po.partyId}>{po.partyName}</a> · ordered {fmtDate(po.date)} by {po.createdBy || 'the owner'}</>}
        actions={<>
          {isOpen && can('buy') && <button className="btn primary" onClick={() => go('receive/' + po.id)}><Icon name="box" /> Receive goods</button>}
          <button className="btn" onClick={() => printHtml(poHtml(biz, po, sup, byId))}><Icon name="print" /> Print</button>
          {po.status !== 'cancelled' && <button className="btn" onClick={send}><Icon name="share" /> {sendWord()}</button>}
        </>} />
      {isLate && <div className="banner bad"><Icon name="alert" /> This delivery was expected {fmtDate(po.expected)}, {nDays(daysBetween(po.expected, today()))} ago. Call the supplier, or close the order if nothing more is coming.</div>}
      {isOpen && !po.sentAt && <div className="banner info"><Icon name="share" /> Not sent to the supplier yet.</div>}
      <div className="stats">
        <Stat label="Needed by" value={fmtDate(po.expected)} sub={po.sentAt ? 'Sent ' + new Date(po.sentAt).toLocaleDateString() : 'Not sent yet'} tone={isLate ? 'bad' : undefined} />
        <Stat label="Received" value={`${fq(po.lines.reduce((a, l) => a + Math.min(l.qty, l.received), 0))} of ${fq(po.lines.reduce((a, l) => a + l.qty, 0))}`} sub={`${po.lines.filter(l => l.received >= l.qty).length} of ${po.lines.length} items complete`} />
        {can('see_costs') && <Stat label="Order total" value={money(po.estTotal)} sub="Before tax and freight" />}
        <Stat label="Credits to claim" value={money(claims.filter(c => c.status === 'open').reduce((a, c) => a + c.amount, 0))} sub={claims.length ? `${claims.length} problem${claims.length > 1 ? 's' : ''} logged` : 'No problems logged'} tone={claims.some(c => c.status === 'open') ? 'warn' : undefined} onClick={claims.length ? () => go('restock?tab=claims') : undefined} />
      </div>
      <div className="table-wrap"><table className="list">
        <thead><tr><th className="l">Item</th><th className="r">Ordered</th><th className="r">Received</th><th className="r">Still to come</th>{can('see_costs') && <><th className="r hide-sm">Cost</th><th className="r hide-sm">Amount</th></>}</tr></thead>
        <tbody>{po.lines.map(l => (
          <tr key={l.itemId}>
            <td className="l"><a href={'#/item/' + l.itemId}><b>{l.name}</b></a></td>
            <td className="r num">{fq(l.qty)} {l.unit}</td>
            <td className={'r num ' + (l.received >= l.qty ? 'good-t' : '')}>{fq(l.received)}{!!l.damaged && <small className="bad-t"> + {fq(l.damaged)} damaged</small>}</td>
            <td className={'r num ' + (isOpen && openQty(l) > 0 ? 'warn-t' : 'muted')}>{isOpen ? fq(openQty(l)) : '–'}</td>
            {can('see_costs') && <><td className="r num hide-sm">{money(l.rate)}</td><td className="r num hide-sm">{money(l.qty * l.rate)}</td></>}
          </tr>
        ))}</tbody>
      </table></div>
      {po.notes && <p className="hint mt">Note: {po.notes}</p>}
      {bills.length > 0 && <section className="card pad-card mt"><span className="lbl">Purchase bills made when goods were received</span>
        <div className="chips">{bills.map(b => <a key={b.id} className="chip-btn" href={'#/voucher/' + b.id}>{b.no} · {fmtDate(b.date)}{can('see_costs') ? ' · ' + money(b.totals.total) : ''}</a>)}</div></section>}
      {can('buy') && po.status !== 'cancelled' && (
        <div className="row gap wrap mt">
          {po.status === 'open' && !po.billIds.length && <button className="btn" onClick={() => setDraft(po)}><Icon name="edit" size={15} /> Edit order</button>}
          {po.status === 'part' && <button className="btn" onClick={() => act(() => closePo(po), 'Order closed. The rest is no longer counted as on its way.')}>Nothing more is coming: close order</button>}
          {isOpen && !po.billIds.length && <button className="btn danger-outline" onClick={() => act(() => cancelPo(po), 'Order cancelled')}>Cancel order</button>}
        </div>
      )}
    </div>
  )
}

// ---------- receiving at the back door ----------
type RLine = { itemId: string; name: string; unit: string; open: number; good: number; damaged: number; rate: number; batchNo: string; expiry: string; track: boolean }

export function Receive({ id }: { id: string }) {
  const biz = useBusiness()
  const items = useItems()
  const po = useLiveQuery(async () => (await db.pos.get(id)) ?? null, [id])
  const [lines, setLines] = useState<RLine[] | null>(null)
  const [info, setInfo] = useState({ date: today(), billNo: '', billedFull: false, photo: '', note: '' })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (lines || !po || !items.length) return
    const by = new Map(items.map(i => [i.id, i]))
    setLines(po.lines.filter(l => openQty(l) > 0).map(l => ({ itemId: l.itemId, name: l.name, unit: l.unit, open: openQty(l), good: openQty(l), damaged: 0, rate: l.rate, batchNo: '', expiry: '', track: !!by.get(l.itemId)?.trackBatch })))
  }, [po, items, lines])

  if (po === undefined || (po && !lines)) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>
  if (!po) return <Missing what="purchase order" />
  if (!poIsOpen(po)) return <Empty title={po.no + ' is already closed'}><p><a href={'#/po/' + po.id}>Open the order</a> to see what was received.</p></Empty>
  const rows = lines!
  const set = (itemId: string, patch: Partial<RLine>) => setLines(ls => ls && ls.map(l => (l.itemId === itemId ? { ...l, ...patch } : l)))
  const missing = (l: RLine) => Math.max(0, r2(l.open - l.good - l.damaged))
  const useBatches = !!biz?.features.batches, useExpiry = !!biz?.features.expiry
  const inStock = rows.reduce((a, l) => a + l.good * l.rate, 0)
  const damagedAmt = rows.reduce((a, l) => a + l.damaged * l.rate, 0)
  const missingAmt = rows.reduce((a, l) => a + missing(l) * l.rate, 0)
  const shortLines = rows.filter(l => missing(l) > 0).length
  const claimAmt = damagedAmt + (info.billedFull ? missingAmt : 0)
  const lotToday = 'R' + info.date.slice(2).replace(/-/g, '')

  async function save() {
    if (busy) return
    setBusy(true)
    try {
      const r = await receivePo(po!, rows.map(l => ({ itemId: l.itemId, good: l.good, damaged: l.damaged, rate: l.rate, batchNo: l.batchNo, expiry: l.expiry })), info)
      const owed = r.claims.reduce((a, c) => a + c.amount, 0)
      toast(`${r.bill ? 'Stock updated on ' + r.bill.no : 'Nothing was accepted'}${owed ? ` · ${money(owed)} to claim from ${po!.partyName}` : ''}`)
      go('po/' + po!.id)
    } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
  }

  return (
    <div className="receive">
      <PageHead back={'po/' + po.id} title={'Receive ' + po.no} sub={`${po.partyName} · check each line against what is on the truck`} />
      <div className="order-lines">{rows.map(l => {
        const m = missing(l)
        return (
          <div key={l.itemId} className={'iline card ' + (l.damaged > 0 ? 'bad' : m > 0 ? 'warn' : 'good')}>
            <div className="iline-main">
              <div className="grow"><b>{l.name}</b><div className="muted small">Expected {fq(l.open)} {l.unit}</div>
                {m > 0 && <div className="iline-why warn-t"><Icon name="alert" size={13} /> {fq(m)} {l.unit} did not arrive</div>}
                {l.good + l.damaged > l.open && <div className="iline-why info-t">More than was ordered</div>}</div>
              <label className="recv-q"><span className="lbl">Arrived good</span>
                <div className="stepper">
                  <button aria-label="Less" onClick={() => set(l.itemId, { good: Math.max(0, l.good - 1) })}>−</button>
                  <NumInput zero value={l.good} aria-label={'Good quantity of ' + l.name} onChange={n => set(l.itemId, { good: n ?? 0 })} />
                  <button aria-label="More" onClick={() => set(l.itemId, { good: l.good + 1 })}>+</button>
                </div></label>
              <label className="recv-q"><span className="lbl">Damaged</span>
                <div className="stepper">
                  <button aria-label="Less damaged" onClick={() => set(l.itemId, { damaged: Math.max(0, l.damaged - 1) })}>−</button>
                  <NumInput value={l.damaged} placeholder="0" aria-label={'Damaged quantity of ' + l.name} onChange={n => { const d = n ?? 0; set(l.itemId, { damaged: d, good: l.good + l.damaged >= l.open ? Math.max(0, r2(l.open - d)) : l.good }) }} />
                  <button aria-label="More damaged" onClick={() => set(l.itemId, { damaged: l.damaged + 1, good: Math.max(0, Math.min(l.good, l.open - l.damaged - 1)) })}>+</button>
                </div></label>
              {can('see_costs') && <label className="recv-q"><span className="lbl">Cost each</span><input className="qty-in" type="number" step="any" min="0" value={l.rate || ''} aria-label={'Cost of ' + l.name} onChange={e => set(l.itemId, { rate: numIn(e.target.value) })} /></label>}
            </div>
            {l.track && (useBatches || useExpiry) && l.good > 0 && (
              <div className="recv-lot">
                {useBatches && <label className="recv-q"><span className="lbl">Batch no.</span><input value={l.batchNo} placeholder="Code printed on the case" aria-label={'Batch no. of ' + l.name} onChange={e => set(l.itemId, { batchNo: e.target.value })} /></label>}
                {useExpiry && <label className="recv-q"><span className="lbl">Expiry</span><ExpiryInput value={l.expiry} onChange={v => set(l.itemId, { expiry: v })} /></label>}
                {useBatches && !l.batchNo && <button className="chip-btn" onClick={() => set(l.itemId, { batchNo: lotToday })}>No code on the case: use {lotToday}</button>}
              </div>
            )}
            <div className="row gap wrap recv-quick">
              <button className={'chip-btn' + (l.good === l.open && !l.damaged ? ' on' : '')} onClick={() => set(l.itemId, { good: l.open, damaged: 0 })}>All arrived</button>
              <button className={'chip-btn' + (l.good === 0 && !l.damaged ? ' on' : '')} onClick={() => set(l.itemId, { good: 0, damaged: 0 })}>None arrived</button>
            </div>
          </div>
        )
      })}</div>

      <section className="card pad-card">
        <div className="form-grid">
          <Field label="Supplier bill no." hint="The number on their invoice or packing slip"><input value={info.billNo} onChange={e => setInfo({ ...info, billNo: e.target.value })} /></Field>
          <Field label="Received on"><input type="date" value={info.date} max={today()} onChange={e => setInfo({ ...info, date: e.target.value })} /></Field>
          <Field label="Note" span={2}><input value={info.note} placeholder="Driver's name, what was wrong, who you told" onChange={e => setInfo({ ...info, note: e.target.value })} /></Field>
        </div>
        {shortLines > 0 && (
          <label className="check mb"><input type="checkbox" checked={info.billedFull} onChange={e => setInfo({ ...info, billedFull: e.target.checked })} />
            <span>Their bill charges for the full order<small className="hint"> Tick this and the missing goods become a credit they owe you. Leave it off if the rest is on back-order and will come later.</small></span></label>
        )}
        <PhotoInput value={info.photo} onChange={v => setInfo({ ...info, photo: v })} label="Photo of the damage or the packing slip" />
      </section>

      <div className="order-foot">
        <span className="recv-sum">
          <span>Into stock <b>{can('see_costs') ? money(inStock) : fq(rows.reduce((a, l) => a + l.good, 0)) + ' units'}</b></span>
          {claimAmt > 0 && <span className="bad-t">To claim back <b>{can('see_costs') ? money(claimAmt) : ''}</b></span>}
          {shortLines > 0 && !info.billedFull && <span className="warn-t">{shortLines} {shortLines === 1 ? 'item' : 'items'} still to come</span>}
        </span>
        <button className="btn primary" disabled={busy} onClick={save}><Icon name="check" /> Save what arrived</button>
      </div>
    </div>
  )
}

// ---------- credits suppliers owe back ----------
const lineList = (c: Claim) => c.lines.map(l => `${fq(l.qty)} ${l.unit} ${l.name}`).join(', ')

function Claims({ claims, parties, biz }: { claims: Claim[]; parties: Party[]; biz?: Business }) {
  const [show, setShow] = useState<Claim['status']>('open')
  const [closing, setClosing] = useState<{ c: Claim; as: 'credited' | 'dropped' } | null>(null)
  const [note, setNote] = useState('')
  const [photo, setPhoto] = useState('')
  const t = today()
  const open = claims.filter(c => c.status === 'open')
  const owed = open.reduce((a, c) => a + c.amount, 0)
  const oldest = open.length ? Math.max(...open.map(c => daysBetween(c.date, t))) : 0
  const got = claims.filter(c => c.status === 'credited').reduce((a, c) => a + c.amount, 0)
  const lost = claims.filter(c => c.status === 'dropped').reduce((a, c) => a + c.amount, 0)
  const list = claims.filter(c => c.status === show).sort((a, b) => (show === 'open' ? a.date.localeCompare(b.date) : b.closedAt - a.closedAt))
  const bySup = [...open.reduce((m, c) => m.set(c.partyName, (m.get(c.partyName) ?? 0) + c.amount), new Map<string, number>())].sort((a, b) => b[1] - a[1])

  async function close() {
    if (!closing) return
    try { await settleClaim(closing.c, closing.as, note); toast(closing.as === 'credited' ? 'Marked as credited' : 'Claim dropped'); setClosing(null); setNote('') } catch (e) { toast((e as Error).message, 'bad') }
  }

  return (
    <>
      <div className="stats">
        <Stat label="Suppliers owe you" value={money(owed)} sub={open.length ? `${open.length} open ${open.length === 1 ? 'claim' : 'claims'}` : 'Nothing waiting'} tone={owed ? 'warn' : 'good'} />
        <Stat label="Oldest open claim" value={open.length ? nDays(oldest) : '–'} sub={oldest > 30 ? 'Chase it before the next payment' : 'Take credits off the next payment'} tone={oldest > 30 ? 'bad' : undefined} />
        <Stat label="Credits received" value={money(got)} sub="Recovered so far" tone={got ? 'good' : undefined} />
        <Stat label="Given up" value={money(lost)} sub="Claims dropped" />
      </div>
      {bySup.length > 1 && <div className="chips mb">{bySup.map(([name, amt]) => <span key={name} className="chip warn">{name}: {money(amt)}</span>)}</div>}
      <div className="row gap wrap mb">
        <div className="seg sm">{(['open', 'credited', 'dropped'] as const).map(k => <button key={k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>{k === 'open' ? 'Open' : k === 'credited' ? 'Credited' : 'Dropped'}</button>)}</div>
      </div>
      {list.length === 0 && <Empty title={show === 'open' ? 'No supplier owes you a credit' : 'Nothing here yet'}>
        {show === 'open' && <p>When a delivery arrives short or damaged, record it while receiving the purchase order, or use “Log a problem” on a purchase bill. It stays here until the supplier's credit arrives.</p>}</Empty>}
      <div className="order-lines">{list.map(c => {
        const sup = parties.find(p => p.id === c.partyId)
        const age = daysBetween(c.date, t)
        return (
          <div key={c.id} className={'iline card ' + (c.status === 'open' ? (age > 30 ? 'bad' : 'warn') : c.status === 'credited' ? 'good' : '')}>
            <div className="iline-main">
              <div className="grow">
                <b><a href={'#/party/' + c.partyId}>{c.partyName}</a></b> <span className={'tag ' + (c.reason === 'damaged' ? 'bad' : 'warn')}>{claimReason(c.reason)}</span>
                <div className="small">{lineList(c)}</div>
                <div className="muted small">{fmtDate(c.date)}{c.status === 'open' ? ` · ${age} ${age === 1 ? 'day' : 'days'} open` : ''}{c.billId ? <> · <a href={'#/voucher/' + c.billId}>{c.billNo || 'purchase'}</a></> : c.billNo ? ' · ' + c.billNo : ''}{c.by ? ' · logged by ' + c.by : ''}</div>
                {c.note && <div className="muted small">{c.note}</div>}
                {c.status !== 'open' && <div className="small">{c.status === 'credited' ? 'Credited' : 'Dropped'} {new Date(c.closedAt).toLocaleDateString()}{c.closeNote ? ' · ' + c.closeNote : ''}</div>}
              </div>
              {c.photo && <button className="thumb" aria-label="See the photo" onClick={() => setPhoto(c.photo)}><img src={c.photo} alt="" /></button>}
              <b className="num iline-amt">{money(c.amount)}</b>
              {c.status === 'open' && (
                <span className="row gap wrap">
                  <button className="btn sm" onClick={() => openMsg(sup, claimText(biz?.name ?? '', c), `Credit request from ${biz?.name ?? ''}`)}><Icon name="share" size={15} /> Ask for the credit</button>
                  {can('buy') && <button className="btn sm primary" onClick={() => { setNote(''); setClosing({ c, as: 'credited' }) }}>Credit received</button>}
                  {can('buy') && <button className="btn sm ghost" onClick={() => { setNote(''); setClosing({ c, as: 'dropped' }) }}>Drop</button>}
                </span>
              )}
            </div>
          </div>
        )
      })}</div>
      {closing && (
        <Modal title={closing.as === 'credited' ? 'Credit received' : 'Drop this claim'} onClose={() => setClosing(null)}>
          <p>{closing.c.partyName} · {money(closing.c.amount)} · {lineList(closing.c)}</p>
          <Field label={closing.as === 'credited' ? 'Their credit memo no. (optional)' : 'Why it is being dropped'}><input autoFocus value={note} onChange={e => setNote(e.target.value)} /></Field>
          {closing.as === 'credited' && <p className="hint">If they gave the credit as a credit memo, enter it as a purchase return so the amount comes off what you owe them.</p>}
          <div className="modal-foot"><button className="btn" onClick={() => setClosing(null)}>Cancel</button><button className="btn primary" onClick={close}>{closing.as === 'credited' ? 'Mark as credited' : 'Drop claim'}</button></div>
        </Modal>
      )}
      {photo && <Modal title="Photo" onClose={() => setPhoto('')} wide><img className="photo-full" src={photo} alt="Photo taken when the goods were received" /></Modal>}
    </>
  )
}

/** Log a problem with a purchase that was already entered: pick the lines and how many were wrong. */
export function ClaimModal({ bill, onClose }: { bill: Voucher; onClose: () => void }) {
  const [reason, setReason] = useState<ClaimReason>('damaged')
  const [qtys, setQtys] = useState<Record<number, number>>({})
  const [note, setNote] = useState('')
  const [photo, setPhoto] = useState('')
  const [busy, setBusy] = useState(false)
  const lines = bill.lines.filter(l => !l.svc)
  const cost = (i: number) => { const l = lines[i]; const u = (l.qty || 0) + (l.free || 0); return u ? r2(l.amount / u) : l.rate }
  const amount = lines.reduce((a, _, i) => a + (qtys[i] ?? 0) * cost(i), 0)
  async function save() {
    if (busy) return
    setBusy(true)
    try {
      const c = await addClaim(bill, reason, lines.map((l, i) => ({ itemId: l.itemId, name: l.name, unit: l.unit, qty: qtys[i] ?? 0, rate: cost(i) })), note.trim(), photo)
      toast(`${money(c.amount)} to claim from ${c.partyName}`)
      onClose()
    } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
  }
  return (
    <Modal title="Log a problem with this delivery" onClose={onClose} wide>
      <Field label="What went wrong"><select value={reason} onChange={e => setReason(e.target.value as ClaimReason)}>{CLAIM_REASONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <div className="table-wrap flat mt"><table className="list">
        <thead><tr><th className="l">Item</th><th className="r">On the bill</th><th className="r">How many were wrong</th></tr></thead>
        <tbody>{lines.map((l, i) => (
          <tr key={i}><td className="l">{l.name}{l.batchNo ? <span className="muted small"> · {l.batchNo}</span> : ''}</td><td className="r num">{fq(l.qty)} {l.unit}</td>
            <td className="r"><input className="qty-in" type="number" min="0" max={l.qty} step="any" value={qtys[i] || ''} placeholder="0" aria-label={'Quantity wrong for ' + l.name} onChange={e => setQtys(q => ({ ...q, [i]: Math.min(l.qty, Math.max(0, numIn(e.target.value))) }))} /></td></tr>
        ))}</tbody>
      </table></div>
      <Field label="Note"><input value={note} placeholder="What you saw, who you told" onChange={e => setNote(e.target.value)} /></Field>
      <div className="mt"><PhotoInput value={photo} onChange={setPhoto} label="Photo of the problem" /></div>
      <p className="hint mt">This does not change your stock or what you owe. It keeps the amount in front of you until the supplier's credit arrives.</p>
      <div className="modal-foot"><span className="grow">{amount > 0 && <>To claim: <b>{money(amount)}</b></>}</span><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || amount <= 0} onClick={save}>Save claim</button></div>
    </Modal>
  )
}

// ---------- cost changes ----------
function PriceCheck({ changes }: { changes: CostChange[] }) {
  const [edit, setEdit] = useState<Record<string, { w?: number; r?: number; agreed?: boolean }>>({})
  const [busy, setBusy] = useState('')
  const up = changes.filter(c => c.pct > 0)
  const hit = up.reduce((a, c) => a + c.monthlyHit, 0)
  const val = (c: CostChange) => ({ w: edit[c.item.id]?.w ?? c.newWholesale, r: edit[c.item.id]?.r ?? c.newRetail, agreed: edit[c.item.id]?.agreed ?? true })
  const patch = (id: string, p: { w?: number; r?: number; agreed?: boolean }) => setEdit(e => ({ ...e, [id]: { ...e[id], ...p } }))
  const pct = (price: number, cost: number) => (price > 0 ? Math.round(((price - cost) / price) * 1000) / 10 : 0)
  async function run(c: CostChange, keep: boolean) {
    if (busy) return
    setBusy(c.item.id)
    try {
      if (keep) { await keepPrices(c); toast(`${c.item.name}: prices left as they are`) }
      else { const v = val(c); await applyPrices(c, v.w, v.r, v.agreed); toast(`${c.item.name}: prices updated`) }
    } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy('') }
  }
  async function all() {
    if (busy) return
    setBusy('all')
    try { for (const c of up) { const v = val(c); await applyPrices(c, v.w, v.r, v.agreed) } toast(`${up.length} ${up.length === 1 ? 'price' : 'prices'} updated`) } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy('') }
  }
  if (!changes.length) return <Empty title="No cost changes to review"><p>When a supplier's cost on a new purchase differs from the purchase before it, the item shows here with the selling prices that keep your margin.</p></Empty>
  return (
    <>
      <div className="stats">
        <Stat label="Costs went up" value={String(up.length)} sub={up.length ? 'Selling prices have not moved yet' : 'None'} tone={up.length ? 'warn' : 'good'} />
        <Stat label="Costs went down" value={String(changes.length - up.length)} sub="Room to sharpen prices, or keep the margin" />
        <Stat label="Margin lost each month" value={money(hit)} sub="If prices stay as they are, at the last 30 days' sales" tone={hit ? 'bad' : 'good'} />
      </div>
      {up.length > 1 && can('items') && <div className="row gap mb"><button className="btn primary" disabled={!!busy} onClick={all}><Icon name="tag" /> Update all {up.length} to keep margin</button></div>}
      <div className="order-lines">{changes.map(c => {
        const v = val(c)
        return (
          <div key={c.item.id} className={'iline card ' + (c.pct > 0 ? 'bad' : 'good')}>
            <div className="iline-main">
              <div className="grow">
                <b><a href={'#/item/' + c.item.id}>{c.item.name}</a></b> <span className={'tag ' + (c.pct > 0 ? 'bad' : 'good')}>{c.pct > 0 ? '+' : ''}{c.pct}% cost</span>
                <div className="small">Cost {money(c.oldCost)} → <b>{money(c.newCost)}</b> <span className="muted">· {c.supplierName || 'supplier'} · {fmtDate(c.date)}</span></div>
                <div className="small">Margin at today's wholesale price: {c.marginBefore}% → <b className={c.marginNow < c.marginBefore ? 'bad-t' : 'good-t'}>{c.marginNow}%</b>{c.monthlyHit > 0 && <span className="muted"> · costs you about {money(c.monthlyHit)} a month ({fq(c.sold30)} sold in 30 days)</span>}</div>
              </div>
              <label className="recv-q"><span className="lbl">Wholesale price</span><input className="qty-in" type="number" step="any" min="0" value={v.w || ''} aria-label={'New wholesale price of ' + c.item.name} onChange={e => patch(c.item.id, { w: numIn(e.target.value) })} />
                <span className="hint">was {money(c.item.wholesaleRate)} · {pct(v.w, c.newCost)}% margin</span></label>
              <label className="recv-q"><span className="lbl">Retail price</span><input className="qty-in" type="number" step="any" min="0" value={v.r || ''} aria-label={'New retail price of ' + c.item.name} onChange={e => patch(c.item.id, { r: numIn(e.target.value) })} />
                <span className="hint">was {money(c.item.saleRate)}</span></label>
            </div>
            {c.agreed.length > 0 && <label className="check mt"><input type="checkbox" checked={v.agreed} onChange={e => patch(c.item.id, { agreed: e.target.checked })} />
              <span>Also move the agreed price of {c.agreed.map(a => `${a.name} (${money(a.price)} → ${money(a.next)})`).join(', ')}</span></label>}
            {can('items') && <div className="row gap wrap mt">
              <button className="btn sm primary" disabled={!!busy} onClick={() => run(c, false)}>Update prices</button>
              <button className="btn sm" disabled={!!busy} onClick={() => run(c, true)}>Keep current prices</button>
            </div>}
          </div>
        )
      })}</div>
    </>
  )
}
