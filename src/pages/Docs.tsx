import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { addDays, fmtDate, fmtExpiry, money, qty as fq, sym, today } from '../lib/format'
import { payModeLabel, payModes, region } from '../lib/region'
import { useBalances, useBusiness, useParties } from '../lib/hooks'
import { cancelVoucher, newVoucher, openBills, peekNumber, saveVoucher, TYPE_PERM, VT } from '../lib/post'
import { canMessage, invoiceHtml, printHtml, printVoucher, whatsappLink } from '../lib/print'
import { claimReason } from '../lib/purchasing'
import { podHtml, reasonText, shortOf } from '../lib/delivery'
import { ClaimModal } from './Buying'
import type { Entry, Party, Voucher, VoucherType } from '../lib/types'
import { Empty, Field, Icon, Missing, PageHead, Picker, Stat, Tabs, go, numIn, query, toast } from '../ui'
import { PartyEditor, VoucherTable } from './Parties'
import { EDocsPanel } from './EDocs'
import { hasIrn } from '../lib/gstdocs'
import { can, useSession } from '../lib/auth'
import { logVisit } from '../lib/orders'

const EXPENSES = ['Rent', 'Salary & wages', 'Delivery & fuel', 'Electricity', 'Phone & internet', 'Packing material', 'Bank charges', 'Repairs', 'Tea & refreshments', 'Other']

export function MoneyForm({ type }: { type: 'receipt' | 'payment' | 'expense' }) {
  const parties = useParties()
  const balances = useBalances()
  const [v, setV] = useState<Voucher | null>(null)
  const [no, setNo] = useState('')
  const [newParty, setNewParty] = useState<string | null>(null)
  useEffect(() => {
    newVoucher(type).then(async x => {
      const pid = query('party')
      const p = pid ? await db.parties.get(pid) : undefined
      if (p) { x.partyId = p.id; x.partyName = p.name }
      x.mode = 'cash'
      setV(x)
    })
  }, [type])
  useEffect(() => { if (v) peekNumber(v.type, v.date).then(setNo) }, [v?.type, v?.date])
  const entries = useLiveQuery(() => v?.partyId ? db.entries.where('partyId').equals(v.partyId).toArray() : Promise.resolve([] as Entry[]), [v?.partyId]) ?? []
  const party = parties.find(p => p.id === v?.partyId)
  const bills = useMemo(() => party ? openBills(entries, party.creditDays).bills : [], [entries, party])
  if (!v) return null
  const set = (p: Partial<Voucher>) => setV(x => x ? { ...x, ...p } : x)
  const bal = party ? balances.get(party.id) ?? 0 : 0
  const over = v.amount - (type === 'receipt' ? Math.max(bal, 0) : Math.max(-bal, 0)) // paying more than is owed
  const choices = parties.filter(p => type === 'receipt' ? p.type !== 'supplier' : p.type !== 'customer')
  const title = type === 'receipt' ? 'Payment in' : type === 'payment' ? 'Payment out' : 'Expense'

  async function save() {
    if (!v) return
    if (type !== 'expense' && !v.partyId) return toast('Choose a party', 'bad')
    if (type === 'expense' && !v.category) return toast('Choose an expense category', 'bad')
    if (!(v.amount > 0)) return toast('Enter the amount', 'bad')
    let saved: Voucher
    try { saved = await saveVoucher({ ...v, partyName: v.partyName || v.category }) } catch (e) { return toast((e as Error).message, 'bad') }
    toast(`${title} ${saved.no} saved`)
    // collected on a route visit: log it and go back to the route
    if (type === 'receipt' && query('visit')) {
      await logVisit({ routeId: query('visit') === '-' ? '' : query('visit'), partyId: saved.partyId, partyName: saved.partyName, outcome: 'payment', amount: saved.amount })
      return go('beat')
    }
    go(type === 'expense' ? 'daybook' : 'party/' + saved.partyId)
  }
  const pick = (p: Party) => set({ partyId: p.id, partyName: p.name })

  return (
    <div onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save() } }}>
      <PageHead title={title} sub={no} />
      <div className="money-layout">
        <section className="card form-grid">
          {type !== 'expense' ? (
            <Field label={type === 'receipt' ? 'Received from' : 'Paid to'} span={4}>
              {party ? (
                <div className="party-chip"><div><b>{party.name}</b> <span className="muted">{party.city}</span>
                  <div className="chips"><span className={'chip ' + (bal > 0 ? 'warn' : 'info')}>{Math.abs(bal) < 0.005 ? 'No balance' : <>{bal > 0 ? 'Owes you ' : 'You owe '}{money(Math.abs(bal))}</>}</span></div></div>
                  <button className="btn ghost icon" onClick={() => set({ partyId: '', partyName: '' })} aria-label="Change"><Icon name="x" /></button></div>
              ) : <Picker items={choices} autoFocus label={p => `${p.name} ${p.city} ${p.phone}`} placeholder="Search party…" onPick={pick} onCreate={can('parties') ? setNewParty : undefined}
                  render={p => <div className="opt"><span>{p.name}<small> {p.city}</small></span><small>{money(balances.get(p.id) ?? 0)}</small></div>} />}
            </Field>
          ) : (
            <Field label="Category" span={2}>
              <input list="exp-cats" autoFocus value={v.category} onChange={e => set({ category: e.target.value })} />
              <datalist id="exp-cats">{EXPENSES.map(c => <option key={c}>{c}</option>)}</datalist>
            </Field>
          )}
          <Field label={`Amount (${sym()})`} span={2} hint={party && Math.abs(bal) > 0 ? <><button className="link" onClick={() => set({ amount: Math.abs(bal) })}>Full balance {money(Math.abs(bal))}</button>{over > 0.005 && <span className="warn-t"> · {money(over)} more than {type === 'receipt' ? 'they owe' : 'you owe'}, the extra is kept as an advance</span>}</> : party && v.amount > 0 ? <span className="warn-t">Nothing is owed yet, so this is kept as an advance</span> : undefined}>
            <input type="number" step="any" className="big" value={v.amount || ''} onChange={e => set({ amount: numIn(e.target.value) })} />
          </Field>
          <Field label="Date"><input type="date" value={v.date} max={today()} onChange={e => set({ date: e.target.value })} /></Field>
          <Field label="Mode" span={3}>
            <div className="seg">{payModes().map(([m, l]) => <button key={m} className={v.mode === m ? 'on' : ''} onClick={() => set({ mode: m })}>{l}</button>)}</div>
          </Field>
          {v.mode !== 'cash' && <Field label={v.mode === 'cheque' ? 'Cheque no. / bank' : 'Reference / UTR'} span={2}><input value={v.ref} onChange={e => set({ ref: e.target.value })} /></Field>}
          {v.mode === 'cheque' && <Field label="Cheque date" hint="Future date = post-dated (PDC)"><input type="date" value={v.chequeDate} onChange={e => set({ chequeDate: e.target.value })} /></Field>}
          <Field label="Notes" span={4}><input value={v.notes} onChange={e => set({ notes: e.target.value })} /></Field>
          <div className="span4 row end gap"><button className="btn primary" onClick={save}>Save {title.toLowerCase()}</button></div>
        </section>
        {party && bills.length > 0 && (
          <section className="card">
            <h3 className="sec tight">Open bills <small className="muted">· oldest settle first</small></h3>
            <table className="list compact"><tbody>{(() => {
              let left = v.amount
              return bills.map(b => {
                const open = Math.abs(b.open)
                const settles = Math.min(open, Math.max(0, left)); left -= settles
                return <tr key={b.voucherId}><td className="l mono">{b.no}<div className="muted small">{b.date !== '2000-01-01' && fmtDate(b.date)}{b.overdueDays ? ` · ${b.overdueDays}d overdue` : ''}</div></td>
                  <td className="r num">{money(open)}{settles > 0 && <div className="good-t small">{settles >= open ? 'cleared' : `−${money(settles)}`}</div>}</td></tr>
              })
            })()}</tbody></table>
          </section>
        )}
      </div>
      {newParty !== null && <PartyEditor initialName={newParty} defaultType={type === 'receipt' ? 'customer' : 'supplier'} onClose={p => { setNewParty(null); if (p) pick(p) }} />}
    </div>
  )
}

export function VoucherView({ id }: { id: string }) {
  const found = useLiveQuery(async () => (await db.vouchers.get(id)) ?? null, [id])
  const v = found ?? undefined
  const biz = useBusiness()
  const party = useLiveQuery(() => v?.partyId ? db.parties.get(v.partyId) : undefined, [v?.partyId])
  const [confirm, setConfirm] = useState(false)
  const [preview, setPreview] = useState('')
  const [claiming, setClaiming] = useState(false)
  const claims = useLiveQuery(() => db.claims.where('billId').equals(id).filter(c => !c.deleted).toArray(), [id]) ?? []
  const delivery = useLiveQuery(() => db.deliveries.where('voucherId').equals(id).filter(d => !d.deleted).first(), [id])
  useEffect(() => { if (v) invoiceHtml(v).then(setPreview) }, [v])
  if (found === null) return <Missing what="bill" />
  if (!v) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>
  const trade = v.lines.length > 0
  const total = trade ? v.totals.total : v.amount
  const share = `${biz?.name ?? ''}\n${VT[v.type].label} ${v.no} dated ${fmtDate(v.date)}\nAmount: ${money(total)}` +
    (trade ? `\nItems: ${v.lines.length}` : '') + (v.type === 'sale' && party ? `\nDue by: ${fmtDate(addDays(v.date, party.creditDays))}` : '') + `\n\nThank you for your business.`
  const duplicate = () => go(`new/${v.type}?copy=${v.id}`)
  return (
    <div>
      <PageHead back="daybook" title={<>{VT[v.type].label} <span className="mono">{v.no}</span>{v.status === 'cancelled' && <span className="tag bad">Cancelled</span>}</>}
        sub={[fmtDate(v.date), v.partyName || v.category, v.channel === 'b2c' && v.type === 'sale' && 'Counter sale',
          v.createdBy && 'by ' + v.createdBy, v.editedBy && 'edited by ' + v.editedBy, v.cancelledBy && 'cancelled by ' + v.cancelledBy].filter(Boolean).join(' · ')}
        actions={<>
          <button className="btn" onClick={() => printVoucher(v)}><Icon name="print" /> Print</button>
          {canMessage(party) && <a className="btn" target="_blank" rel="noreferrer" href={whatsappLink(party!.phone, share, { email: party!.email, subject: `${v.type === 'sale' && region().freeRate ? 'Invoice' : VT[v.type].label} ${v.no} from ${biz?.name ?? ''}` })}><Icon name="share" /> {region().freeRate ? (party!.email ? 'Email' : 'Text') : 'WhatsApp'}</a>}
          {v.status === 'final' && trade && !hasIrn(v) && can('edit_bills') && <button className="btn" onClick={() => go('edit/' + v.id)}><Icon name="edit" /> Edit</button>}
          {trade && can(TYPE_PERM[v.type]) && <button className="btn" onClick={duplicate}>Duplicate</button>}
          {v.type === 'purchase' && v.status === 'final' && can('buy') && <button className="btn" onClick={() => setClaiming(true)}><Icon name="alert" /> Log a problem</button>}
          {v.type === 'sale' && v.status === 'final' && v.channel === 'b2b' && !!v.partyId && !delivery && (can('orders') || can('sell')) && <button className="btn" onClick={() => go('deliver/' + v.id)}><Icon name="truck" /> Record delivery</button>}
          {v.status === 'final' && can('edit_bills') && (confirm
            ? <button className="btn danger" onClick={async () => { await cancelVoucher(v); toast('Cancelled ' + v.no); setConfirm(false) }}>Confirm cancel</button>
            : <button className="btn" onClick={() => setConfirm(true)}><Icon name="trash" /> Cancel</button>)}
        </>} />
      {confirm && hasIrn(v) && (
        <div className="banner bad">This bill has an IRN. Cancel the IRN on the IRP too (allowed only within 24 hours of generation); after 24 hours, issue a credit note instead of cancelling.</div>
      )}
      {confirm && v.ewb?.no && (
        <div className="banner bad">Cancel e-way bill {v.ewb.no} on the e-way bill portal too (allowed within 24 hours, if the goods have not moved).</div>
      )}
      {trade ? (
        <>
          <div className="card table-wrap"><table className="list">
            <thead><tr><th className="l">Item</th>{biz?.features.batches && <th className="l">Batch</th>}{biz?.features.expiry && <th className="l">Exp</th>}<th className="r">Qty</th>
              {biz?.features.freeQty && <th className="r">Free</th>}<th className="r">Rate</th><th className="r">Disc</th><th className="r">{region().taxName}</th><th className="r">Amount</th></tr></thead>
            <tbody>{v.lines.map((l, i) => (
              <tr key={i} className="click" onClick={() => go('item/' + l.itemId)}><td className="l">{l.name}<div className="muted small">{l.hsn && 'HSN ' + l.hsn}</div></td>
                {biz?.features.batches && <td className="l mono">{l.batchNo}</td>}{biz?.features.expiry && <td className="l">{fmtExpiry(l.expiry)}</td>}
                <td className="r num">{fq(l.qty)}</td>{biz?.features.freeQty && <td className="r num">{l.free ? fq(l.free) : ''}</td>}
                <td className="r num">{l.rate.toFixed(2)}</td><td className="r num">{l.discPct ? l.discPct + '%' : ''}</td><td className="r num">{l.gstRate}%</td><td className="r num">{money(l.amount)}</td></tr>
            ))}</tbody>
          </table></div>
          <div className="stats">
            <Stat label={region().freeRate ? 'Subtotal' : 'Taxable value'} value={money(v.totals.taxable)} />
            <Stat label={region().split ? (v.interState ? 'IGST' : 'CGST + SGST') : region().taxName} value={money(v.totals.cgst + v.totals.sgst + v.totals.igst)} />
            <Stat label="Bill total" value={money(v.totals.total)} />
            <Stat label="Paid at billing" value={money(v.paid)} sub={v.paid ? v.mode + (v.ref ? ' · ' + v.ref : '') : 'On credit'} tone={v.paid >= v.totals.total ? 'good' : 'warn'} />
          </div>
        </>
      ) : (
        <div className="stats">
          <Stat label="Amount" value={money(v.amount)} />
          <Stat label="Mode" value={region().freeRate ? payModeLabel(v.mode) : v.mode.toUpperCase()} sub={[v.ref, v.chequeDate && 'Cheque date ' + fmtDate(v.chequeDate)].filter(Boolean).join(' · ')} />
          {v.notes && <Stat label="Notes" value={<span className="small">{v.notes}</span>} />}
        </div>
      )}
      {claims.length > 0 && (
        <section className="card pad-card"><span className="lbl">Problems logged on this delivery</span>
          <ul className="tl">{claims.map(c => (
            <li key={c.id}><span className="tl-when">{fmtDate(c.date)}</span><span>{claimReason(c.reason)}: {c.lines.map(l => `${fq(l.qty)} ${l.unit} ${l.name}`).join(', ')} · <b>{money(c.amount)}</b> · {c.status === 'open' ? <a href="#/restock?tab=claims">credit still owed</a> : c.status === 'credited' ? 'credit received' : 'dropped'}</span></li>
          ))}</ul></section>
      )}
      {delivery && delivery.status !== 'pickup' && (
        <section className="card pad-card pod">
          <div className="row gap wrap">
            <div className="grow"><span className="lbl">Delivery</span>
              <div><b>{delivery.status === 'delivered' ? 'Delivered in full' : delivery.status === 'partial' ? 'Delivered with problems' : 'Not delivered'}</b> · {fmtDate(delivery.date)} {new Date(delivery.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · by {delivery.driverName}{delivery.receivedBy ? ' · received by ' + delivery.receivedBy : ''}</div>
              {shortOf(delivery).length > 0 && <div className="small bad-t">{shortOf(delivery).map(l => `${fq(l.qty - l.delivered)} ${l.unit} ${l.name}: ${reasonText(l.reason).toLowerCase()}`).join(' · ')}</div>}
              {delivery.creditId && <div className="small">Credit memo <a href={'#/voucher/' + delivery.creditId}>{delivery.creditNo}</a> was made for what was not delivered.</div>}
              {delivery.collected > 0 && <div className="small good-t">Collected {money(delivery.collected)} at the door</div>}
            </div>
            {delivery.sign && <img className="sig-thumb" src={delivery.sign} alt="Customer's signature" />}
            {delivery.photo && <img className="sig-thumb" src={delivery.photo} alt="Photo at delivery" />}
            <button className="btn sm" onClick={() => printHtml(podHtml(biz, delivery))}><Icon name="print" size={15} /> Proof of delivery</button>
          </div>
        </section>
      )}
      {claiming && <ClaimModal bill={v} onClose={() => setClaiming(false)} />}
      {biz && region().indiaDocs && can('edocs') && (!v.partyId || party) && <EDocsPanel key={`${v.updatedAt}|${party?.updatedAt ?? ''}`} v={v} biz={biz} party={party} />}
      {party && <p><a href={'#/party/' + party.id}>Open {party.name}'s ledger →</a></p>}
      {preview && (
        <details className="preview" open={trade}>
          <summary>Bill preview (as printed on A4)</summary>
          <iframe title="Bill preview" srcDoc={preview} />
        </details>
      )}
    </div>
  )
}

const RANGE: [string, string][] = [['today', 'Today'], ['7', '7 days'], ['30', '30 days'], ['fy', 'This year'], ['all', 'All']]
export function DayBook() {
  const [range, setRange] = useState('30')
  const [type, setType] = useState<VoucherType | ''>('')
  const [q, setQ] = useState('')
  const [by, setBy] = useState('')
  const { staffMode, user } = useSession()
  const own = staffMode && !can('all_bills')
  const staff = useLiveQuery(() => db.users.toArray(), []) ?? []
  const from = range === 'today' ? today() : range === 'all' ? '0000' : range === 'fy' ? (() => { const [y, m] = today().split('-').map(Number); return `${m >= 4 ? y : y - 1}-04-01` })() : addDays(today(), -Number(range))
  const vouchers = useLiveQuery(() => db.vouchers.where('date').aboveOrEqual(from).reverse().sortBy('date'), [from]) ?? []
  const mine = own ? user?.id : by
  const list = vouchers.filter(v => (!mine || v.createdById === mine) && (!type || v.type === type) && (!q || `${v.no} ${v.partyName} ${v.category} ${v.ref}`.toLowerCase().includes(q.toLowerCase())))
  const live = list.filter(v => v.status === 'final')
  const sum = (t: VoucherType) => live.filter(v => v.type === t).reduce((a, v) => a + (v.lines.length ? v.totals.total : v.amount), 0)
  const cashIn = live.reduce((a, v) => a + (v.type === 'receipt' ? v.amount : v.type === 'sale' ? v.paid : 0), 0)
  const cashOut = live.reduce((a, v) => a + (v.type === 'payment' || v.type === 'expense' ? v.amount : v.type === 'purchase' ? v.paid : 0), 0)
  return (
    <div>
      <PageHead title="Day book" sub={own ? 'Bills and payments you made' : 'Every bill, payment and adjustment'} />
      <div className="stats">
        <Stat label="Sales" value={money(sum('sale'))} /><Stat label="Purchases" value={money(sum('purchase'))} />
        <Stat label="Money in" value={money(cashIn)} tone="good" /><Stat label="Money out" value={money(cashOut)} />
      </div>
      <div className="toolbar">
        <Tabs value={range} onChange={setRange} tabs={RANGE} />
        <select value={type} onChange={e => setType(e.target.value as VoucherType)}>
          <option value="">All types</option>{Object.entries(VT).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
        </select>
        {staffMode && !own && (
          <select value={by} onChange={e => setBy(e.target.value)} aria-label="Made by">
            <option value="">Everyone</option>{staff.filter(u => !u.deleted).map(u => <option key={u.id} value={u.id}>Made by {u.name}</option>)}
          </select>
        )}
        <input className="search" placeholder={region().freeRate ? 'Search no., customer, reference' : 'Search no., party, reference'} value={q} onChange={e => setQ(e.target.value)} />
      </div>
      {list.length ? <VoucherTable vouchers={list} /> : <Empty title="No entries in this period" />}
    </div>
  )
}
