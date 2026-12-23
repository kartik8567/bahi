import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, saveRecord } from '../lib/db'
import { actor, can, useSession } from '../lib/auth'
import { addDays, fmtDate, money, qty as fq, sym, today } from '../lib/format'
import { region } from '../lib/region'
import { useBalances, useBusiness, useItems, useParties, useStockByItem } from '../lib/hooks'
import {
  DAYS, NO_ORDER_REASONS, cancelOrder, dayReport, deleteRoute, logVisit, myRoutes, newOrder, newRoute, orderEstimate,
  orderTaxRate, peekOrderNo, pickList, quoteRate, saveOrder, saveRoute, weekday,
} from '../lib/orders'
import { openBills } from '../lib/post'
import { account, holdState } from '../lib/collect'
import { printHtml } from '../lib/print'
import type { Entry, Item, Order, OrderLine, Party, Route } from '../lib/types'
import { Empty, Field, Icon, Modal, PageHead, NumInput, Picker, Stat, Tabs, go, query, toast } from '../ui'

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
const seeAll = () => can('routes') || can('all_bills')

// ---------- salesman: today's route ----------
export function RouteToday() {
  const parties = useParties()
  const balances = useBalances()
  const { user } = useSession()
  const routes = useLiveQuery(() => myRoutes(), [user?.id]) ?? []
  const [routeId, setRouteId] = useState(query('route'))
  const route = routes.find(r => r.id === routeId) ?? routes[0]
  const date = today()
  const me = actor()
  const visits = useLiveQuery(() => db.visits.where('date').equals(date).filter(v => v.salesmanId === me.id).toArray(), [date, me.id]) ?? []
  const orders = useLiveQuery(() => db.orders.where('date').equals(date).filter(o => o.salesmanId === me.id && o.status !== 'cancelled').toArray(), [date, me.id]) ?? []
  const overdue = useLiveQuery(async () => {
    if (!route) return new Map<string, number>()
    const m = new Map<string, number>()
    for (const pid of route.partyIds) {
      const p = await db.parties.get(pid)
      if (!p) continue
      const e = await db.entries.where('partyId').equals(pid).toArray()
      m.set(pid, openBills(e, p.creditDays).bills.filter(b => b.overdueDays > 0).reduce((a, b) => a + b.open, 0))
    }
    return m
  }, [route?.id, route?.updatedAt]) ?? new Map<string, number>()
  const stops = (route?.partyIds ?? []).map(id => parties.find(p => p.id === id)).filter((p): p is Party => !!p)
  const visitOf = (pid: string) => visits.find(v => v.partyId === pid)
  const done = stops.filter(p => visitOf(p.id)).length
  const isToday = route?.days.includes(weekday(date))

  return (
    <div className="beat">
      <PageHead title="My route" sub={`${fmtDate(date)} · ${DAYS[weekday(date)]}`} />
      {routes.length === 0 ? (
        <Empty title="No route is set for you">{can('routes') ? <p>Plan routes in <a href="#/orders?tab=routes">Orders → Routes</a>.</p> : <p>Ask the office to put you on a route. You can still take an order for any party below.</p>}</Empty>
      ) : <>
        <div className="toolbar">
          <select value={route?.id} onChange={e => setRouteId(e.target.value)} aria-label="Route">
            {routes.map(r => <option key={r.id} value={r.id}>{r.name}{r.days.includes(weekday(date)) ? ' (today)' : r.days.length ? ' · ' + r.days.map(d => DAYS[d]).join(' ') : ''}</option>)}
          </select>
          {route && !isToday && route.days.length > 0 && <span className="chip warn">Not a {DAYS[weekday(date)]} route</span>}
        </div>
        <div className="stats">
          <Stat label="Visited" value={`${done} / ${stops.length}`} tone={done === stops.length && stops.length ? 'good' : undefined} meter={{ value: done, max: stops.length }} />
          <Stat label="Orders today" value={orders.length} sub={money(orders.reduce((a, o) => a + o.estTotal, 0))} />
          <Stat label="Overdue on this route" value={money([...overdue.values()].reduce((a, b) => a + b, 0))} tone="warn" />
        </div>
        <ol className="stops">
          {stops.map((p, i) => {
            const vis = visitOf(p.id)
            const od = overdue.get(p.id) ?? 0
            return (
              <li key={p.id} className={'stop' + (vis ? ' done' : '')}>
                <button className="stop-main" onClick={() => go(`order/new?party=${p.id}&route=${route!.id}`)}>
                  <span className="stop-no">{i + 1}</span>
                  <span className="stop-body">
                    <b>{p.name}</b>
                    <small className="muted">{[p.city, p.address].filter(Boolean).join(' · ')}</small>
                    <span className="chips">
                      {(balances.get(p.id) ?? 0) > 0 && <span className="chip">Due {money(balances.get(p.id) ?? 0)}</span>}
                      {od > 0 && <span className="chip bad">Overdue {money(od)}</span>}
                      {vis?.outcome === 'order' && <span className="chip info">Ordered {money(vis.amount)}</span>}
                      {vis?.outcome === 'payment' && <span className="chip info">Paid {money(vis.amount)}</span>}
                      {vis?.outcome === 'no_order' && <span className="chip warn">No order · {vis.reason}</span>}
                    </span>
                  </span>
                </button>
                {p.phone && <a className="btn sm ghost" href={'tel:' + p.phone.replace(/\s/g, '')} aria-label={'Call ' + p.name}>Call</a>}
              </li>
            )
          })}
        </ol>
      </>}
      <h3 className="sec">Party not on this route?</h3>
      <Picker items={parties.filter(p => p.type !== 'supplier')} label={p => `${p.name} ${p.city} ${p.phone}`} placeholder="Search any customer…"
        onPick={p => go(`order/new?party=${p.id}&route=${route?.id ?? ''}`)}
        render={p => <div className="opt"><span>{p.name}<small> {p.city}</small></span><small>{money(balances.get(p.id) ?? 0)}</small></div>} />
    </div>
  )
}

// ---------- order form (phone first) ----------
export function OrderForm({ id }: { id: string }) {
  const biz = useBusiness()
  const items = useItems()
  const stock = useStockByItem()
  const balances = useBalances()
  const [o, setO] = useState<Order | null>(null)
  const [no, setNo] = useState('')
  const [party, setParty] = useState<Party | null>(null)
  const [noOrder, setNoOrder] = useState(false)
  const [busy, setBusy] = useState(false)
  const me = actor()
  const canRate = can('sell') || can('routes')

  useEffect(() => {
    ;(async () => {
      if (id === 'new') {
        const p = await db.parties.get(query('party'))
        if (!p) return go('beat')
        setParty(p); setO(newOrder(p, query('route'))); setNo(await peekOrderNo())
      } else {
        const ord = await db.orders.get(id)
        if (!ord) return go('orders')
        setO(ord); setNo(ord.no); setParty((await db.parties.get(ord.partyId)) ?? null)
      }
    })()
  }, [id])

  const entries = useLiveQuery(() => party ? db.entries.where('partyId').equals(party.id).toArray() : Promise.resolve([] as Entry[]), [party?.id]) ?? []
  const overdue = party ? openBills(entries, party.creditDays).bills.filter(b => b.overdueDays > 0).reduce((a, b) => a + b.open, 0) : 0
  // what this party usually buys: most frequent items across past orders and invoices
  const usual = useLiveQuery(async () => {
    if (!party) return [] as string[]
    const count = new Map<string, number>()
    await db.moves.filter(m => m.partyId === party.id && m.type === 'sale').each(m => count.set(m.itemId, (count.get(m.itemId) ?? 0) + 1))
    await db.orders.where('partyId').equals(party.id).each(x => x.lines.forEach(l => count.set(l.itemId, (count.get(l.itemId) ?? 0) + 1)))
    return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k]) => k)
  }, [party?.id]) ?? []

  if (!o || !party || !biz) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>
  const open = o.status === 'open'
  const editable = open && (o.salesmanId === me.id || can('routes') || me.role === 'owner')
  const setLine = (i: number, p: Partial<OrderLine>) => setO(x => x && { ...x, lines: x.lines.map((l, j) => j === i ? { ...l, ...p } : l) })

  async function add(it: Item) {
    const at = o!.lines.findIndex(l => l.itemId === it.id)
    if (at >= 0) return setLine(at, { qty: o!.lines[at].qty + 1 })
    const rate = await quoteRate(it, party!)
    setO(x => x && { ...x, lines: [...x.lines, { itemId: it.id, name: it.name, unit: it.unit, qty: 1, free: 0, rate, discPct: 0, gstRate: orderTaxRate(it, party!, biz) }] })
  }
  async function save() {
    if (busy) return
    setBusy(true)
    try {
      const saved = await saveOrder(o!)
      toast(`Order ${saved.no} saved · ${money(saved.estTotal)}`)
      go(o!.routeId || query('route') ? `beat?route=${o!.routeId}` : 'orders')
    } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
  }
  async function markNoOrder(reason: string) {
    await logVisit({ routeId: o!.routeId, partyId: party!.id, partyName: party!.name, outcome: 'no_order', reason })
    toast(`${party!.name}: no order (${reason})`)
    go(`beat?route=${o!.routeId}`)
  }
  const est = orderEstimate(o.lines)
  const usualItems = usual.map(id => items.find(i => i.id === id)).filter((i): i is Item => !!i && !o.lines.some(l => l.itemId === i.id))

  return (
    <div className="order-form">
      <PageHead back={o.routeId ? `beat?route=${o.routeId}` : 'orders'} title={<>{party.name} {o.status !== 'open' && <span className={'tag ' + (o.status === 'billed' ? 'good' : 'bad')}>{o.status}</span>}</>}
        sub={[no, party.city, o.salesmanName && o.salesmanName !== me.name ? 'by ' + o.salesmanName : ''].filter(Boolean).join(' · ')}
        actions={<>
          {open && can('sell') && o.no && <button className="btn primary" onClick={() => go(`new/sale?order=${o.id}`)}>Make invoice</button>}
          {o.invoiceId && <button className="btn" onClick={() => go('voucher/' + o.invoiceId)}>Invoice {o.invoiceNo}</button>}
        </>} />
      <div className="chips mb">
        <span className="chip">Balance {money(balances.get(party.id) ?? 0)}</span>
        {overdue > 0 && <span className="chip bad">Overdue {money(overdue)}</span>}
        {holdState(party, account(entries, party.creditDays).oldestDays, biz).held && <span className="chip bad">On credit hold: the invoice will need payment or a manager</span>}
        {party.creditLimit > 0 && <span className="chip">Limit {money(party.creditLimit)}</span>}
      </div>
      {o.shortNote && <div className="banner bad">Short when billed: {o.shortNote}</div>}
      {o.rawText && <details className="card rawmsg"><summary>{o.source === 'usual' ? 'Repeat of their usual order' : 'Read from their message'}</summary><p>{o.rawText}</p></details>}
      {id === 'new' && (
        <div className="row gap wrap mb">
          {can('money_in') && <button className="btn" onClick={() => go(`new/receipt?party=${party.id}&visit=${o.routeId || '-'}`)}><Icon name="wallet" /> Collect payment</button>}
          <button className="btn" onClick={() => setNoOrder(x => !x)}>No order…</button>
        </div>
      )}
      {noOrder && (
        <div className="card pad reasons">
          <span className="lbl">Why no order?</span>
          <div className="chips">{NO_ORDER_REASONS.map(r => <button key={r} className="btn sm" onClick={() => markNoOrder(r)}>{r}</button>)}</div>
        </div>
      )}
      {editable && <>
        <Picker items={items} label={i => `${i.name} ${i.company} ${i.barcode}`} placeholder="Add item: type a name or scan…" onPick={add}
          render={i => { const s = stock.get(i.id) ?? 0; return <div className="opt"><span>{i.name}<small> {i.company}</small></span><small className={s <= 0 ? 'bad-t' : s <= i.reorderLevel ? 'warn-t' : 'good-t'}>{s <= 0 ? 'Out' : fq(s) + ' ' + i.unit}</small></div> }} />
        {usualItems.length > 0 && (
          <div className="usual"><span className="lbl">Usually orders</span>
            <div className="chips">{usualItems.map(i => <button key={i.id} className="chip-btn" onClick={() => add(i)}>+ {i.name}</button>)}</div>
          </div>
        )}
      </>}
      {o.lines.length === 0 ? <Empty title="No items yet" /> : (
        <div className="order-lines">
          {o.lines.map((l, i) => {
            const s = stock.get(l.itemId) ?? 0
            return (
              <div key={l.itemId} className="oline card">
                <div className="oline-head">
                  <b>{l.name}</b>
                  {editable && <button className="btn icon ghost" aria-label={'Remove ' + l.name} onClick={() => setO(x => x && { ...x, lines: x.lines.filter((_, j) => j !== i) })}><Icon name="x" size={16} /></button>}
                </div>
                <div className="oline-meta muted small">
                  <span className={s < l.qty + l.free ? 'bad-t' : ''}>Stock {fq(s)} {l.unit}</span> · {sym()}{l.rate.toFixed(2)} + {l.gstRate}% {region().taxName}
                </div>
                <div className="oline-ctrl">
                  <div className="stepper">
                    <button disabled={!editable} aria-label="Less" onClick={() => setLine(i, { qty: Math.max(0, l.qty - 1) })}>−</button>
                    <NumInput disabled={!editable} value={l.qty} onChange={n => setLine(i, { qty: n ?? 0 })} aria-label="Quantity" />
                    <button disabled={!editable} aria-label="More" onClick={() => setLine(i, { qty: l.qty + 1 })}>+</button>
                  </div>
                  {biz.features.freeQty && <label className="mini">Free<NumInput disabled={!editable} value={l.free} onChange={n => setLine(i, { free: n ?? 0 })} /></label>}
                  {canRate && <label className="mini">Rate<NumInput disabled={!editable} value={l.rate} onChange={n => setLine(i, { rate: n ?? 0 })} /></label>}
                  {me.maxDiscPct > 0 && <label className="mini">Disc %<NumInput disabled={!editable} value={l.discPct} onChange={n => setLine(i, { discPct: n ?? 0 })} /></label>}
                  <b className="num">{money(l.qty * l.rate * (1 - (l.discPct || 0) / 100) * (1 + l.gstRate / 100))}</b>
                </div>
              </div>
            )
          })}
        </div>
      )}
      <Field label="Note for the office"><input disabled={!editable} value={o.notes} placeholder="Delivery time, scheme asked for…" onChange={e => setO(x => x && { ...x, notes: e.target.value })} /></Field>
      <div className="order-foot">
        <span>Estimate <b>{money(est)}</b> <small className="muted">{region().freeRate && o.lines.every(l => !l.gstRate) ? 'no ' : 'incl. '}{region().taxName} · {o.lines.length} {o.lines.length === 1 ? 'item' : 'items'}</small></span>
        {editable && <button className="btn primary" disabled={busy || !o.lines.length} onClick={save}>{o.no ? 'Save changes' : 'Save order'}</button>}
        {open && o.no && (o.salesmanId === me.id || can('routes')) && <button className="btn ghost" onClick={async () => { try { await cancelOrder(o); toast('Order cancelled'); go('orders') } catch (e) { toast((e as Error).message, 'bad') } }}>Cancel order</button>}
      </div>
    </div>
  )
}

// ---------- office: orders, routes, visits ----------
type Tab = 'open' | 'done' | 'routes' | 'visits'
export function OrdersPage() {
  const [tab, setTab] = useState<Tab>((query('tab') as Tab) || 'open')
  const tabs: [Tab, string][] = [['open', 'Open orders'], ['done', 'Billed & cancelled'], ...(can('routes') ? [['routes', 'Routes'], ['visits', 'Visits']] as [Tab, string][] : [])]
  return (
    <div>
      <PageHead title="Orders" sub="Orders from customers' messages and from the field, waiting to be invoiced"
        actions={<>
          {(can('orders') || can('sell')) && <button className="btn primary" onClick={() => go('intake')}><Icon name="clip" /> Read a text order</button>}
          {can('orders') && <button className="btn" onClick={() => go('beat')}>My route</button>}
        </>} />
      <div className="toolbar"><Tabs value={tab} onChange={setTab} tabs={tabs} /></div>
      {tab === 'open' && <OrderList status="open" />}
      {tab === 'done' && <OrderList status="done" />}
      {tab === 'routes' && can('routes') && <Routes />}
      {tab === 'visits' && can('routes') && <Visits />}
    </div>
  )
}

function OrderList({ status }: { status: 'open' | 'done' }) {
  const routes = useLiveQuery(() => db.routes.filter(r => !r.deleted).toArray(), []) ?? []
  const [routeId, setRouteId] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [pick, setPick] = useState<Order[] | null>(null)
  const me = actor()
  const orders = useLiveQuery(async () => {
    const all = status === 'open' ? await db.orders.where('status').equals('open').toArray()
      : await db.orders.where('date').aboveOrEqual(addDays(today(), -60)).filter(o => o.status !== 'open').toArray()
    return all.filter(o => seeAll() || o.salesmanId === me.id).sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no))
  }, [status, me.id]) ?? []
  const shown = orders.filter(o => !routeId || o.routeId === routeId)
  const chosen = shown.filter(o => sel.has(o.id))
  const toggle = (id: string) => setSel(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  return (
    <div>
      <div className="row gap wrap mb">
        <select style={{ width: 'auto' }} value={routeId} onChange={e => setRouteId(e.target.value)}><option value="">All routes</option>{routes.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        {status === 'open' && shown.length > 0 && <>
          <button className="btn" onClick={() => setPick(chosen.length ? chosen : shown)}><Icon name="print" /> Pick list ({chosen.length || shown.length})</button>
          <span className="muted small">Value {money(shown.reduce((a, o) => a + o.estTotal, 0))}</span>
        </>}
      </div>
      {shown.length === 0 ? <Empty title={status === 'open' ? 'No open orders' : 'Nothing in the last 60 days'} /> : (
        <div className="card table-wrap"><table className="list">
          <thead><tr>{status === 'open' && <th><input type="checkbox" aria-label="Select all" checked={chosen.length === shown.length} onChange={() => setSel(chosen.length === shown.length ? new Set() : new Set(shown.map(o => o.id)))} /></th>}
            <th className="l">Order</th><th className="l">Date</th><th className="l">Party</th><th className="l hide-sm">Salesman</th><th className="r">Items</th><th className="r">Estimate</th><th className="l">{status === 'open' ? '' : 'Result'}</th></tr></thead>
          <tbody>{shown.map(o => (
            <tr key={o.id}>
              {status === 'open' && <td><input type="checkbox" aria-label={'Select ' + o.no} checked={sel.has(o.id)} onChange={() => toggle(o.id)} /></td>}
              <td className="l mono click" onClick={() => go('order/' + o.id)}>{o.no}</td><td className="l">{fmtDate(o.date)}</td>
              <td className="l click" onClick={() => go('order/' + o.id)}><b>{o.partyName}</b>{o.source === 'text' && <span className="tag info">From a message</span>}{o.source === 'usual' && <span className="tag info">Usual order</span>}{o.notes && <div className="muted small">{o.notes}</div>}</td>
              <td className="l hide-sm">{o.salesmanName || 'Owner'}</td><td className="r num">{o.lines.length}</td><td className="r num">{money(o.estTotal)}</td>
              <td className="l">{status === 'open'
                ? can('sell') && <button className="btn sm primary" onClick={() => go(`new/sale?order=${o.id}`)}>Make invoice</button>
                : o.status === 'billed' ? <a href={'#/voucher/' + o.invoiceId}>{o.invoiceNo}</a> : <span className="tag bad">Cancelled</span>}
                {o.shortNote && <div className="warn-t small">Short: {o.shortNote}</div>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {pick && <PickList orders={pick} onClose={() => setPick(null)} />}
    </div>
  )
}

function PickList({ orders, onClose }: { orders: Order[]; onClose: () => void }) {
  const rows = useLiveQuery(() => pickList(orders), [orders]) ?? []
  const biz = useBusiness()
  function print() {
    const body = rows.map(r => `<tr><td>${esc(r.rack)}</td><td class="l">${esc(r.name)}</td><td>${fq(r.qty)}${r.free ? ' + ' + fq(r.free) : ''} ${esc(r.unit)}</td><td>${fq(r.stock)}</td><td>${r.short ? '<b>' + fq(r.short) + '</b>' : ''}</td><td>${r.orders}</td><td></td></tr>`).join('')
    printHtml(`<!doctype html><html><head><meta charset="utf-8"><title>Pick list</title><style>
      @page{size:A4;margin:10mm} body{font:12px system-ui,sans-serif} h1{font-size:16px;margin:0 0 4px} table{width:100%;border-collapse:collapse;margin-top:8px}
      th,td{border:1px solid #333;padding:4px 6px;text-align:center} th{background:#eee} .l{text-align:left}</style></head><body>
      <h1>${esc(biz?.name)} · Pick list</h1><div>${fmtDate(today())} · ${orders.length} ${orders.length === 1 ? 'order' : 'orders'}: ${orders.map(o => esc(o.no) + ' ' + esc(o.partyName)).join(', ')}</div>
      <table><thead><tr><th>Rack</th><th class="l">Item</th><th>Pick (qty + free)</th><th>In stock</th><th>Short</th><th>Orders</th><th>✓</th></tr></thead><tbody>${body}</tbody></table></body></html>`)
  }
  return (
    <Modal title={`Pick list · ${orders.length} ${orders.length === 1 ? 'order' : 'orders'}`} onClose={onClose} wide>
      <div className="table-wrap"><table className="list">
        <thead><tr><th className="l">Rack</th><th className="l">Item</th><th className="r">Pick</th><th className="r">In stock</th><th className="r">Short</th></tr></thead>
        <tbody>{rows.map(r => (
          <tr key={r.itemId}><td className="l">{r.rack}</td><td className="l">{r.name}<div className="muted small">{r.orders} {r.orders === 1 ? 'order' : 'orders'}</div></td>
            <td className="r num">{fq(r.qty)}{r.free ? ` + ${fq(r.free)}` : ''} {r.unit}</td><td className="r num">{fq(r.stock)}</td>
            <td className={'r num ' + (r.short ? 'bad-t' : '')}>{r.short ? fq(r.short) : ''}</td></tr>
        ))}</tbody>
      </table></div>
      <div className="modal-foot"><button className="btn" onClick={onClose}>Close</button><button className="btn primary" onClick={print}><Icon name="print" /> Print</button></div>
    </Modal>
  )
}

function Routes() {
  const routes = useLiveQuery(() => db.routes.filter(r => !r.deleted).sortBy('name'), []) ?? []
  const parties = useParties()
  const users = useLiveQuery(() => db.users.toArray(), []) ?? []
  const biz = useBusiness()
  const [edit, setEdit] = useState<Route | null>(null)
  const onRoute = new Set(routes.flatMap(r => r.partyIds))
  const customers = parties.filter(p => p.type !== 'supplier')
  const off = customers.filter(p => !onRoute.has(p.id))
  return (
    <div>
      <div className="row gap wrap mb">
        <button className="btn primary" onClick={() => setEdit(newRoute())}><Icon name="plus" /> New route</button>
        <label className="check"><input type="checkbox" checked={!!biz?.visitGps} onChange={async () => { if (biz) { await saveRecord('business', { ...biz, visitGps: !biz.visitGps }); toast(biz.visitGps ? 'Visit location off' : 'Visit location on') } }} />
          Record the salesman's location when a visit is logged</label>
      </div>
      {biz?.visitGps && <p className="muted small">Tell your salesmen: their phone asks for location permission, and the location is saved only at the moment they log a visit, never in between.</p>}
      {routes.length === 0 ? <Empty title="No routes yet"><p>A route is the list of parties one salesman visits on set days, in order. Example: "Rishikesh Monday".</p></Empty> : (
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Route</th><th className="l">Days</th><th className="l">Salesmen</th><th className="r">Parties</th></tr></thead>
          <tbody>{routes.map(r => (
            <tr key={r.id} className="click" onClick={() => setEdit(r)}>
              <td className="l"><b>{r.name}</b>{r.notes && <div className="muted small">{r.notes}</div>}</td>
              <td className="l">{r.days.length ? r.days.map(d => DAYS[d]).join(', ') : <span className="muted">Any day</span>}</td>
              <td className="l">{r.salesmanIds.length ? r.salesmanIds.map(id => users.find(u => u.id === id)?.name ?? '?').join(', ') : <span className="muted">Anyone</span>}</td>
              <td className="r num">{r.partyIds.length}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {off.length > 0 && <p className="muted small mt">{off.length} customers are on no route: {off.slice(0, 6).map(p => p.name).join(', ')}{off.length > 6 ? '…' : ''}</p>}
      {edit && <RouteEditor route={edit} routes={routes} onClose={() => setEdit(null)} />}
    </div>
  )
}

function RouteEditor({ route, routes, onClose }: { route: Route; routes: Route[]; onClose: () => void }) {
  const [r, setR] = useState<Route>(() => structuredClone(route))
  const parties = useParties()
  const users = useLiveQuery(async () => (await db.users.toArray()).filter(u => u.active && !u.deleted && (u.role === 'owner' || u.perms.includes('orders'))), []) ?? []
  const [confirmDel, setConfirmDel] = useState(false)
  const set = (p: Partial<Route>) => setR(x => ({ ...x, ...p }))
  const isNew = !routes.some(x => x.id === route.id)
  const elsewhere = (pid: string) => routes.find(x => x.id !== r.id && x.partyIds.includes(pid))
  const move = (i: number, d: number) => { const a = [...r.partyIds]; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; set({ partyIds: a }) }
  async function save() {
    if (r.name.trim().length < 2) return toast('Name the route', 'bad')
    try { await saveRoute(r); toast(`Route ${r.name} saved`); onClose() } catch (e) { toast((e as Error).message, 'bad') }
  }
  const moving = r.partyIds.filter(elsewhere)
  return (
    <Modal title={isNew ? 'New route' : 'Edit route'} onClose={onClose} wide>
      <div className="form-grid">
        <Field label="Route name" span={2}><input autoFocus value={r.name} placeholder="Rishikesh Monday" onChange={e => set({ name: e.target.value })} /></Field>
        <Field label="Notes" span={2}><input value={r.notes} onChange={e => set({ notes: e.target.value })} /></Field>
        <div className="field span4"><span className="lbl">Days</span>
          <div className="seg sm">{DAYS.map((d, i) => <button key={d} className={r.days.includes(i) ? 'on' : ''} onClick={() => set({ days: r.days.includes(i) ? r.days.filter(x => x !== i) : [...r.days, i].sort() })}>{d}</button>)}</div>
        </div>
        <div className="field span4"><span className="lbl">Salesmen {users.length === 0 && <span className="muted">(turn on staff logins to assign people)</span>}</span>
          <div className="chips">{users.map(u => <label key={u.id} className="check"><input type="checkbox" checked={r.salesmanIds.includes(u.id)} onChange={() => set({ salesmanIds: r.salesmanIds.includes(u.id) ? r.salesmanIds.filter(x => x !== u.id) : [...r.salesmanIds, u.id] })} /> {u.name}</label>)}</div>
        </div>
      </div>
      <h4 className="sec">Parties, in visiting order</h4>
      <Picker items={parties.filter(p => p.type !== 'supplier' && !r.partyIds.includes(p.id))} label={p => `${p.name} ${p.city}`} placeholder="Add a party to this route…"
        onPick={p => set({ partyIds: [...r.partyIds, p.id] })}
        render={p => <div className="opt"><span>{p.name}<small> {p.city}</small></span><small>{elsewhere(p.id) ? 'on ' + elsewhere(p.id)!.name : ''}</small></div>} />
      <ol className="route-list">{r.partyIds.map((pid, i) => {
        const p = parties.find(x => x.id === pid)
        return (
          <li key={pid}><span><b>{p?.name ?? 'Removed party'}</b> <small className="muted">{p?.city}</small>{elsewhere(pid) && <small className="warn-t"> · moves from {elsewhere(pid)!.name}</small>}</span>
            <span className="row gap"><button className="btn icon ghost" aria-label="Up" onClick={() => move(i, -1)}>↑</button><button className="btn icon ghost" aria-label="Down" onClick={() => move(i, 1)}>↓</button>
              <button className="btn icon ghost" aria-label="Remove" onClick={() => set({ partyIds: r.partyIds.filter(x => x !== pid) })}><Icon name="x" size={16} /></button></span></li>
        )
      })}</ol>
      {moving.length > 0 && <p className="warn-t small">{moving.length} {moving.length === 1 ? 'party moves' : 'parties move'} off another route when you save.</p>}
      <div className="modal-foot">
        {!isNew && (confirmDel ? <button className="btn danger" onClick={async () => { await deleteRoute(route); toast('Route deleted'); onClose() }}>Delete route</button>
          : <button className="btn ghost" onClick={() => setConfirmDel(true)}>Delete…</button>)}
        <button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save route</button>
      </div>
    </Modal>
  )
}

function Visits() {
  const [date, setDate] = useState(today())
  const data = useLiveQuery(() => dayReport(date), [date])
  const [who, setWho] = useState('')
  const list = useMemo(() => (data?.visits ?? []).filter(v => !who || v.salesmanId === who), [data, who])
  return (
    <div>
      <div className="row gap wrap mb">
        <input type="date" style={{ width: 'auto' }} value={date} onChange={e => setDate(e.target.value)} aria-label="Date" />
        <button className="btn sm" onClick={() => setDate(addDays(date, -1))}>← Day before</button>
        {date !== today() && <button className="btn sm" onClick={() => setDate(today())}>Today</button>}
      </div>
      {!data ? <div className="loading">Loading…</div> : data.people.length === 0 ? <Empty title={`No route activity on ${fmtDate(date)}`} /> : <>
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Salesman</th><th className="r">Planned</th><th className="r">Visited</th><th className="r">With order</th><th className="r">Productive</th><th className="r">Order value</th><th className="r">Collected</th></tr></thead>
          <tbody>{data.people.map(p => (
            <tr key={p.id} className={'click' + (who === p.id ? ' sel' : '')} onClick={() => setWho(w => w === p.id ? '' : p.id)}>
              <td className="l"><b>{p.name}</b></td><td className="r num">{p.planned || '—'}</td><td className="r num">{p.visited}</td><td className="r num">{p.productive}</td>
              <td className={'r num ' + (p.visited && p.productive / p.visited < 0.5 ? 'warn-t' : '')}>{p.visited ? Math.round((p.productive / p.visited) * 100) + '%' : '—'}</td>
              <td className="r num">{money(p.orderValue)}</td><td className="r num">{money(p.collected)}</td>
            </tr>
          ))}</tbody>
        </table></div>
        <h3 className="sec">Calls {who && <button className="link" onClick={() => setWho('')}>show everyone</button>}</h3>
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Time</th><th className="l">Salesman</th><th className="l">Party</th><th className="l">Result</th><th className="l hide-sm">Where</th></tr></thead>
          <tbody>{list.map(v => (
            <tr key={v.id}>
              <td className="l">{new Date(v.at).toLocaleTimeString(region().locale, { hour: '2-digit', minute: '2-digit' })}</td><td className="l">{v.salesmanName || 'Owner'}</td><td className="l">{v.partyName}</td>
              <td className="l">{v.outcome === 'order' ? <a href={'#/order/' + v.orderId}>Order {money(v.amount)}</a> : v.outcome === 'payment' ? `Payment ${money(v.amount)}` : <span className="warn-t">No order · {v.reason}</span>}</td>
              <td className="l hide-sm">{v.geo ? <a target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${v.geo.lat},${v.geo.lng}`}>Map (±{v.geo.acc} m)</a> : <span className="muted">—</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </>}
    </div>
  )
}
