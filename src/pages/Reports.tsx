import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { addDays, daysBetween, fmtDate, fmtExpiry, fyStart, money, monthsToExpiry, qty as fq, r2, today } from '../lib/format'
import { useBusiness } from '../lib/hooks'
import { exportGstr1 } from '../lib/io'
import { exportSalesCsv } from '../lib/accounting'
import { openBills } from '../lib/post'
import { EDocsReport } from './EDocs'
import Insights from './Insights'
import { can } from '../lib/auth'
import { SplitBar } from '../charts'
import { Empty, Icon, PageHead, Stat, Tabs, go, query, toast } from '../ui'
import { region } from '../lib/region'
import { CERT_TEXT, exemptKindLabel, salesTaxCsv, salesTaxReport } from '../lib/ustax'
import { usState } from '../lib/us'

type Tab = 'sales' | 'charts' | 'edocs' | 'outstanding' | 'expiry' | 'profit'

export default function Reports() {
  const [tab, setTab] = useState<Tab>((query('tab') as Tab) || 'sales')
  const [from, setFrom] = useState(today().slice(0, 8) + '01')
  const [to, setTo] = useState(today())
  const biz = useBusiness()
  const presets: [string, () => void][] = [
    ['This month', () => { setFrom(today().slice(0, 8) + '01'); setTo(today()) }],
    ['Last month', () => { const d = new Date(today().slice(0, 8) + '01'); d.setDate(0); const e = d.toISOString().slice(0, 10); setFrom(e.slice(0, 8) + '01'); setTo(e) }],
    ['This FY', () => { setFrom(fyStart(today())); setTo(today()) }],
  ]
  return (
    <div>
      <PageHead title="Reports" sub={`${region().taxName}, charts, collections, expiry and profit`} />
      <div className="toolbar">
        <Tabs value={tab} onChange={setTab} tabs={([['sales', region().freeRate ? 'Sales & tax' : `Sales & ${region().taxName}`], ['charts', 'Charts'], ['edocs', 'E-invoice & e-way'], ['outstanding', 'Outstanding'], ['expiry', 'Expiry & returns'], ['profit', 'Profit']] as [Tab, string][]).filter(([t]) => (t !== 'expiry' || biz?.features.expiry) && (t !== 'edocs' || (can('edocs') && region().indiaDocs)) && (t !== 'profit' || can('see_costs')))} />
        {(tab === 'sales' || tab === 'edocs' || tab === 'profit') && (
          <div className="row gap wrap">
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} aria-label="From" />
            <span className="muted">to</span>
            <input type="date" value={to} onChange={e => setTo(e.target.value)} aria-label="To" />
            {presets.map(([l, f]) => <button key={l} className="btn sm" onClick={f}>{l}</button>)}
          </div>
        )}
      </div>
      {tab === 'sales' && (region().freeRate ? <SalesTaxUs from={from} to={to} /> : <SalesGst from={from} to={to} />)}
      {tab === 'charts' && <Insights />}
      {tab === 'edocs' && can('edocs') && <EDocsReport from={from} to={to} />}
      {tab === 'outstanding' && <Outstanding />}
      {tab === 'expiry' && <ExpiryReport />}
      {tab === 'profit' && can('see_costs') && <Profit from={from} to={to} />}
    </div>
  )
}

function SalesGst({ from, to }: { from: string; to: string }) {
  const vouchers = useLiveQuery(() => db.vouchers.where('date').between(from, to, true, true).toArray(), [from, to]) ?? []
  const live = vouchers.filter(v => v.status === 'final' && !v.deleted)
  const sales = live.filter(v => v.type === 'sale')
  const returns = live.filter(v => v.type === 'sale_return')
  const purchases = live.filter(v => v.type === 'purchase')
  const sum = (list: typeof live, k: 'taxable' | 'cgst' | 'sgst' | 'igst' | 'total') => r2(list.reduce((a, v) => a + v.totals[k], 0))
  const b2b = sales.filter(v => v.partyGstin), b2c = sales.filter(v => !v.partyGstin)
  const outTax = sum(sales, 'cgst') + sum(sales, 'sgst') + sum(sales, 'igst') - (sum(returns, 'cgst') + sum(returns, 'sgst') + sum(returns, 'igst'))
  const inTax = sum(purchases, 'cgst') + sum(purchases, 'sgst') + sum(purchases, 'igst')
  const byRate = new Map<number, { taxable: number; tax: number }>()
  for (const v of sales) for (const l of v.lines) { const r = byRate.get(l.gstRate) ?? { taxable: 0, tax: 0 }; r.taxable += l.taxable; r.tax += l.tax; byRate.set(l.gstRate, r) }
  return (
    <>
      <div className="stats">
        <Stat label={`Sales (incl. ${region().taxName})`} value={money(sum(sales, 'total'))} sub={`${sales.length} invoices · ${returns.length} credit notes`} />
        <Stat label="B2B taxable" value={money(sum(b2b, 'taxable'))} sub={`${b2b.length} invoices to ${region().taxIdLabel} holders`} />
        <Stat label="B2C taxable" value={money(sum(b2c, 'taxable'))} sub={`${b2c.length} invoices`} />
        <Stat label={`Net ${region().taxName} payable (approx.)`} value={money(outTax - inTax)} sub={`Output ${money(outTax)} − input ${money(inTax)}`} tone={outTax - inTax > 0 ? 'warn' : 'good'} />
      </div>
      <div className="row gap wrap">
        {region().indiaDocs && <button className="btn primary" onClick={() => exportGstr1(from, to)}><Icon name="download" /> GSTR-1 workbook<span className="hide-sm"> (B2B, B2CL, B2CS, CDNR, HSN, Docs)</span></button>}
        {!region().indiaDocs && (['xero', 'quickbooks'] as const).map(f => (
          <button key={f} className="btn primary" onClick={async () => { const n = await exportSalesCsv(from, to, f); toast(n ? `${n} invoice${n > 1 ? 's' : ''} exported. Map the account codes and tax types when you import.` : 'No invoices in this period', n ? undefined : 'bad') }}><Icon name="download" /> {f === 'xero' ? 'Xero' : 'QuickBooks'} CSV</button>
        ))}
        <span className="muted small">{region().indiaDocs ? 'Share with your CA or upload via the GST offline tool. Always review before filing.' : `Share the sales register with your accountant. This is a guide, not a ${region().taxName} return: always review before filing.`}</span>
      </div>
      <h3 className="sec">Tax by rate</h3>
      <div className="card table-wrap"><table className="list">
        <thead><tr><th className="l">{region().taxName} rate</th><th className="r">Taxable value</th><th className="r">Tax</th></tr></thead>
        <tbody>{[...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([rate, x]) => (
          <tr key={rate}><td className="l">{rate}%</td><td className="r num">{money(x.taxable)}</td><td className="r num">{money(x.tax)}</td></tr>
        ))}</tbody>
      </table></div>
      <h3 className="sec">Sales register</h3>
      {sales.length === 0 ? <Empty title="No sales in this period" /> : (
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Date</th><th className="l">Invoice</th><th className="l">Party</th><th className="l hide-sm">{region().taxIdLabel}</th><th className="r">{region().split ? 'Taxable' : 'Net'}</th>{region().split ? <><th className="r hide-sm">CGST</th><th className="r hide-sm">SGST</th><th className="r hide-sm">IGST</th></> : <th className="r hide-sm">{region().taxName}</th>}<th className="r">Total</th></tr></thead>
          <tbody>{sales.sort((a, b) => a.date.localeCompare(b.date)).map(v => (
            <tr key={v.id} className="click" onClick={() => go('voucher/' + v.id)}>
              <td className="l">{fmtDate(v.date)}</td><td className="l mono">{v.no}</td><td className="l">{v.partyName}</td><td className="l mono hide-sm">{v.partyGstin}</td>
              <td className="r num">{money(v.totals.taxable)}</td>{region().split ? <><td className="r num hide-sm">{money(v.totals.cgst)}</td><td className="r num hide-sm">{money(v.totals.sgst)}</td><td className="r num hide-sm">{money(v.totals.igst)}</td></> : <td className="r num hide-sm">{money(v.totals.igst)}</td>}<td className="r num"><b>{money(v.totals.total)}</b></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </>
  )
}

function Outstanding() {
  const [side, setSide] = useState<'get' | 'pay'>('get')
  const rows = useLiveQuery(async () => {
    const parties = (await db.parties.toArray()).filter(p => !p.deleted)
    const out = []
    for (const p of parties) {
      const entries = await db.entries.where('partyId').equals(p.id).toArray()
      const bal = r2(entries.reduce((a, e) => a + e.amount, 0))
      if (!bal) continue
      const { bills } = openBills(entries, p.creditDays)
      const b = [0, 0, 0, 0, 0] // not due, 1-30, 31-60, 61-90, 90+
      for (const x of bills) {
        const v = Math.abs(x.open)
        const d = x.overdueDays
        b[d === 0 ? 0 : d <= 30 ? 1 : d <= 60 ? 2 : d <= 90 ? 3 : 4] += v
      }
      out.push({ p, bal, b })
    }
    return out
  }, []) ?? []
  const list = rows.filter(r => side === 'get' ? r.bal > 0 : r.bal < 0).sort((a, b) => Math.abs(b.bal) - Math.abs(a.bal))
  const tot = [0, 1, 2, 3, 4].map(i => list.reduce((a, r) => a + r.b[i], 0))
  return (
    <>
      <div className="toolbar"><Tabs value={side} onChange={setSide} tabs={[['get', 'Customers owe you'], ['pay', 'You owe suppliers']]} /></div>
      <div className="stats">
        <Stat label="Total" value={money(tot.reduce((a, b) => a + b, 0))} />
        <Stat label="Not yet due" value={money(tot[0])} tone="good" />
        <Stat label="1–30 days overdue" value={money(tot[1])} tone={tot[1] ? 'warn' : undefined} />
        <Stat label="Over 30 days overdue" value={money(tot[2] + tot[3] + tot[4])} tone={tot[2] + tot[3] + tot[4] ? 'bad' : undefined} />
      </div>
      {list.length > 0 && <div className="card pad-lg"><SplitBar parts={[{ label: 'Not yet due', value: tot[0], tone: 'good' }, { label: '1–30 days', value: tot[1], tone: 'warn' }, { label: '31–60', value: tot[2], tone: 'serious' }, { label: '61–90', value: tot[3], tone: 'bad' }, { label: '90+', value: tot[4], tone: 'bad' }]} /></div>}
      {list.length === 0 ? <Empty title="All settled" /> : (
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Party</th><th className="r">Not due</th><th className="r">1–30</th><th className="r">31–60</th><th className="r">61–90</th><th className="r">90+</th><th className="r">Total</th></tr></thead>
          <tbody>{list.map(r => (
            <tr key={r.p.id} className="click" onClick={() => go('party/' + r.p.id)}>
              <td className="l"><b>{r.p.name}</b><div className="muted small">{r.p.city} · {r.p.creditDays} days credit</div></td>
              {r.b.map((x, i) => <td key={i} className={'r num ' + (i >= 2 && x ? 'bad-t' : i === 1 && x ? 'warn-t' : x ? '' : 'muted')}>{x ? money(x) : '–'}</td>)}
              <td className="r num"><b>{money(Math.abs(r.bal))}</b></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </>
  )
}

function ExpiryReport() {
  const [months, setMonths] = useState(3)
  const rows = useLiveQuery(async () => {
    const stock = await db.stock.filter(s => s.qty > 0 && s.batchKey !== s.itemId).toArray()
    const out = []
    for (const s of stock) {
      const b = await db.batches.get(s.batchKey)
      if (!b?.expiry || monthsToExpiry(b.expiry) > months) continue
      const it = await db.items.get(s.itemId)
      // the supplier we bought this batch from, for expiry-return claims
      const buy = (await db.moves.where('batchKey').equals(s.batchKey).toArray()).filter(m => m.type === 'purchase').sort((a, c) => c.date.localeCompare(a.date))[0]
      const sup = buy?.partyId ? await db.parties.get(buy.partyId) : undefined
      out.push({ key: s.batchKey, item: it, batch: b, qty: s.qty, value: r2(s.qty * b.purchaseRate), supplier: sup, boughtOn: buy?.date ?? '' })
    }
    return out.sort((a, c) => a.batch.expiry.localeCompare(c.batch.expiry))
  }, [months]) ?? []
  const bySupplier = new Map<string, typeof rows>()
  for (const r of rows) { const k = r.supplier?.name ?? 'Unknown supplier'; bySupplier.set(k, [...(bySupplier.get(k) ?? []), r]) }
  const expired = rows.filter(r => monthsToExpiry(r.batch.expiry) < 0)
  return (
    <>
      <div className="toolbar">
        <Tabs value={String(months)} onChange={v => setMonths(Number(v))} tabs={[['1', '1 month'], ['3', '3 months'], ['6', '6 months']]} />
      </div>
      <div className="stats">
        <Stat label="Value at risk" value={money(rows.reduce((a, r) => a + r.value, 0))} tone="warn" sub={`${rows.length} batches`} />
        <Stat label="Already expired" value={money(expired.reduce((a, r) => a + r.value, 0))} tone={expired.length ? 'bad' : 'good'} sub={`${expired.length} batches. Return or write off.`} />
      </div>
      {rows.length === 0 ? <Empty title="Nothing expiring in this window" /> : [...bySupplier.entries()].map(([name, list]) => (
        <section key={name}>
          <div className="panel-head spaced"><h3>{name}</h3>
            {list[0].supplier && <button className="btn sm" onClick={() => go(`new/purchase_return?party=${list[0].supplier!.id}`)}><Icon name="returns" size={15} /> Make expiry return</button>}</div>
          <div className="card table-wrap"><table className="list">
            <thead><tr><th className="l">Item</th><th className="l">Batch</th><th className="l">Expiry</th><th className="l hide-sm">Bought</th><th className="r">Qty</th><th className="r">Cost value</th></tr></thead>
            <tbody>{list.map(r => {
              const m = monthsToExpiry(r.batch.expiry)
              return (
                <tr key={r.key} className="click" onClick={() => go('item/' + r.item?.id)}>
                  <td className="l">{r.item?.name}</td><td className="l mono">{r.batch.batchNo}</td>
                  <td className={'l ' + (m < 0 ? 'bad-t' : 'warn-t')}>{fmtExpiry(r.batch.expiry)}{m < 0 ? ' · expired' : ` · ${m} mo`}</td>
                  <td className="l hide-sm">{fmtDate(r.boughtOn)}</td><td className="r num">{fq(r.qty)}</td><td className="r num">{money(r.value)}</td>
                </tr>
              )
            })}</tbody>
          </table></div>
        </section>
      ))}
    </>
  )
}

function Profit({ from, to }: { from: string; to: string }) {
  const data = useLiveQuery(async () => {
    const vs = (await db.vouchers.where('date').between(from, to, true, true).toArray()).filter(v => v.status === 'final' && !v.deleted)
    const moves = await db.moves.where('date').between(from, to, true, true).toArray()
    const items = await db.items.toArray()
    const per = new Map<string, { name: string; revenue: number; cost: number; qty: number }>()
    let revenue = 0, cogs = 0
    for (const v of vs) {
      if (v.type !== 'sale' && v.type !== 'sale_return') continue
      const sign = v.type === 'sale' ? 1 : -1
      for (const [i, l] of v.lines.entries()) {
        const m = moves.find(x => x.id === v.id + ':' + i)
        const cost = (m?.cost ?? 0) * (l.qty + l.free)
        revenue += sign * l.taxable; cogs += sign * cost
        const row = per.get(l.itemId) ?? { name: items.find(x => x.id === l.itemId)?.name ?? l.name, revenue: 0, cost: 0, qty: 0 }
        row.revenue += sign * l.taxable; row.cost += sign * cost; row.qty += sign * l.qty
        per.set(l.itemId, row)
      }
    }
    const expenses = vs.filter(v => v.type === 'expense').reduce((a, v) => a + v.amount, 0)
    const byCat = new Map<string, number>()
    for (const v of vs.filter(x => x.type === 'expense')) byCat.set(v.category, (byCat.get(v.category) ?? 0) + v.amount)
    return { revenue: r2(revenue), cogs: r2(cogs), expenses: r2(expenses), per: [...per.values()].sort((a, b) => (b.revenue - b.cost) - (a.revenue - a.cost)), byCat: [...byCat.entries()] }
  }, [from, to])
  if (!data) return null
  const gross = data.revenue - data.cogs
  const net = gross - data.expenses
  const days = Math.max(1, daysBetween(from, to) + 1)
  return (
    <>
      <div className="stats">
        <Stat label={`Sales (before ${region().taxName})`} value={money(data.revenue)} sub={`${money(data.revenue / days)} a day`} />
        <Stat label="Gross profit" value={money(gross)} sub={data.revenue ? `${Math.round((gross / data.revenue) * 1000) / 10}% margin` : ''} tone={gross >= 0 ? 'good' : 'bad'} />
        <Stat label="Expenses" value={money(data.expenses)} />
        <Stat label="Net profit" value={money(net)} tone={net >= 0 ? 'good' : 'bad'} sub="Before tax, at batch cost" />
      </div>
      <h3 className="sec">Item-wise margin</h3>
      {data.per.length === 0 ? <Empty title="No sales in this period" /> : (
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Item</th><th className="r">Qty sold</th><th className="r">Sales</th><th className="r hide-sm">Cost</th><th className="r">Profit</th><th className="r">Margin</th></tr></thead>
          <tbody>{data.per.map(r => {
            const p = r.revenue - r.cost
            return <tr key={r.name}><td className="l">{r.name}</td><td className="r num">{fq(r.qty)}</td><td className="r num">{money(r.revenue)}</td><td className="r num hide-sm">{money(r.cost)}</td>
              <td className={'r num ' + (p < 0 ? 'bad-t' : '')}>{money(p)}</td><td className="r num">{r.revenue ? Math.round((p / r.revenue) * 1000) / 10 + '%' : '–'}</td></tr>
          })}</tbody>
        </table></div>
      )}
      {data.byCat.length > 0 && <>
        <h3 className="sec">Expenses by category</h3>
        <div className="card table-wrap"><table className="list"><tbody>{data.byCat.map(([c, a]) => <tr key={c}><td className="l">{c}</td><td className="r num">{money(a)}</td></tr>)}</tbody></table></div>
      </>}
      <p className="muted small">Window: {fmtDate(from)} to {fmtDate(to)} ({days} days). Costs use each batch's purchase rate including free goods. Last refresh {fmtDate(addDays(today(), 0))}.</p>
    </>
  )
}

const CERT_CHIP: Record<string, string> = { ok: 'info', expiring: 'warn', expired: 'bad', missing: 'bad' }

/** United States: what was sold, what was taxed, what was sold tax-free and on whose certificate. A guide for the sales tax return, not the return. */
function SalesTaxUs({ from, to }: { from: string; to: string }) {
  const vouchers = useLiveQuery(() => db.vouchers.where('date').between(from, to, true, true).toArray(), [from, to]) ?? []
  const parties = useLiveQuery(() => db.parties.toArray(), []) ?? []
  const biz = useBusiness()
  const r = salesTaxReport(vouchers, parties, from, to)
  const home = biz?.stateCode ?? ''
  const states = [...new Set(vouchers.filter(v => v.type === 'sale' || v.type === 'sale_return').map(v => v.placeOfSupply || home))].sort()
  const byState = states.map(code => ({ code, r: salesTaxReport(vouchers.filter(v => (v.placeOfSupply || home) === code), parties, from, to) })).filter(x => x.r.gross !== 0)
  const bad = r.exemptBy.filter(x => x.status !== 'ok')
  const sales = vouchers.filter(v => v.type === 'sale' && v.status === 'final' && !v.deleted).sort((a, b) => a.date.localeCompare(b.date))
  function csv() {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['\ufeff' + salesTaxCsv(r, from, to)], { type: 'text/csv' }))
    a.download = `sales-tax-${from}-to-${to}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }
  return (
    <>
      <div className="stats">
        <Stat label="Sales before tax" value={money(r.gross)} sub={`${r.invoices} invoices, net of credit memos`} />
        <Stat label="Taxable sales" value={money(r.taxable)} sub={`Tax collected ${money(r.tax)}`} />
        <Stat label="Sold tax-free (exempt)" value={money(r.exempt)} sub={`${r.exemptBy.length} customers on a certificate`} tone={bad.length ? 'bad' : undefined} />
        <Stat label="Non-taxable items" value={money(r.nonTaxable)} sub="Items you do not charge tax on" />
      </div>
      {bad.length > 0 && <div className="banner bad"><Icon name="alert" /> {bad.length} exempt customer{bad.length > 1 ? 's' : ''} without a valid certificate: {bad.map(x => x.name).join(', ')}. Sales to them tax-free may be disallowed in an audit.</div>}
      <div className="row gap wrap">
        <button className="btn primary" onClick={csv}><Icon name="download" /> Sales tax summary CSV</button>
        {(['quickbooks', 'xero'] as const).map(f => (
          <button key={f} className="btn" onClick={async () => { const n = await exportSalesCsv(from, to, f); toast(n ? `${n} invoice${n > 1 ? 's' : ''} exported. Map the account and tax columns when you import.` : 'No invoices in this period', n ? undefined : 'bad') }}><Icon name="download" /> {f === 'xero' ? 'Xero' : 'QuickBooks'} CSV</button>
        ))}
        <span className="muted small">A guide for your sales tax return, not the return. Your state asks for these totals, and some also want them split by city or county, which Bahi does not do.</span>
      </div>
      <h3 className="sec">Tax by rate</h3>
      <div className="card table-wrap"><table className="list">
        <thead><tr><th className="l">Rate</th><th className="r">Taxable sales</th><th className="r">Tax collected</th></tr></thead>
        <tbody>{r.byRate.length === 0 ? <tr><td className="l muted" colSpan={3}>No taxable sales in this period</td></tr> : r.byRate.map(x => <tr key={x.rate}><td className="l">{x.rate}%</td><td className="r num">{money(x.taxable)}</td><td className="r num">{money(x.tax)}</td></tr>)}</tbody>
      </table></div>
      {byState.length > 1 && <>
        <h3 className="sec">By delivery state</h3>
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">State</th><th className="r">Sales</th><th className="r">Taxable</th><th className="r">Exempt</th><th className="r">Tax</th></tr></thead>
          <tbody>{byState.map(x => <tr key={x.code}><td className="l">{x.code} · {usState(x.code)?.name ?? x.code}{x.code !== home ? <span className="chip" style={{ marginLeft: 6 }}>out of state</span> : null}</td><td className="r num">{money(x.r.gross)}</td><td className="r num">{money(x.r.taxable)}</td><td className="r num">{money(x.r.exempt)}</td><td className="r num">{money(x.r.tax)}</td></tr>)}</tbody>
        </table></div>
        <p className="muted small">Selling into another state can create a sales tax duty there once you pass its sales threshold. Ask your accountant; Bahi does not track thresholds.</p>
      </>}
      <h3 className="sec">Exempt and resale customers</h3>
      {r.exemptBy.length === 0 ? <Empty title="No tax-free sales in this period" /> : (
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Customer</th><th className="l">Reason</th><th className="l">Certificate</th><th className="l">State</th><th className="r">Exempt sales</th><th className="l">Status</th></tr></thead>
          <tbody>{r.exemptBy.map(x => (
            <tr key={x.partyId || x.name} className={x.partyId ? 'click' : ''} onClick={() => x.partyId && go('party/' + x.partyId)}>
              <td className="l"><b>{x.name}</b></td><td className="l">{exemptKindLabel(x.kind)}</td><td className="l mono">{x.cert || 'none on file'}</td><td className="l">{x.state}</td>
              <td className="r num">{money(x.amount)}</td><td className="l"><span className={'chip ' + CERT_CHIP[x.status]}>{CERT_TEXT[x.status]}</span></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <h3 className="sec">Sales register</h3>
      {sales.length === 0 ? <Empty title="No sales in this period" /> : (
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Date</th><th className="l">Invoice</th><th className="l">Customer</th><th className="r">Subtotal</th><th className="r hide-sm">Sales tax</th><th className="r">Total</th></tr></thead>
          <tbody>{sales.map(v => (
            <tr key={v.id} className="click" onClick={() => go('voucher/' + v.id)}>
              <td className="l">{fmtDate(v.date)}</td><td className="l mono">{v.no}</td><td className="l">{v.partyName}{v.taxExempt && <span className="chip info" style={{ marginLeft: 6 }}>exempt</span>}</td>
              <td className="r num">{money(v.totals.taxable)}</td><td className="r num hide-sm">{money(v.totals.igst)}</td><td className="r num"><b>{money(v.totals.total)}</b></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </>
  )
}
