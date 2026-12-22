import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { can } from '../lib/auth'
import { money, qty as fq } from '../lib/format'
import { useBusiness, useItems, useParties, useStockByItem } from '../lib/hooks'
import { restockPlan, RESTOCK_COVER, RESTOCK_WINDOW, type RestockRow } from '../lib/insights'
import { whatsappLink } from '../lib/print'
import { region } from '../lib/region'
import { L } from '../i18n'
import { Meter } from '../charts'
import { Empty, Icon, PageHead, Stat, go, numIn } from '../ui'

export const RESTOCK_KEY = 'bahi.restock'

export function orderText(bizName: string, rows: { name: string; qty: number; unit: string }[]) {
  const list = rows.map((r, i) => `${i + 1}. ${r.name} – ${r.qty} ${r.unit}`).join('\n')
  return L(`Order from ${bizName}:\n${list}\nPlease confirm availability and rate. Thank you.`, `${bizName} की ओर से ऑर्डर:\n${list}\nकृपया उपलब्धता और रेट बताएँ। धन्यवाद।`)
}

export default function Restock() {
  const biz = useBusiness()
  const items = useItems()
  const parties = useParties()
  const stock = useStockByItem()
  const plan = useLiveQuery(() => restockPlan(items, stock, parties), [items, stock, parties])
  const [qtys, setQtys] = useState<Record<string, number>>({})
  const [off, setOff] = useState<Set<string>>(new Set())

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

  function buy(g: { id: string; rows: RestockRow[] }) {
    sessionStorage.setItem(RESTOCK_KEY, JSON.stringify({ partyId: g.id === '-' ? '' : g.id, lines: pick(g.rows).map(r => ({ itemId: r.item.id, qty: q(r) })) }))
    go('new/purchase?restock=1')
  }
  function share(g: { id: string; rows: RestockRow[] }) {
    const sup = parties.find(p => p.id === g.id)
    const phone = sup?.phone ?? ''
    const text = orderText(biz?.name ?? '', pick(g.rows).map(r => ({ name: r.item.name, qty: q(r), unit: r.item.unit })))
    window.open(phone || (region().freeRate && sup?.email) ? whatsappLink(phone, text, { email: sup?.email, subject: `Order from ${biz?.name ?? ''}` }) : 'https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener')
  }

  return (
    <div>
      <PageHead title="What to order" sub={`Worked out from the last ${RESTOCK_WINDOW} days of sales. Quantities cover about ${RESTOCK_COVER} days.`} />
      <div className="stats">
        <Stat label="Items to order" value={String(plan.length)} sub={plan.length ? 'Running low or below reorder level' : 'Stock looks fine'} tone={plan.length ? 'warn' : 'good'} />
        <Stat label="Already out" value={String(out)} sub={out ? 'Sales are being missed' : 'None'} tone={out ? 'bad' : 'good'} />
        <Stat label="Suppliers" value={String(groups.filter(g => g.id !== '-').length)} sub="Usual supplier of each item" />
        {can('see_costs') && <Stat label="Approx. cost" value={money(plan.reduce((a, r) => a + q(r) * r.lastCost, 0))} sub={`At last purchase rates, before ${region().freeRate ? 'sales tax' : region().taxName}`} />}
      </div>

      {plan.length === 0 && <Empty title="Nothing to order right now"><p>When an item sells fast and its stock will not last about 10 days, or falls to its reorder level, it appears here with a suggested quantity.</p></Empty>}

      {groups.map(g => (
        <section key={g.id} className="card restock-group">
          <div className="panel-head">
            <div><h3>{g.name}</h3><span className="muted small">{g.rows.length} {g.rows.length === 1 ? 'item' : 'items'}{can('see_costs') && estimate(pick(g.rows)) > 0 ? ' · about ' + money(estimate(pick(g.rows))) : ''}</span></div>
            <div className="row gap">
              <button className="btn sm" disabled={!pick(g.rows).length} onClick={() => share(g)}><Icon name="share" size={15} /> {region().freeRate ? 'Email or text order' : 'Send on WhatsApp'}</button>
              {can('buy') && <button className="btn sm primary" disabled={!pick(g.rows).length} onClick={() => buy(g)}><Icon name="cart" size={15} /> Make purchase entry</button>}
            </div>
          </div>
          <div className="table-wrap flat"><table className="list">
            <thead><tr><th className="c"></th><th className="l">Item</th><th className="r">In stock</th><th className="r hide-sm">Sells / day</th><th className="l hide-sm">Lasts</th><th className="r">Order</th></tr></thead>
            <tbody>{g.rows.map(r => {
              const on = !off.has(r.item.id)
              return (
                <tr key={r.item.id} className={on ? '' : 'dim-row'}>
                  <td className="c"><input type="checkbox" checked={on} aria-label={'Include ' + r.item.name} onChange={() => setOff(s => { const n = new Set(s); if (n.has(r.item.id)) n.delete(r.item.id); else n.add(r.item.id); return n })} /></td>
                  <td className="l"><a href={'#/item/' + r.item.id}><b>{r.item.name}</b></a><br /><span className="muted small">{r.item.company}{r.why === 'out' ? ' · out of stock' : ''}</span></td>
                  <td className={'r num ' + (r.stock <= 0 ? 'bad-t' : '')}>{fq(r.stock)} {r.item.unit}</td>
                  <td className="r num hide-sm">{r.perDay >= 0.1 ? r.perDay.toFixed(1) : '<0.1'}</td>
                  <td className="l hide-sm">{r.daysLeft === null ? <span className="muted">no recent sales</span> : <><span className="num">{r.daysLeft < 1 ? 'under a day' : Math.round(r.daysLeft) + ' days'}</span><Meter value={Math.min(r.daysLeft, 20)} max={20} tone={r.daysLeft < 4 ? 'bad' : r.daysLeft < 10 ? 'warn' : 'good'} /></>}</td>
                  <td className="r"><input className="qty-in" type="number" min="0" inputMode="numeric" value={q(r)} aria-label={'Quantity of ' + r.item.name}
                    onChange={e => setQtys(m => ({ ...m, [r.item.id]: Math.max(0, Math.round(numIn(e.target.value))) }))} /></td>
                </tr>
              )
            })}</tbody>
          </table></div>
        </section>
      ))}
    </div>
  )
}
