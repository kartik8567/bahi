import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { addDays, daysBetween, fmtDate, fmtExpiry, money, money0, monthsToExpiry, nDays, qty as fq, today } from '../lib/format'
import { useBalances, useBusiness, useItems, useParties, useStockByItem } from '../lib/hooks'
import { canMessage, whatsappLink } from '../lib/print'
import { region } from '../lib/region'
import { certAlerts } from '../lib/ustax'
import { Icon, go } from '../ui'
import { Meter, SplitBar, WeekChart, compact, type Day } from '../charts'
import { VoucherTable } from './Parties'
import { audit, can } from '../lib/auth'
import { backupJson, lastBackupAt } from '../lib/io'
import { onSync, type SyncState } from '../lib/sync'
import { chequeList, restockPlan } from '../lib/insights'
import { L, locale, useLang } from '../i18n'
import { reminderText } from './Collect'
import { collectRows, type CollectRow } from '../lib/collect'
import { countPlan } from '../lib/counts'
import { runSummary, shortOf, stops, type Stop } from '../lib/delivery'
import { costChanges, type CostChange } from '../lib/pricing'
import { payablesDue, poIsOpen } from '../lib/purchasing'

type Tone = 'bad' | 'warn' | 'info'
const RANK: Record<Tone, number> = { bad: 0, warn: 1, info: 2 }
const FLAG: Record<Tone, string> = { bad: 'Act now', warn: 'Watch', info: 'To do' }

/** Where a late customer stands, in two words. */
function chaseChip(r: CollectRow) {
  if (r.hold.held) return <span className="chip bad"><Icon name="lock" size={12} />On hold</span>
  if (r.todo === 'broken') return <span className="chip bad"><Icon name="alert" size={12} />Broken promise</span>
  if (r.todo === 'do') return <span className="chip warn"><Icon name="phone" size={12} />Contact today</span>
  if (r.todo === 'promised') return <span className="chip info"><Icon name="check" size={12} />Promised</span>
  return <span className="chip"><Icon name="clock" size={12} />Waiting</span>
}

/** How a delivery stop went. */
function stopChip(s: Stop) {
  const d = s.d
  if (!d) return <span className="chip"><Icon name="clock" size={12} />Waiting</span>
  const owed = shortOf(d).length > 0 && !d.creditId
  if (d.status === 'failed') return <span className="chip bad"><Icon name="x" size={12} />{owed ? 'Not delivered: credit memo needed' : 'Not delivered'}</span>
  if (d.status === 'partial') return <span className={'chip ' + (owed ? 'bad' : 'warn')}><Icon name="alert" size={12} />{owed ? 'Short: credit memo needed' : 'Short, credited'}</span>
  return <span className="chip good"><Icon name="check" size={12} />{d.status === 'pickup' ? 'Picked up' : 'Delivered'}</span>
}
const stopRank = (s: Stop) => (!s.d ? 1 : shortOf(s.d).length > 0 && !s.d.creditId ? 0 : s.d.status === 'partial' || s.d.status === 'failed' ? 2 : 3)

export default function Dashboard() {
  useLang()
  const biz = useBusiness()
  const items = useItems()
  const parties = useParties()
  const stock = useStockByItem()
  const balances = useBalances()
  const t = today()
  const monthStart = t.slice(0, 8) + '01'
  const lastMonthStart = (() => { const d = new Date(monthStart); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 10) })()
  const recent = useLiveQuery(() => db.vouchers.where('date').aboveOrEqual(lastMonthStart).toArray(), [lastMonthStart]) ?? []
  const live = recent.filter(v => v.status === 'final' && !v.deleted)
  const salesOn = (from: string, to: string) => live.filter(v => v.type === 'sale' && v.date >= from && v.date <= to)
  const todaySales = salesOn(t, t)
  const monthSales = salesOn(monthStart, t).reduce((a, v) => a + v.totals.total, 0)
  const sameDayLastMonth = addDays(lastMonthStart, Number(t.slice(8)) - 1)
  const lastMonthToDate = salesOn(lastMonthStart, sameDayLastMonth).reduce((a, v) => a + v.totals.total, 0)
  const collectedToday = live.filter(v => v.date === t).reduce((a, v) => a + (v.type === 'receipt' ? v.amount : v.type === 'sale' ? v.paid : 0), 0)

  const expiring = useLiveQuery(async () => {
    const rows = await db.stock.filter(s => s.qty > 0 && s.batchKey !== s.itemId).toArray()
    const out: { key: string; itemId: string; name: string; batchNo: string; expiry: string; qty: number }[] = []
    for (const r of rows) {
      const b = await db.batches.get(r.batchKey)
      if (!b?.expiry || monthsToExpiry(b.expiry) > 3) continue
      const it = await db.items.get(r.itemId)
      out.push({ key: r.batchKey, itemId: r.itemId, name: it?.name ?? '', batchNo: b.batchNo, expiry: b.expiry, qty: r.qty })
    }
    return out.sort((a, b) => a.expiry.localeCompare(b.expiry))
  }, [stock]) ?? []

  const receivable = parties.reduce((a, p) => a + Math.max(0, balances.get(p.id) ?? 0), 0)
  const payable = parties.reduce((a, p) => a + Math.max(0, -(balances.get(p.id) ?? 0)), 0)
  const latest = [...live].sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt).slice(0, 8)
  const week: Day[] = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(t, i - 6)
    const of = live.filter(v => v.date === d)
    return { label: i === 6 ? 'Today' : new Date(d + 'T00:00:00').toLocaleDateString(locale(), { weekday: 'short' }), today: i === 6,
      sales: of.filter(v => v.type === 'sale').reduce((a, v) => a + v.totals.total, 0),
      collected: of.reduce((a, v) => a + (v.type === 'receipt' ? v.amount : v.type === 'sale' ? v.paid : 0), 0) }
  })
  const weekSales = week.reduce((a, d) => a + d.sales, 0), weekCollected = week.reduce((a, d) => a + d.collected, 0)
  const bestDay = week.reduce((a, d) => (d.sales > a.sales ? d : a), week[0])
  const saleCount = useLiveQuery(() => db.vouchers.where('type').equals('sale').filter(v => !v.deleted).count(), []) ?? 0
  const stockIn = [...stock.values()].some(q => q > 0)
  const steps = [
    { done: items.length > 0, title: 'Add your items', hint: 'One by one, or import the Excel sheet you use today.', act: () => go('stock'), label: 'Add items', alt: () => go('settings'), altLabel: 'Import from Excel' },
    { done: parties.length > 0, title: 'Add customers and suppliers', hint: 'With any opening balance they owe you, or you owe them.', act: () => go('parties'), label: 'Add parties' },
    { done: stockIn, title: 'Bring stock in', hint: 'Enter a purchase bill, or set opening stock while importing.', act: () => go('new/purchase'), label: 'Purchase entry' },
    { done: saleCount > 0, title: 'Make your first bill', hint: 'Takes about 20 seconds once items and customers are in.', act: () => go('new/sale'), label: 'New sale' },
  ]
  const stepsDone = steps.filter(x => x.done).length
  const nextStep = steps.findIndex(x => !x.done)
  const chqRows = useLiveQuery(() => db.vouchers.where('type').anyOf('receipt', 'payment').toArray(), []) ?? []
  const chequesDue = chequeList(chqRows).filter(c => c.group === 'overdue' || c.group === 'today')
  const posAll = useLiveQuery(() => db.pos.toArray(), [])
  const openPos = useMemo(() => (posAll ?? []).filter(poIsOpen), [posAll])
  const latePos = openPos.filter(p => p.expected < t)
  const toOrder = useLiveQuery(() => restockPlan(items, stock, parties, openPos), [items, stock, parties, openPos]) ?? []
  const claimsOpen = (useLiveQuery(() => db.claims.where('status').equals('open').toArray(), []) ?? []).filter(c => !c.deleted)
  const work = useLiveQuery(() => collectRows(parties, biz), [parties, biz, balances]) ?? []
  const owing = work.filter(r => r.acct.overdue > 0.5)
  const overdueTotal = owing.reduce((a, r) => a + r.acct.overdue, 0)
  const age = work.reduce((a, r) => ({ current: a.current + r.acct.aging.current, d30: a.d30 + r.acct.aging.d30, d60: a.d60 + r.acct.aging.d60, over: a.over + r.acct.aging.d90 + r.acct.aging.over }), { current: 0, d30: 0, d60: 0, over: 0 })
  const chase = work.filter(r => r.todo === 'broken' || r.todo === 'do')
  const broken = work.filter(r => r.todo === 'broken').length
  const held = work.filter(r => r.hold.held).length
  const hikes = (useLiveQuery(() => (can('see_costs') ? costChanges(items, parties) : Promise.resolve([] as CostChange[])), [items, parties]) ?? []).filter(c => c.pct > 0)
  const countDue = (useLiveQuery(() => countPlan(items, stock), [items, stock]) ?? []).filter(r => r.due).length
  const run = useLiveQuery(() => stops(7), []) ?? []
  const toDeliver = run.filter(s => !s.d).length
  const needCredit = run.filter(s => s.d && shortOf(s.d).length && !s.d.creditId).length
  const deliveredN = run.filter(s => s.d && (s.d.status === 'delivered' || s.d.status === 'pickup')).length
  const troubleN = run.filter(s => s.d && (s.d.status === 'partial' || s.d.status === 'failed')).length
  const stopsShown = [...run].sort((a, b) => stopRank(a) - stopRank(b)).slice(0, 5)
  const todayRun = useLiveQuery(() => runSummary(t), [t])
  const due = useLiveQuery(() => payablesDue(parties), [parties, balances])
  const openOrders = useLiveQuery(() => db.orders.where('status').equals('open').filter(o => !o.deleted).toArray(), []) ?? []
  const [sync, setSync] = useState<SyncState | null>(null)
  useEffect(() => onSync(setSync), [])
  const [lastBk, setLastBk] = useState<number | null>(null)
  useEffect(() => { void lastBackupAt().then(setLastBk) }, [])
  const needBackup = saleCount > 0 && can('data') && lastBk !== null && Date.now() - lastBk > 7 * 86400000 && (!sync || sync.status === 'off')
  const certs = region().freeRate ? certAlerts(parties) : []
  const onClock = useLiveQuery(async () => (await db.punches.toArray()).filter(p => !p.deleted && !p.out).sort((a, b) => a.in - b.in), []) ?? []
  const soldToday = todaySales.reduce((a, v) => a + v.totals.total, 0)
  const usualDay = week.slice(0, 6).reduce((a, d) => a + d.sales, 0) / 6 // the six days before today
  const goods = items.filter(i => !i.service)
  const lowIds = new Set(toOrder.map(r => r.item.id))
  const outN = goods.filter(i => (stock.get(i.id) ?? 0) <= 0).length
  const lowN = goods.filter(i => (stock.get(i.id) ?? 0) > 0 && lowIds.has(i.id)).length
  const stockValue = goods.reduce((a, i) => a + Math.max(0, stock.get(i.id) ?? 0) * i.purchaseRate, 0)
  const soonest = [...toOrder].sort((a, b) => (a.stock <= 0 ? -1 : a.daysLeft ?? 9999) - (b.stock <= 0 ? -1 : b.daysLeft ?? 9999)).slice(0, 4)
  const claimTotal = claimsOpen.reduce((a, c) => a + c.amount, 0)
  const topHikes = [...hikes].sort((a, b) => b.monthlyHit - a.monthlyHit || b.pct - a.pct).slice(0, 3)
  const attention = [
    openOrders.length > 0 && can('orders') && { key: 'ord', tone: 'info', icon: 'clip', title: 'Orders to bill', value: String(openOrders.length), sub: openOrders.some(o => o.source === 'text' || o.source === 'usual') ? `${openOrders.filter(o => o.source === 'text' || o.source === 'usual').length} read from customers' messages` : 'Taken by salesmen, not yet invoiced', go: 'orders' },
    toDeliver > 0 && (can('orders') || can('sell')) && { key: 'dlv', tone: needCredit ? 'warn' : 'info', icon: 'truck', title: 'Stops to deliver', value: String(toDeliver), sub: needCredit ? `${needCredit} delivered short: credit memo needed` : 'Invoices with no delivery record yet', go: 'deliver' },
    overdueTotal > 0 && { key: 'collect', tone: 'bad', icon: 'wallet', title: 'Money to collect', value: money(overdueTotal), sub: chase.length ? `${chase.length} to contact today${broken ? ` · ${broken} broken ${broken === 1 ? 'promise' : 'promises'}` : ''}` : `${owing.length} ${owing.length === 1 ? 'customer is' : 'customers are'} late, all followed up`, go: 'collect' },
    held > 0 && { key: 'hold', tone: 'bad', icon: 'lock', title: 'On credit hold', value: String(held), sub: 'New invoices are blocked until they pay', go: 'collect?tab=owed' },
    chequesDue.length > 0 && { key: 'chq', tone: 'warn', icon: 'bank', title: 'Cheques to deposit', value: String(chequesDue.length), sub: money(chequesDue.reduce((a, c) => a + c.v.amount, 0)) + ' due today or earlier', go: 'collect?tab=cheques' },
    toOrder.length > 0 && { key: 'order', tone: 'warn', icon: 'cart', title: 'Items to order', value: String(toOrder.length), sub: toOrder.filter(r => r.why === 'out').length ? `${toOrder.filter(r => r.why === 'out').length} already out of stock` : toOrder.some(r => r.late) ? `${toOrder.filter(r => r.late).length} will run out before a delivery can arrive` : 'Running low', go: 'restock' },
    latePos.length > 0 && { key: 'po', tone: 'bad', icon: 'clock', title: 'Late from suppliers', value: String(latePos.length), sub: `${openPos.length} purchase ${openPos.length === 1 ? 'order' : 'orders'} open`, go: 'restock?tab=pos' },
    claimsOpen.length > 0 && can('buy') && { key: 'claim', tone: 'warn', icon: 'returns', title: 'Suppliers owe you', value: money(claimsOpen.reduce((a, c) => a + c.amount, 0)), sub: `${claimsOpen.length} open ${claimsOpen.length === 1 ? 'claim' : 'claims'} for short or damaged goods`, go: 'restock?tab=claims' },
    hikes.length > 0 && { key: 'price', tone: 'warn', icon: 'tag', title: 'Costs went up', value: String(hikes.length), sub: hikes.some(c => c.monthlyHit > 0) ? `Losing about ${money(hikes.reduce((a, c) => a + c.monthlyHit, 0))} a month at today's prices` : 'Selling prices have not moved yet', go: 'restock?tab=prices' },
    countDue > 0 && (can('stock_adjust') || can('items')) && { key: 'count', tone: 'info', icon: 'list', title: 'Due for counting', value: String(countDue), sub: 'A few a day keeps the books true', go: 'count' },
    biz?.features.expiry && expiring.length > 0 && { key: 'exp', tone: 'info', icon: 'clock', title: 'Expiring in 3 months', value: String(expiring.length), sub: 'Batches to sell fast or return', go: 'reports?tab=expiry' },
    certs.length > 0 && { key: 'cert', tone: certs.some(c => c.status !== 'expiring') ? 'bad' : 'warn', icon: 'alert', title: 'Resale certificates', value: String(certs.length), sub: [certs.filter(c => c.status === 'expired').length && `${certs.filter(c => c.status === 'expired').length} expired`, certs.filter(c => c.status === 'missing').length && `${certs.filter(c => c.status === 'missing').length} missing`, certs.filter(c => c.status === 'expiring').length && `${certs.filter(c => c.status === 'expiring').length} expiring soon`].filter(Boolean).join(', '), go: 'parties' },
  ].filter(Boolean) as { key: string; tone: Tone; icon: string; title: string; value: string; sub: string; go: string }[]
  attention.sort((a, b) => RANK[a.tone] - RANK[b.tone])
  const tally = (tone: Tone) => attention.filter(a => a.tone === tone).length

  function shareDay() {
    const sold = soldToday
    const text = L(
      `${biz?.name} · ${new Date().toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}\nSales: ${money(sold)} (${todaySales.length} bills)\nCollected: ${money(collectedToday)}\nTo collect: ${money(receivable)}${overdueTotal ? ` (${money(overdueTotal)} overdue)` : ''}\nTo pay: ${money(payable)}`,
      `${biz?.name} · ${new Date().toLocaleDateString('hi-IN', { day: 'numeric', month: 'short' })}\nबिक्री: ${money(sold)} (${todaySales.length} बिल)\nवसूली: ${money(collectedToday)}\nलेना बाकी: ${money(receivable)}${overdueTotal ? ` (${money(overdueTotal)} लेट)` : ''}\nदेना बाकी: ${money(payable)}`)
    window.open(canMessage(biz) ? whatsappLink(biz?.phone ?? '', text, { email: biz?.email, subject: `Day summary · ${biz?.name ?? ''}` }) : 'https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener')
  }
  const growth = lastMonthToDate ? Math.round(((monthSales - lastMonthToDate) / lastMonthToDate) * 100) : null

  return (
    <div className="dash">
      <header className="page-head">
        <div><h1>{biz?.name || 'Your business'}</h1><p className="sub">{new Date().toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p></div>
        <div className="ph-actions quick">
          {can('sell') && <button className="btn primary" onClick={() => go('new/sale')}><Icon name="bill" /> New sale <span className="kbd">Alt+N</span></button>}
          {can('buy') && <button className="btn" onClick={() => go('new/purchase')}><Icon name="cart" /> Purchase</button>}
          {can('money_in') && <button className="btn" onClick={() => go('new/receipt')}><Icon name="wallet" /> Payment in</button>}
          {can('money_out') && <button className="btn" onClick={() => go('new/payment')}>Payment out</button>}
          {saleCount > 0 && <button className="btn ghost" onClick={shareDay} title={region().freeRate ? "Send today's numbers to yourself by email or text" : "Send today's numbers to yourself on WhatsApp"}><Icon name="share" /> Day summary</button>}
        </div>
      </header>

      {stepsDone < steps.length && (
        <section className="card startcard">
          <div className="panel-head"><h3>Get started</h3><span className="muted small">{stepsDone} of {steps.length} done</span></div>
          <Meter value={stepsDone} max={steps.length} tone="good" label={stepsDone + ' of ' + steps.length + ' steps done'} />
          <ol className="steps">{steps.map((x, i) => (
            <li key={x.title} className={(x.done ? 'done ' : '') + (i === nextStep ? 'next' : '')}>
              <span className="step-mark" aria-hidden>{x.done ? '✓' : i + 1}</span>
              <span className="grow"><b>{x.title}</b><span className="muted small">{x.hint}</span></span>
              {!x.done && <span className="row gap">{x.alt && <button className="btn sm" onClick={x.alt}>{x.altLabel}</button>}<button className={'btn sm' + (i === nextStep ? ' primary' : '')} onClick={x.act}>{x.label}</button></span>}
            </li>
          ))}</ol>
        </section>
      )}

      {needBackup && (
        <div className="banner warn banner-row">
          <span className="grow">{lastBk ? 'Your last backup was ' + Math.floor((Date.now() - lastBk) / 86400000) + ' days ago.' : 'You have never saved a backup.'} A backup file protects your books if the phone or computer is lost.</span>
          <button className="btn sm primary" onClick={async () => { await backupJson(); await audit('data.backup', 'Full backup'); setLastBk(Date.now()) }}>Download backup now</button>
        </div>
      )}

      <div className="kpis">
        <button className="kpi h-blue" onClick={() => go('daybook')}>
          <span className="kpi-top">Today's sales<span className="kpi-ico"><Icon name="bill" size={17} /></span></span>
          <span className="kpi-val">{money(soldToday)}</span>
          <span className="kpi-sub">{todaySales.length} {todaySales.length === 1 ? 'bill' : 'bills'} · collected {money(collectedToday)}</span>
          {usualDay > 0 && <span className="kpi-foot"><Meter value={soldToday} max={usualDay} tone="info" label={Math.round((soldToday / usualDay) * 100) + '% of a usual day'} />{Math.round((soldToday / usualDay) * 100)}% of a usual day ({money0(usualDay)})</span>}
        </button>
        <button className="kpi h-violet" onClick={() => go('reports')}>
          <span className="kpi-top">This month<span className="kpi-ico"><Icon name="chart" size={17} /></span></span>
          <span className="kpi-val">{money(monthSales)}</span>
          <span className="kpi-sub">{growth === null ? 'Sales so far this month' : <><span className={'pill ' + (growth >= 0 ? 'good' : 'bad')}>{growth >= 0 ? '↑' : '↓'} {Math.abs(growth)}%</span>vs the same days last month</>}</span>
        </button>
        <button className="kpi h-aqua" onClick={() => go(can('money_in') || can('sell') ? 'collect' : 'parties')}>
          <span className="kpi-top">To collect<span className="kpi-ico"><Icon name="wallet" size={17} /></span></span>
          <span className="kpi-val">{money(receivable)}</span>
          <span className="kpi-sub">{overdueTotal > 0.5 ? <span className="pill bad"><Icon name="alert" size={12} />{money(overdueTotal)} overdue</span> : <span className="pill good"><Icon name="check" size={12} />Nothing overdue</span>}</span>
          {overdueTotal > 0.5 && receivable > 0 && <span className="kpi-foot"><Meter value={overdueTotal} max={receivable} tone="bad" label={Math.round((overdueTotal / receivable) * 100) + '% of it is late'} />{Math.round((overdueTotal / receivable) * 100)}% of it is late</span>}
        </button>
        <button className="kpi h-pink" onClick={() => go('parties')}>
          <span className="kpi-top">To pay<span className="kpi-ico"><Icon name="bank" size={17} /></span></span>
          <span className="kpi-val">{money(payable)}</span>
          <span className="kpi-sub">
            {due && due.overdue > 0.5 && <span className="pill bad"><Icon name="alert" size={12} />{money0(due.overdue)} overdue</span>}
            {due && due.soon > 0.5 && <span className="pill warn">{money0(due.soon)} due in 14 days</span>}
            {!(due && (due.overdue > 0.5 || due.soon > 0.5)) && 'Suppliers + customer advances'}
          </span>
        </button>
      </div>

      {saleCount > 0 && (
        <section aria-label="Needs your attention">
          <div className="sec-head">
            <h2>Needs you now</h2>
            <span className="sec-tally">
              {tally('bad') > 0 && <span className="pill bad"><Icon name="alert" size={12} />{tally('bad')} act now</span>}
              {tally('warn') > 0 && <span className="pill warn">{tally('warn')} to watch</span>}
              {tally('info') > 0 && <span className="pill info">{tally('info')} to do</span>}
            </span>
          </div>
          {attention.length > 0 ? (
            <div className="needs">
              {attention.map(a => (
                <button key={a.key} className={'need ' + a.tone} onClick={() => go(a.go)}>
                  <span className="need-ico"><Icon name={a.icon} size={18} /></span>
                  <span className="need-top">{a.title}<em className="need-flag">{FLAG[a.tone]}</em></span>
                  <b>{a.value}</b><small>{a.sub}</small>
                </button>
              ))}
            </div>
          ) : <div className="card allclear"><Icon name="check" /> All clear: nothing is late, low or about to expire.</div>}
        </section>
      )}

      {saleCount > 0 && (
        <div className="dash-2">
          <section className="card dcard">
            <div className="dcard-head">
              <div><h3>Sales and collections</h3><p>Last 7 days, day by day</p></div>
              <div className="keys">
                <span><i className="sw h-blue" />Sales <b>{money0(weekSales)}</b></span>
                <span><i className="sw h-aqua" />Collected <b>{money0(weekCollected)}</b></span>
              </div>
            </div>
            <WeekChart days={week} />
            <div className="dcard-foot">
              <span>{weekSales ? <>Best day: <b>{bestDay.label}</b> ({region().symbol}{compact(bestDay.sales)}) · collected {Math.round((weekCollected / weekSales) * 100)}% of what was sold</> : 'No sales in the last 7 days'}</span>
              {can('reports') && <a href="#/reports">Open reports →</a>}
            </div>
          </section>

          <section className="card dcard">
            <div className="dcard-head">
              <div><h3>Who owes you</h3><p>{receivable > 0.5 ? <>{money(receivable)} outstanding{overdueTotal > 0.5 ? ' · ' + money(overdueTotal) + ' of it late' : ''}</> : 'Nobody owes you anything right now'}</p></div>
            </div>
            <SplitBar parts={[
              { label: 'Not due yet', value: age.current, tone: 'good' }, { label: '1–30 days late', value: age.d30, tone: 'warn' },
              { label: '31–60', value: age.d60, tone: 'serious' }, { label: 'Over 60', value: age.over, tone: 'bad' },
            ]} />
            {owing.length === 0 ? <p className="muted ux">No overdue bills. Good going.</p> : (
              <ul className="dlist">{owing.slice(0, 5).map(r => (
                <li key={r.party.id}>
                  <a href={'#/party/' + r.party.id} className="grow"><b>{r.party.name}</b><span className="muted small ux">{r.acct.oldestDays > 0 ? nDays(r.acct.oldestDays) + ' late · ' : ''}{r.line}</span></a>
                  <span className="dl-right"><b className="num">{money(r.acct.overdue)}</b>{chaseChip(r)}</span>
                  {canMessage(r.party) && <a className="btn ghost icon sm" aria-label={'Remind ' + r.party.name} title="Send a reminder" target="_blank" rel="noreferrer"
                    href={whatsappLink(r.party.phone, reminderText(biz?.name ?? '', r.party.name, r.acct.overdue, r.acct.balance), { email: r.party.email, subject: `Payment reminder from ${biz?.name ?? ''}` })}><Icon name="share" size={15} /></a>}
                </li>
              ))}</ul>
            )}
            {work.length > 0 && <div className="dcard-foot"><span>{owing.length > 5 ? `${owing.length - 5} more late` : ''}</span><a href="#/collect">See everyone who owes you →</a></div>}
          </section>
        </div>
      )}

      {(items.length > 0 || parties.length > 0) && (
        <div className="ops">
          {(can('orders') || can('sell')) && (
            <section className="card dcard">
              <div className="dcard-head"><div><h3>Orders and deliveries</h3>
                <p>{todayRun && todayRun.stops > 0 ? `Today: ${todayRun.stops} ${todayRun.stops === 1 ? 'stop' : 'stops'} done${todayRun.collected > 0 ? ' · ' + money(todayRun.collected) + ' collected at the door' : ''}` : 'Wholesale invoices from the last 7 days'}</p></div></div>
              <div className="pipe ux">
                <a href="#/orders" className="h-violet"><b>{openOrders.length}</b><span>Orders to bill</span></a>
                <a href="#/deliver" className="h-blue"><b>{toDeliver}</b><span>To deliver</span></a>
                <a href="#/deliver" className="h-good"><b>{deliveredN}</b><span>Delivered</span></a>
                <a href="#/deliver" className={troubleN ? 'h-bad' : 'h-mute'}><b>{troubleN}</b><span>Short or refused</span></a>
              </div>
              {stopsShown.length === 0 ? <p className="muted">No wholesale invoices to deliver this week.</p> : (
                <ul className="dlist">{stopsShown.map(s => (
                  <li key={s.v.id}>
                    <a href={'#/deliver/' + s.v.id} className="grow"><b>{s.v.partyName}</b><span className="muted small">{s.v.no} · {money(s.v.totals.total)}</span></a>
                    {stopChip(s)}
                  </li>
                ))}</ul>
              )}
              <div className="dcard-foot"><span>{run.length > 5 ? `${run.length - 5} more stops` : ''}</span><a href="#/deliver">Open deliveries →</a></div>
            </section>
          )}

          {goods.length > 0 && (
            <section className="card dcard">
              <div className="dcard-head"><div><h3>Stock</h3><p>{goods.length} {goods.length === 1 ? 'item' : 'items'}{can('see_costs') ? ' · worth ' + money0(stockValue) + ' at cost' : ''}</p></div></div>
              <SplitBar fmt={n => String(n)} parts={[
                { label: 'In stock', value: goods.length - outN - lowN, tone: 'good' }, { label: 'Running low', value: lowN, tone: 'warn' }, { label: 'Out of stock', value: outN, tone: 'bad' },
              ]} />
              <h4 className="dsub">Running out first</h4>
              {soonest.length === 0 ? <p className="muted">Stock levels look fine.</p> : (
                <ul className="dlist">{soonest.map(r => (
                  <li key={r.item.id}>
                    <a href={'#/item/' + r.item.id} className="grow"><b>{r.item.name}</b>
                      <span className="muted small">{r.stock <= 0 ? 'Out of stock' : r.daysLeft === null ? 'Below its reorder level' : r.daysLeft < 1 ? 'Less than a day left' : `About ${nDays(Math.round(r.daysLeft))} left`}{r.onOrder > 0 ? ` · ${fq(r.onOrder)} on order` : ''}</span></a>
                    <span className="dl-right"><span className="num">{fq(r.stock)} {r.item.unit}</span>
                      <Meter value={r.stock <= 0 ? 0 : r.daysLeft ?? 7} max={14} tone={r.stock <= 0 || r.late ? 'bad' : 'warn'} label={r.stock <= 0 ? 'Out of stock' : 'Running low'} /></span>
                  </li>
                ))}</ul>
              )}
              {biz?.features.expiry && expiring.length > 0 && (
                <a className="dnote" href="#/reports?tab=expiry"><Icon name="clock" size={15} />
                  <span className="ux">{expiring.length} {expiring.length === 1 ? 'batch reaches' : 'batches reach'} expiry within 3 months. First:</span>
                  <b>{expiring[0].name}</b><span>{monthsToExpiry(expiring[0].expiry) < 0 ? 'already past' : fmtExpiry(expiring[0].expiry)}</span></a>
              )}
              <div className="dcard-foot"><span>{toOrder.length > 4 ? `${toOrder.length - 4} more to order` : ''}</span><a href="#/restock">Plan what to order →</a></div>
            </section>
          )}

          {(can('buy') || can('see_costs')) && (
            <section className="card dcard">
              <div className="dcard-head"><div><h3>Buying and margin</h3><p className="ux">Purchase orders, supplier credits and cost rises</p></div></div>
              <div className="pipe three ux">
                <a href="#/restock?tab=pos" className={latePos.length ? 'h-bad' : 'h-blue'}><b>{openPos.length}</b><span>{latePos.length ? `Purchase orders open · ${latePos.length} late` : 'Purchase orders open'}</span></a>
                <a href="#/restock?tab=claims" className={claimsOpen.length ? 'h-warn' : 'h-mute'}><b>{money0(claimTotal)}</b><span>Suppliers owe you</span></a>
                <a href="#/restock?tab=prices" className={hikes.length ? 'h-warn' : 'h-mute'}><b>{hikes.length}</b><span>{hikes.length === 1 ? 'Cost went up' : 'Costs went up'}</span></a>
              </div>
              {latePos.length === 0 && topHikes.length === 0 ? <p className="muted ux">Nothing late from suppliers, and no cost has gone up.</p> : (
                <ul className="dlist">
                  {latePos.slice(0, 2).map(po => (
                    <li key={po.id}>
                      <a href={'#/po/' + po.id} className="grow"><b>{po.partyName}</b><span className="muted small">{po.no} · was due {fmtDate(po.expected)}</span></a>
                      <span className="chip bad"><Icon name="clock" size={12} />{nDays(daysBetween(po.expected, t))} late</span>
                    </li>
                  ))}
                  {topHikes.map(c => (
                    <li key={c.item.id}>
                      <a href="#/restock?tab=prices" className="grow"><b>{c.item.name}</b>
                        <span className="muted small">Margin {Math.round(c.marginBefore)}% → {Math.round(c.marginNow)}%{c.monthlyHit > 0 ? ` · costs you about ${money0(c.monthlyHit)} a month` : ''}</span></a>
                      <span className="chip warn">↑ {Math.round(c.pct * 10) / 10}%</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="dcard-foot"><span /><a href="#/restock">Open buying →</a></div>
            </section>
          )}
        </div>
      )}

      {region().freeRate && onClock.length > 0 && (
        <section className="card team-strip">
          <span className="lbl">On the clock now</span>
          {onClock.slice(0, 8).map(p => (
            <span key={p.id} className="who-chip"><span className="avatar">{p.employeeName.slice(0, 1).toUpperCase()}</span>{p.employeeName}
              <small>since {new Date(p.in).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })}</small></span>
          ))}
          <a href="#/team">Open team →</a>
        </section>
      )}

      {latest.length > 0 && <section>
        <div className="sec-head"><h2>Recent activity</h2><a href="#/daybook" className="small">Open day book →</a></div>
        <VoucherTable vouchers={latest} />
      </section>}
    </div>
  )
}
