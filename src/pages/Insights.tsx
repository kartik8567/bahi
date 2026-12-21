import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { can } from '../lib/auth'
import { addDays, money, qty as fq, today } from '../lib/format'
import { useItems, useStockByItem } from '../lib/hooks'
import { monthlySales, stockAge, topBy, weekdaySales } from '../lib/insights'
import { Columns, HBars, SplitBar, compact, type Col } from '../charts'
import { Empty, go } from '../ui'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MODE_LABEL: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank', cheque: 'Cheque', card: 'Card' }

/** Pictures of the business: trends, rankings and how long stock has been sitting. */
export default function Insights() {
  const items = useItems()
  const stock = useStockByItem()
  const t = today()
  const since = addDays(t, -90)
  const all = useLiveQuery(() => db.vouchers.where('date').aboveOrEqual(addDays(t, -366)).toArray(), [t]) ?? []
  const live = all.filter(v => v.status === 'final' && !v.deleted)
  const age = useLiveQuery(() => stockAge(items, stock), [items, stock])
  const recent = live.filter(v => v.date >= since)
  const sales = recent.filter(v => v.type === 'sale')

  if (!live.some(v => v.type === 'sale')) return <Empty title="Charts appear after your first sales"><p>Make a few bills and this page fills with monthly trends, your best customers and items, and a view of slow-moving stock.</p></Empty>

  const months = monthlySales(live, 12)
  const monthCols: Col[] = months.map((m, i) => ({ label: MONTHS[Number(m.key.slice(5)) - 1], value: m.value, hot: i === months.length - 1 }))
  const thisM = months[months.length - 1].value, lastM = months[months.length - 2]?.value ?? 0
  const week = weekdaySales(recent)
  const weekMax = Math.max(...week)
  const weekCols: Col[] = week.map((v, i) => ({ label: WEEK[i], value: v, hot: v === weekMax && v > 0 }))
  const custs = topBy(sales.map(v => ({ key: v.partyId || 'walkin', label: v.partyName || 'Walk-in customers', value: v.totals.total })), 6)
  const itemMap = new Map(items.map(i => [i.id, i]))
  const lines = sales.flatMap(v => v.lines)
  const topItems = topBy(lines.map(l => ({ key: l.itemId, label: l.name, value: l.taxable })), 8)
  const brands = topBy(lines.map(l => ({ key: itemMap.get(l.itemId)?.company || 'Other', label: itemMap.get(l.itemId)?.company || 'Other', value: l.taxable })), 6)
  const total90 = sales.reduce((a, v) => a + v.totals.total, 0)

  // how money came in over the last 90 days
  const modes = new Map<string, number>()
  for (const v of recent) {
    if (v.type === 'receipt') modes.set(v.mode, (modes.get(v.mode) ?? 0) + v.amount)
    else if (v.type === 'sale' && v.paid > 0) modes.set(v.mode === 'credit' ? 'cash' : v.mode, (modes.get(v.mode === 'credit' ? 'cash' : v.mode) ?? 0) + v.paid)
  }
  const onCredit = sales.reduce((a, v) => a + Math.max(0, v.totals.total - v.paid), 0)
  const tones = ['good', 'info', 'warn', 'mute', 'mute'] as const
  const payParts = [...modes.entries()].sort((a, b) => b[1] - a[1]).map(([m, value], i) => ({ label: MODE_LABEL[m] ?? m, value, tone: tones[Math.min(i, 4)] as 'good' | 'info' | 'warn' | 'mute' | 'bad' }))
  if (onCredit > 0) payParts.push({ label: 'Left on credit', value: onCredit, tone: 'bad' as const })

  const ageCols: Col[] = (age?.buckets ?? []).map(b => ({ label: b.label, value: b.items, tone: b.tone, sub: can('see_costs') ? compact(b.value) : undefined }))

  return (
    <div className="insights">
      <div className="insgrid">
        <section className="card pad-card wide">
          <div className="panel-head"><h3>Sales, month by month</h3>
            <span className="muted small">{lastM > 0 ? `This month ${thisM >= lastM ? '+' : ''}${Math.round(((thisM - lastM) / lastM) * 100)}% vs last month so far` : 'Last 12 months'}</span></div>
          <Columns cols={monthCols} ariaLabel="Sales per month" height={190} />
        </section>

        <section className="card pad-card">
          <div className="panel-head"><h3>Which days are busy</h3><span className="muted small">Last 90 days</span></div>
          <Columns cols={weekCols} ariaLabel="Sales by weekday" height={130} />
        </section>

        <section className="card pad-card">
          <div className="panel-head"><h3>How money came in</h3><span className="muted small">Last 90 days</span></div>
          {payParts.length ? <SplitBar parts={payParts} /> : <p className="muted">No payments recorded yet.</p>}
        </section>

        <section className="card pad-card">
          <div className="panel-head"><h3>Best customers</h3><span className="muted small">{money(total90)} sold in 90 days</span></div>
          <HBars ariaLabel="Top customers" rows={custs.map(c => ({ ...c, sub: total90 ? Math.round((c.value / total90) * 100) + '% of sales' : '', onClick: c.key === 'walkin' ? undefined : () => go('party/' + c.key) }))} />
        </section>

        <section className="card pad-card">
          <div className="panel-head"><h3>Best-selling items</h3><span className="muted small">By sales value</span></div>
          <HBars ariaLabel="Top items" tone="info" rows={topItems.map(r => ({ ...r, onClick: () => go('item/' + r.key) }))} />
        </section>

        {brands.length > 1 && (
          <section className="card pad-card">
            <div className="panel-head"><h3>Sales by company</h3><span className="muted small">Which suppliers move most</span></div>
            <HBars ariaLabel="Sales by company" tone="warn" rows={brands} />
          </section>
        )}

        <section className="card pad-card wide">
          <div className="panel-head"><h3>How long has stock been sitting?</h3><span className="muted small">Items by days since last sold{can('see_costs') ? ' · stock value under each bar' : ''}</span></div>
          <Columns cols={ageCols} fmt={n => String(n)} height={130} ariaLabel="Items by days since last sold" />
          {age && age.dead.length > 0 && (
            <div className="dead">
              <h4>Not moving: think of a discount or return to supplier</h4>
              <ul className="plist">{age.dead.slice(0, 6).map(d => (
                <li key={d.item.id}><a href={'#/item/' + d.item.id} className="grow"><b>{d.item.name}</b><span className="muted small">{d.days === null ? 'Never sold' : `Last sold ${d.days} days ago`} · {fq(d.qty)} {d.item.unit} in stock</span></a>
                  {can('see_costs') && <span className="num">{money(d.value)}</span>}</li>
              ))}</ul>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
