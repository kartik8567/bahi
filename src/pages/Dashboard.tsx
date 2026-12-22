import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { addDays, fmtExpiry, money, monthsToExpiry, qty as fq, today } from '../lib/format'
import { useBalances, useBusiness, useItems, useParties, useStockByItem } from '../lib/hooks'
import { openBills } from '../lib/post'
import { canMessage, whatsappLink } from '../lib/print'
import { region } from '../lib/region'
import { certAlerts } from '../lib/ustax'
import { Icon, Stat, go } from '../ui'
import { DayBars, Meter, compact, type Day } from '../charts'
import { VoucherTable } from './Parties'
import { audit, can } from '../lib/auth'
import { backupJson, lastBackupAt } from '../lib/io'
import { onSync, type SyncState } from '../lib/sync'
import { chequeList, restockPlan } from '../lib/insights'
import { L, locale, useLang } from '../i18n'
import { reminderText } from './Collect'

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

  const dues = useLiveQuery(async () => {
    const custs = (await db.parties.toArray()).filter(p => p.type !== 'supplier' && !p.deleted)
    const out: { id: string; name: string; phone: string; email: string; overdue: number; oldest: number; balance: number }[] = []
    for (const p of custs) {
      const entries = await db.entries.where('partyId').equals(p.id).toArray()
      const { bills } = openBills(entries, p.creditDays)
      const od = bills.filter(b => b.overdueDays > 0)
      const balance = entries.reduce((a, e) => a + e.amount, 0)
      const dated = od.filter(b => !b.voucherId.startsWith('open:'))
      if (od.length && balance > 0) out.push({ id: p.id, name: p.name, phone: p.phone, email: p.email, overdue: od.reduce((a, b) => a + b.open, 0), oldest: dated.length ? Math.max(...dated.map(b => b.overdueDays)) : -1, balance })
    }
    return out.sort((a, b) => b.overdue - a.overdue)
  }, [balances]) ?? []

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
  const overdueTotal = dues.reduce((a, d) => a + d.overdue, 0)
  const reorder = items.filter(i => i.reorderLevel > 0 && (stock.get(i.id) ?? 0) <= i.reorderLevel)
    .sort((a, b) => (stock.get(a.id) ?? 0) - (stock.get(b.id) ?? 0))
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
  const toOrder = useLiveQuery(() => restockPlan(items, stock, parties), [items, stock, parties]) ?? []
  const openOrders = useLiveQuery(() => db.orders.where('status').equals('open').filter(o => !o.deleted).toArray(), []) ?? []
  const [sync, setSync] = useState<SyncState | null>(null)
  useEffect(() => onSync(setSync), [])
  const [lastBk, setLastBk] = useState<number | null>(null)
  useEffect(() => { void lastBackupAt().then(setLastBk) }, [])
  const needBackup = saleCount > 0 && can('data') && lastBk !== null && Date.now() - lastBk > 7 * 86400000 && (!sync || sync.status === 'off')
  const certs = region().freeRate ? certAlerts(parties) : []
  const clockedIn = useLiveQuery(async () => (await db.punches.toArray()).filter(p => !p.deleted && !p.out).length, []) ?? 0
  const attention = [
    overdueTotal > 0 && { key: 'collect', tone: 'bad', icon: 'wallet', title: 'Money to collect', value: money(overdueTotal), sub: `${dues.length} ${dues.length === 1 ? 'customer is' : 'customers are'} late`, go: 'collect' },
    chequesDue.length > 0 && { key: 'chq', tone: 'warn', icon: 'bank', title: 'Cheques to deposit', value: String(chequesDue.length), sub: money(chequesDue.reduce((a, c) => a + c.v.amount, 0)) + ' due today or earlier', go: 'collect?tab=cheques' },
    toOrder.length > 0 && { key: 'order', tone: 'warn', icon: 'cart', title: 'Items to order', value: String(toOrder.length), sub: toOrder.filter(r => r.why === 'out').length ? `${toOrder.filter(r => r.why === 'out').length} already out of stock` : 'Running low', go: 'restock' },
    biz?.features.expiry && expiring.length > 0 && { key: 'exp', tone: 'info', icon: 'clock', title: 'Expiring in 3 months', value: String(expiring.length), sub: 'Batches to sell fast or return', go: 'reports?tab=expiry' },
    certs.length > 0 && { key: 'cert', tone: certs.some(c => c.status !== 'expiring') ? 'bad' : 'warn', icon: 'alert', title: 'Resale certificates', value: String(certs.length), sub: [certs.filter(c => c.status === 'expired').length && `${certs.filter(c => c.status === 'expired').length} expired`, certs.filter(c => c.status === 'missing').length && `${certs.filter(c => c.status === 'missing').length} missing`, certs.filter(c => c.status === 'expiring').length && `${certs.filter(c => c.status === 'expiring').length} expiring soon`].filter(Boolean).join(', '), go: 'parties' },
    region().freeRate && clockedIn > 0 && { key: 'clock', tone: 'info', icon: 'clock', title: 'On the clock now', value: String(clockedIn), sub: 'Open the team page to see who', go: 'team' },
    openOrders.length > 0 && can('orders') && { key: 'ord', tone: 'info', icon: 'clip', title: 'Orders to bill', value: String(openOrders.length), sub: 'Taken by salesmen, not yet invoiced', go: 'orders' },
  ].filter(Boolean) as { key: string; tone: string; icon: string; title: string; value: string; sub: string; go: string }[]

  function shareDay() {
    const sold = todaySales.reduce((a, v) => a + v.totals.total, 0)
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

      {saleCount > 0 && (attention.length > 0 ? (
        <div className="attention" aria-label="Needs your attention">
          {attention.map(a => (
            <button key={a.key} className={'att ' + a.tone} onClick={() => go(a.go)}>
              <span className="att-top"><Icon name={a.icon} size={16} /> {a.title}</span>
              <b>{a.value}</b><small>{a.sub}</small>
            </button>
          ))}
        </div>
      ) : <div className="card allclear"><Icon name="check" /> All clear: nothing is late, low or about to expire.</div>)}

      <div className="stats">
        <Stat label="Today's sales" value={money(todaySales.reduce((a, v) => a + v.totals.total, 0))} sub={`${todaySales.length} ${todaySales.length === 1 ? 'bill' : 'bills'} · collected ${money(collectedToday)}`} onClick={() => go('daybook')} />
        <Stat label="This month" value={money(monthSales)} sub={growth === null ? 'Sales so far' : `${growth >= 0 ? '+' : ''}${growth}% vs same days last month`} tone={growth !== null && growth < 0 ? 'warn' : undefined} onClick={() => go('reports')} />
        <Stat label="To collect" value={money(receivable)} sub={overdueTotal ? `${money(overdueTotal)} overdue` : 'Nothing overdue'} tone={overdueTotal ? 'bad' : 'good'} onClick={() => go('parties')} />
        <Stat label="To pay" value={money(payable)} sub="Suppliers + customer advances" onClick={() => go('parties')} />
      </div>

      {saleCount > 0 && <section className="card weekcard">
        <div className="panel-head"><h3>Last 7 days</h3><span className="muted small"><i className="dot seg-good" />Sales <i className="dot mark" />Collected</span></div>
        <div className="weekgrid">
          <DayBars days={week} />
          <div className="weeksum">
            <div><span className="muted small">Sales</span><b>{money(weekSales)}</b></div>
            <div><span className="muted small">Collected</span><b>{money(weekCollected)}</b></div>
            <div><span className="muted small">Best day</span><b>{weekSales ? bestDay.label + ' · ' + compact(bestDay.sales) : '–'}</b></div>
          </div>
        </div>
      </section>}

      {(items.length > 0 || parties.length > 0) && <div className="grid3">
        <section className="card panel">
          <div className="panel-head"><h3>Collect today</h3><span className="muted small">Overdue customers</span></div>
          {dues.length === 0 ? <p className="muted pad">No overdue bills. Good going.</p> : (
            <ul className="plist">{dues.slice(0, 7).map(d => (
              <li key={d.id}>
                <a href={'#/party/' + d.id} className="grow"><b>{d.name}</b><span className="muted small">{d.oldest < 0 ? 'Opening balance unpaid' : `Oldest bill ${d.oldest} days late`}</span></a>
                <span className="num bad-t">{money(d.overdue)}</span>
                {canMessage(d) && <a className="btn ghost icon sm" aria-label={'Remind ' + d.name} target="_blank" rel="noreferrer"
                  href={whatsappLink(d.phone, reminderText(biz?.name ?? '', d.name, d.overdue, d.balance), { email: d.email, subject: `Payment reminder from ${biz?.name ?? ''}` })}><Icon name="share" size={15} /></a>}
              </li>
            ))}</ul>
          )}
          {dues.length > 0 && <a className="panel-foot" href="#/collect">See everyone who owes you →</a>}
        </section>
        <section className="card panel">
          <div className="panel-head"><h3>Reorder</h3><span className="muted small">At or below reorder level</span></div>
          {reorder.length === 0 ? <p className="muted pad">Stock levels look fine.</p> : (
            <ul className="plist">{reorder.slice(0, 7).map(i => (
              <li key={i.id}><a href={'#/item/' + i.id} className="grow"><b>{i.name}</b><span className="muted small">{i.company} · reorder at {i.reorderLevel}</span></a>
                <span className={'num ' + ((stock.get(i.id) ?? 0) <= 0 ? 'bad-t' : 'warn-t')}>{fq(stock.get(i.id) ?? 0)} {i.unit}</span></li>
            ))}</ul>
          )}
          {reorder.length > 0 && <a className="panel-foot" href="#/restock">Plan what to order →</a>}
        </section>
        {biz?.features.expiry ? (
          <section className="card panel">
            <div className="panel-head"><h3>Expiring soon</h3><span className="muted small">Next 3 months</span></div>
            {expiring.length === 0 ? <p className="muted pad">No batches close to expiry.</p> : (
              <ul className="plist">{expiring.slice(0, 7).map(e => (
                <li key={e.key}><a href={'#/item/' + e.itemId} className="grow"><b>{e.name}</b><span className="muted small">Batch {e.batchNo} · {fq(e.qty)} left</span></a>
                  <span className={'num ' + (monthsToExpiry(e.expiry) < 0 ? 'bad-t' : 'warn-t')}>{monthsToExpiry(e.expiry) < 0 ? 'Expired' : fmtExpiry(e.expiry)}</span></li>
              ))}</ul>
            )}
            {expiring.length > 0 && <a className="panel-foot" href="#/reports?tab=expiry">Plan expiry returns to suppliers →</a>}
          </section>
        ) : can('see_costs') && (
          <section className="card panel">
            <div className="panel-head"><h3>Stock value</h3></div>
            <p className="pad big-num">{money(items.reduce((a, i) => a + Math.max(0, stock.get(i.id) ?? 0) * i.purchaseRate, 0))}</p>
          </section>
        )}
      </div>}

      {latest.length > 0 && <>
        <div className="panel-head spaced"><h3>Recent activity</h3><a href="#/daybook" className="small">Open day book →</a></div>
        <VoucherTable vouchers={latest} />
      </>}
    </div>
  )
}
