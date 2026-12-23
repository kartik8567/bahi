import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, saveRecord, uid } from '../lib/db'
import { fmtDate, money, nDays, STATES, sym, validGstin } from '../lib/format'
import { payModeLabel, region } from '../lib/region'
import { useBalances, useBusiness, useItems, useParties } from '../lib/hooks'
import { account, rowFor, statementHtml, logFollowUp } from '../lib/collect'
import { setAgreedPrice } from '../lib/pricing'
import { poIsOpen } from '../lib/purchasing'
import { printHtml } from '../lib/print'
import { History, LogContact } from './Collect'
import { openBills, postPartyOpening, VT } from '../lib/post'
import { canMessage, whatsappLink } from '../lib/print'
import type { Business, Item, Party, PartyType } from '../lib/types'
import { audit, can } from '../lib/auth'
import { US_STATES, fmtPhoneUS, validZip } from '../lib/us'
import { EXEMPT_KINDS } from '../lib/ustax'
import { Empty, Field, Icon, Missing, Modal, PageHead, Picker, Stat, Tabs, go, numIn, toast } from '../ui'

type PartyEditorProps = { party?: Party; initialName?: string; defaultType?: PartyType; onClose: (p?: Party) => void }
/** Waits for the shop settings first: the default state and credit days come from them and are only read once. */
export function PartyEditor(props: PartyEditorProps) {
  const biz = useBusiness()
  return biz ? <PartyEditorForm {...props} biz={biz} /> : null
}

function PartyEditorForm({ party, initialName = '', defaultType = 'customer', onClose, biz }: PartyEditorProps & { biz: Business }) {
  const [p, setP] = useState<Party>(() => party ? { ...party } : {
    id: uid('p'), updatedAt: 0, deviceId: '', name: initialName, type: defaultType, phone: '', email: '', gstin: '',
    stateCode: biz?.stateCode ?? '05', address: '', city: '', dlNo: '', creditDays: biz?.defaultCreditDays ?? 30, creditLimit: 0,
    priceTier: 'wholesale', openingBalance: 0, notes: '',
  })
  const set = (patch: Partial<Party>) => setP(x => ({ ...x, ...patch }))
  const IN = region().indiaDocs
  const US = region().freeRate
  const gstOk = !IN || validGstin(p.gstin)
  const terms = can('credit_terms')
  async function save() {
    if (!p.name.trim()) return toast('Name is required', 'bad')
    if (!gstOk) return toast('GSTIN looks wrong (15 characters, e.g. 05ABCDE1234F1Z5)', 'bad')
    if (IN && p.pincode && !/^[1-9]\d{5}$/.test(p.pincode)) return toast('PIN code must be 6 digits', 'bad')
    if (US && !validZip(p.pincode ?? '')) return toast('ZIP code should be 5 digits (or 5+4)', 'bad')
    if (US && p.taxRate !== undefined && !(p.taxRate >= 0 && p.taxRate <= 20)) return toast('Sales tax rate should be between 0 and 20%', 'bad')
    if (US && p.earlyPct && (p.earlyPct < 0 || p.earlyPct > 25 || !p.earlyDays)) return toast('Early-pay discount: enter a percentage (up to 25) and the number of days', 'bad')
    if (!can('parties')) return toast('You are not allowed to add or edit parties', 'bad')
    if (party && !can('credit_terms') && (party.creditDays !== p.creditDays || party.creditLimit !== p.creditLimit || party.openingBalance !== p.openingBalance)) return toast('You are not allowed to change credit terms', 'bad')
    const saved = await saveRecord('parties', { ...p, name: p.name.trim(), gstin: p.gstin.trim().toUpperCase() })
    if (party && (party.creditDays !== p.creditDays || party.creditLimit !== p.creditLimit || party.openingBalance !== p.openingBalance))
      await audit('party.terms', saved.name, [party.creditLimit !== p.creditLimit && `limit ${money(party.creditLimit)} → ${money(p.creditLimit)}`, party.creditDays !== p.creditDays && `days ${party.creditDays} → ${p.creditDays}`, party.openingBalance !== p.openingBalance && `opening ${money(party.openingBalance)} → ${money(p.openingBalance)}`].filter(Boolean).join(', '))
    await postPartyOpening(saved)
    toast('Saved ' + saved.name)
    onClose(saved)
  }
  return (
    <Modal title={party ? 'Edit party' : 'New party'} onClose={() => onClose()} wide>
      <div className="form-grid" onKeyDown={e => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); void save() } }}>
        <Field label="Name" span={2}><input autoFocus value={p.name} onChange={e => set({ name: e.target.value })} /></Field>
        <Field label="Type">
          <select value={p.type} onChange={e => set({ type: e.target.value as PartyType })}>
            <option value="customer">Customer (you sell)</option><option value="supplier">Supplier (you buy)</option><option value="both">Both</option>
          </select>
        </Field>
        <Field label={US ? 'Phone' : 'Phone (WhatsApp)'}><input inputMode="tel" value={p.phone} onChange={e => set({ phone: e.target.value })} onBlur={() => US && set({ phone: fmtPhoneUS(p.phone) })} placeholder={US ? '(555) 123-4567' : undefined} /></Field>
        {US && <Field label="Email" span={2} hint="Used for invoices and payment reminders"><input type="email" value={p.email} onChange={e => set({ email: e.target.value })} /></Field>}
        <Field label={region().taxIdLabel} hint={!gstOk ? <span className="bad-t">Not a valid GSTIN: check every character (15 in total)</span> : region().taxIdHint}>
          <input aria-invalid={!gstOk} value={p.gstin} onChange={e => { const g = e.target.value.toUpperCase(); set({ gstin: g, ...(IN && validGstin(g) && g && STATES.some(([c]) => c === g.slice(0, 2)) ? { stateCode: g.slice(0, 2) } : {}) }) }} />
        </Field>
        {US && <Field label="State"><select value={p.stateCode} onChange={e => set({ stateCode: e.target.value })}><option value="">Choose…</option>{US_STATES.map(s => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></Field>}
        {US ? null : IN ? <Field label="State">
          <select value={p.stateCode} onChange={e => set({ stateCode: e.target.value })}>{STATES.map(([c, n]) => <option key={c} value={c}>{c} · {n}</option>)}</select>
        </Field> : <Field label="Tax-exempt customer" hint="Resale customers: no tax is charged on their bills"><label className="check"><input type="checkbox" checked={!!p.taxExempt} onChange={e => set({ taxExempt: e.target.checked })} /> Do not charge {region().taxName}</label></Field>}
        <Field label="City / area"><input value={p.city} onChange={e => set({ city: e.target.value })} /></Field>
        <Field label={region().postcodeLabel}><input inputMode={IN ? 'numeric' : 'text'} maxLength={IN ? 6 : 10} value={p.pincode ?? ''} onChange={e => set({ pincode: IN ? e.target.value.replace(/\D/g, '') : e.target.value })} /></Field>
        <Field label={US ? 'Billing address' : 'Address'} span={2}><input value={p.address} onChange={e => set({ address: e.target.value })} /></Field>
        {US && <Field label="Ship-to address" span={2} hint="Only if goods go somewhere else. Tax follows the delivery address."><input value={p.shipTo ?? ''} onChange={e => set({ shipTo: e.target.value })} /></Field>}
        {US && <Field label="Sales tax rate (%)" hint={`Rate where they take delivery. Empty = your default (${biz?.taxRate ?? 0}%).`}><input type="number" step="0.001" min="0" max="20" value={p.taxRate ?? ''} onChange={e => set({ taxRate: e.target.value === '' ? undefined : numIn(e.target.value) })} /></Field>}
        {US && <div className="field span2">
          <span className="lbl">Tax-exempt customer</span>
          <label className="check"><input type="checkbox" checked={!!p.taxExempt} onChange={e => set({ taxExempt: e.target.checked, taxKind: e.target.checked ? (p.taxKind ?? 'resale') : p.taxKind })} /> No sales tax on their invoices (buys to resell, nonprofit, government…)</label>
          <span className="hint">Keep their signed exemption or resale certificate. Without a valid one, you can be held for the tax.</span>
        </div>}
        {US && p.taxExempt && <Field label="Exemption type"><select value={p.taxKind ?? 'resale'} onChange={e => set({ taxKind: e.target.value as Party['taxKind'] })}>{EXEMPT_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
        {US && p.taxExempt && <Field label="Certificate number" hint={!(p.taxCert ?? '').trim() ? <span className="warn-t">None on file yet</span> : undefined}><input value={p.taxCert ?? ''} onChange={e => set({ taxCert: e.target.value })} /></Field>}
        {US && p.taxExempt && <Field label="Issued by state"><select value={p.taxCertState ?? ''} onChange={e => set({ taxCertState: e.target.value })}><option value="">Choose…</option>{US_STATES.map(s => <option key={s.code} value={s.code}>{s.code}</option>)}</select></Field>}
        {US && p.taxExempt && <Field label="Certificate expires" hint="Empty if it does not expire"><input type="date" value={p.taxCertExpires ?? ''} onChange={e => set({ taxCertExpires: e.target.value })} /></Field>}
        {IN && <Field label="Distance (km)" hint="For e-way bills"><input type="number" value={p.distanceKm || ''} onChange={e => set({ distanceKm: numIn(e.target.value) })} /></Field>}
        {biz?.features.drugLicence && <Field label="Drug licence no." span={2}><input value={p.dlNo} onChange={e => set({ dlNo: e.target.value })} placeholder="20B / 21B …" /></Field>}
        <Field label={US ? 'Payment terms (net days)' : 'Credit days'} hint={US ? '30 = Net 30, 0 = due on receipt' : undefined}><input type="number" disabled={!terms} value={p.creditDays} onChange={e => set({ creditDays: numIn(e.target.value) })} /></Field>
        {US && <Field label="Early-pay discount (%)" hint="The 2 in 2/10 Net 30. Empty = none."><input type="number" step="0.1" min="0" max="25" disabled={!terms} value={p.earlyPct || ''} onChange={e => set({ earlyPct: numIn(e.target.value) })} /></Field>}
        {US && !!p.earlyPct && <Field label="…if paid within (days)" hint="The 10 in 2/10 Net 30"><input type="number" min="1" disabled={!terms} value={p.earlyDays || ''} onChange={e => set({ earlyDays: numIn(e.target.value) })} /></Field>}
        <Field label={`Credit limit (${sym()})`} hint="0 = no limit"><input type="number" disabled={!terms} value={p.creditLimit || ''} onChange={e => set({ creditLimit: numIn(e.target.value) })} /></Field>
        <Field label="Price list">
          <select value={p.priceTier} onChange={e => set({ priceTier: e.target.value as Party['priceTier'] })}>
            <option value="wholesale">Wholesale rate</option><option value="retail">Retail rate</option>
          </select>
        </Field>
        {p.type !== 'customer' && <Field label="Delivers in (days)" hint="From order to delivery. Times your reorders."><input type="number" min="0" value={p.leadDays || ''} placeholder="3" onChange={e => set({ leadDays: numIn(e.target.value) || undefined })} /></Field>}
        {p.type !== 'customer' && <Field label={`Minimum order (${sym()})`} hint="0 = none"><input type="number" min="0" value={p.minOrder || ''} onChange={e => set({ minOrder: numIn(e.target.value) || undefined })} /></Field>}
        <Field label={`Opening balance (${sym()})`} hint="+ they owe you · − you owe them"><input type="number" disabled={!terms} value={p.openingBalance || ''} onChange={e => set({ openingBalance: numIn(e.target.value) })} /></Field>
        <Field label="Notes" span={4}><input value={p.notes} onChange={e => set({ notes: e.target.value })} /></Field>
      </div>
      <div className="modal-foot">
        <button className="btn" onClick={() => onClose()}>Cancel</button>
        <button className="btn primary" onClick={save}>{US ? 'Save customer or vendor' : 'Save party'}</button>
      </div>
    </Modal>
  )
}

type Filter = 'customer' | 'supplier' | 'due'

export function PartiesPage() {
  const parties = useParties()
  const balances = useBalances()
  const [tab, setTab] = useState<Filter>('customer')
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Party | 'new' | null>(null)
  const list = parties.filter(p => {
    const b = balances.get(p.id) ?? 0
    if (tab === 'customer' && p.type === 'supplier') return false
    if (tab === 'supplier' && p.type === 'customer') return false
    if (tab === 'due' && b <= 0) return false
    return !q || `${p.name} ${p.city} ${p.phone} ${p.gstin}`.toLowerCase().includes(q.toLowerCase())
  }).sort((a, b) => tab === 'due' ? (balances.get(b.id) ?? 0) - (balances.get(a.id) ?? 0) : a.name.localeCompare(b.name))
  const receivable = parties.reduce((a, p) => a + Math.max(0, balances.get(p.id) ?? 0), 0)
  const payable = parties.reduce((a, p) => a + Math.max(0, -(balances.get(p.id) ?? 0)), 0)
  return (
    <div>
      <PageHead title="Parties" sub="Customers, suppliers and their khata"
        actions={can('parties') && <button className="btn primary" onClick={() => setEditing('new')}><Icon name="plus" /> New party</button>} />
      <div className="stats">
        <Stat label="You will receive" value={money(receivable)} tone="warn" onClick={() => setTab('due')} />
        <Stat label="You will pay" value={money(payable)} onClick={() => setTab('supplier')} />
      </div>
      <div className="toolbar">
        <Tabs value={tab} onChange={setTab} tabs={[['customer', 'Customers'], ['supplier', 'Suppliers'], ['due', 'Money due']]} />
        <input className="search" placeholder={`Search name, city, phone, ${region().taxIdLabel}`} value={q} onChange={e => setQ(e.target.value)} />
      </div>
      {list.length === 0 ? <Empty title="No parties here yet">{can('parties') && <button className="btn" onClick={() => setEditing('new')}>Add a party</button>}</Empty> : (
        <div className="card table-wrap">
          <table className="list">
            <thead><tr><th className="l">Name</th><th className="l hide-sm">City</th><th className="l hide-sm">Phone</th><th className="l hide-sm">{region().taxIdLabel}</th><th className="r">Balance</th></tr></thead>
            <tbody>{list.map(p => {
              const b = balances.get(p.id) ?? 0
              return (
                <tr key={p.id} className="click" onClick={() => go('party/' + p.id)}>
                  <td className="l"><b>{p.name}</b>{p.type === 'supplier' && <span className="tag">supplier</span>}</td>
                  <td className="l hide-sm">{p.city}</td><td className="l hide-sm">{p.phone}</td><td className="l hide-sm mono">{p.gstin || <span className="muted">unregistered</span>}</td>
                  <td className={'r num ' + (b > 0 ? 'warn-t' : b < 0 ? 'info-t' : 'muted')}>{b === 0 ? 'Settled' : (b > 0 ? 'Get ' : 'Pay ') + money(Math.abs(b))}</td>
                </tr>
              )
            })}</tbody>
          </table>
        </div>
      )}
      {editing && <PartyEditor party={editing === 'new' ? undefined : editing} defaultType={tab === 'supplier' ? 'supplier' : 'customer'} onClose={() => setEditing(null)} />}
    </div>
  )
}

/** Prices agreed with one customer. They beat the price list and the last price paid. */
function SpecialPrices({ party }: { party: Party }) {
  const items = useItems()
  const edit = can('credit_terms')
  const rows = Object.entries(party.prices ?? {}).map(([itemId, price]) => ({ it: items.find(i => i.id === itemId), price })).filter((r): r is { it: Item; price: number } => !!r.it)
    .sort((a, b) => a.it.name.localeCompare(b.it.name))
  const list = (it: Item) => (party.priceTier === 'retail' ? it.saleRate : it.wholesaleRate)
  async function put(it: Item, v: number) {
    try { await setAgreedPrice(party.id, it.id, v); toast(v > 0 ? `${it.name}: ${money(v)} for ${party.name}` : 'Removed') } catch (e) { toast((e as Error).message, 'bad') }
  }
  return (
    <>
      <p className="hint mb">Prices agreed with this customer. They are used on orders and invoices ahead of the price list, and move with the cost when you accept a price change.</p>
      {edit && <div className="mb"><Picker items={items.filter(i => !i.service && !party.prices?.[i.id])} label={i => `${i.name} ${i.company} ${i.sku}`} placeholder="Add an item with an agreed price…" onPick={it => put(it, list(it))}
        render={i => <div className="opt"><span>{i.name}<small> {i.company}</small></span><small>{money(list(i))}</small></div>} /></div>}
      {rows.length === 0 ? <Empty title="No special prices yet"><p>This customer pays the {party.priceTier === 'retail' ? 'retail' : 'wholesale'} price list.</p></Empty> : (
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Item</th><th className="r">Price list</th><th className="r">Agreed price</th>{can('see_costs') && <th className="r hide-sm">Margin</th>}<th className="r"></th></tr></thead>
          <tbody>{rows.map(({ it, price }) => (
            <tr key={it.id}>
              <td className="l"><a href={'#/item/' + it.id}><b>{it.name}</b></a></td>
              <td className="r num muted">{money(list(it))}</td>
              <td className="r">{edit
                ? <input className="qty-in" type="number" step="any" min="0" defaultValue={price} key={price} aria-label={'Agreed price of ' + it.name} onBlur={e => { const v = numIn(e.target.value); if (v !== price) void put(it, v) }} />
                : <b className="num">{money(price)}</b>}</td>
              {can('see_costs') && <td className={'r num hide-sm ' + (price <= it.purchaseRate ? 'bad-t' : '')}>{price > 0 ? Math.round(((price - it.purchaseRate) / price) * 1000) / 10 + '%' : ''}</td>}
              <td className="r">{edit && <button className="btn icon ghost" aria-label={'Remove the agreed price of ' + it.name} onClick={() => put(it, 0)}><Icon name="x" size={16} /></button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </>
  )
}

export function PartyDetail({ id }: { id: string }) {
  const found = useLiveQuery(async () => (await db.parties.get(id)) ?? null, [id])
  const party = found ?? undefined
  const biz = useBusiness()
  const entries = useLiveQuery(() => db.entries.where('partyId').equals(id).sortBy('date'), [id]) ?? []
  const vouchers = useLiveQuery(() => db.vouchers.where('partyId').equals(id).reverse().sortBy('date'), [id]) ?? []
  const [editing, setEditing] = useState(false)
  const [tab, setTab] = useState<'ledger' | 'bills' | 'docs' | 'prices' | 'follow'>('bills')
  const [logging, setLogging] = useState(false)
  const follow = useLiveQuery(() => db.followups.where('partyId').equals(id).toArray(), [id]) ?? []
  const buying = useLiveQuery(async () => ({
    pos: (await db.pos.where('partyId').equals(id).toArray()).filter(poIsOpen),
    claims: (await db.claims.where('partyId').equals(id).toArray()).filter(c => !c.deleted && c.status === 'open'),
  }), [id])
  const { bills, advance } = useMemo(() => openBills(entries, party?.creditDays ?? 30), [entries, party?.creditDays])
  if (found === null) return <Missing what="party" />
  if (!party) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>
  const balance = entries.reduce((a, e) => a + e.amount, 0)
  const overdue = bills.filter(b => b.overdueDays > 0)
  const overdueAmt = overdue.reduce((a, b) => a + b.open, 0)
  const isCustomer = party.type !== 'supplier'
  const acct = account(entries, party.creditDays)
  const row = rowFor(party, acct, follow, biz)
  const nPrices = Object.keys(party.prices ?? {}).length
  const statement = () => { printHtml(statementHtml(biz, party, acct)); void logFollowUp(party, 'statement', 'Statement printed') }
  let running = 0

  const reminder = `${region().freeRate ? 'Hi' : 'Namaste'} ${party.name},\n\nThis is a gentle reminder from ${biz?.name ?? 'us'}. Your outstanding balance is ${money(balance)}` +
    (overdue.length ? `, of which ${money(overdueAmt)} is overdue:\n` + overdue.slice(0, 8).map(b => `• ${b.no} dated ${fmtDate(b.date)}: ${money(b.open)} (${nDays(b.overdueDays)} overdue)`).join('\n') : '.') +
    `\n\nPlease arrange the payment at the earliest.${biz?.bankDetails ? '\n' + biz.bankDetails : ''}\n\nThank you.`

  return (
    <div>
      <PageHead title={party.name} back="parties"
        sub={<>{party.city}{party.phone ? ' · ' + party.phone : ''}{party.gstin ? ' · ' + region().taxIdLabel + ' ' + party.gstin : ''}{party.dlNo ? ' · DL ' + party.dlNo : ''}</>}
        actions={<>
          {can('parties') && <button className="btn" onClick={() => setEditing(true)}><Icon name="edit" /> Edit</button>}
          {canMessage(party) && balance > 0 && <a className="btn" href={whatsappLink(party.phone, reminder, { email: party.email, subject: `Account reminder from ${biz?.name ?? ''}` })} target="_blank" rel="noreferrer"><Icon name="share" /> Send reminder</a>}
          {party.type !== 'supplier'
            ? <>{(can('orders') || can('sell')) && <button className="btn" onClick={() => go(`intake?party=${id}`)}><Icon name="msg" /> Read a text order</button>}{can('money_in') && <button className="btn" onClick={() => go(`new/receipt?party=${id}`)}>Receive payment</button>}{can('sell') && <button className="btn primary" onClick={() => go(`new/sale?party=${id}`)}>New sale</button>}</>
            : <>{can('buy') && <button className="btn" onClick={() => go(`po/new?party=${id}`)}><Icon name="clip" /> Purchase order</button>}{can('money_out') && <button className="btn" onClick={() => go(`new/payment?party=${id}`)}>Pay supplier</button>}{can('buy') && <button className="btn primary" onClick={() => go(`new/purchase?party=${id}`)}>New purchase</button>}</>}
        </>} />
      <div className="stats">
        <Stat label={balance >= 0 ? 'They owe you' : 'You owe them'} value={money(Math.abs(balance))} tone={balance > 0 ? 'warn' : undefined} />
        <Stat label="Overdue" value={money(overdueAmt)} tone={overdueAmt > 0 ? 'bad' : 'good'} sub={overdue.length ? `${overdue.length} ${overdue.length === 1 ? 'bill' : 'bills'} past ${nDays(party.creditDays)}` : 'Nothing overdue'} />
        <Stat meter={party.creditLimit ? { value: Math.max(balance, 0), max: party.creditLimit } : undefined} tone={party.creditLimit && balance > party.creditLimit ? 'bad' : party.creditLimit && balance > party.creditLimit * 0.8 ? 'warn' : undefined} label="Credit limit" value={party.creditLimit ? money(party.creditLimit) : 'No limit'} sub={party.creditLimit ? `${Math.round((Math.max(balance, 0) / party.creditLimit) * 100)}% used` : `${party.creditDays} days credit`} />
      </div>
      {isCustomer && row.hold.held && <div className="banner bad"><Icon name="lock" /> On credit hold. {row.hold.why}. New invoices need payment or a manager.</div>}
      {isCustomer && !row.hold.held && (row.todo === 'broken' || row.todo === 'do' || row.todo === 'promised') && <div className={'banner ' + (row.todo === 'promised' ? 'info' : 'warn')}><Icon name="wallet" /> {row.line}</div>}
      {!isCustomer && buying && (buying.pos.length > 0 || buying.claims.length > 0) && (
        <div className="chips mb">
          {buying.pos.map(p => <a key={p.id} className="chip-btn" href={'#/po/' + p.id}>{p.no} · expected {fmtDate(p.expected)}</a>)}
          {buying.claims.length > 0 && <a className="chip-btn" href="#/restock?tab=claims">They owe you {money(buying.claims.reduce((a, c) => a + c.amount, 0))} in credits</a>}
        </div>
      )}
      <Tabs value={tab} onChange={setTab} tabs={isCustomer
        ? [['bills', 'Open bills'], ['ledger', 'Ledger'], ['docs', 'All documents'], ['prices', 'Special prices' + (nPrices ? ` (${nPrices})` : '')], ['follow', 'Follow-ups' + (follow.length ? ` (${follow.length})` : '')]]
        : [['bills', 'Open bills'], ['ledger', 'Ledger'], ['docs', 'All documents']]} />
      {tab === 'bills' && (bills.length === 0 ? <Empty title="No open bills">{advance !== 0 && <p>Advance / unadjusted: {money(Math.abs(advance))}</p>}</Empty> : (
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Bill</th><th className="l">Date</th><th className="l">Due</th><th className="r">Bill amount</th><th className="r">Open</th><th className="r">Overdue</th></tr></thead>
          <tbody>{bills.map(b => (
            <tr key={b.voucherId} className={b.voucherId.startsWith('open:') ? '' : 'click'} onClick={() => !b.voucherId.startsWith('open:') && go('voucher/' + b.voucherId)}>
              <td className="l mono">{b.no}</td><td className="l">{fmtDate(b.date === '2000-01-01' ? '' : b.date)}</td><td className="l">{b.date === '2000-01-01' ? '' : fmtDate(b.due)}</td>
              <td className="r num">{money(Math.abs(b.amount))}</td><td className="r num"><b>{money(Math.abs(b.open))}</b></td>
              <td className={'r ' + (b.overdueDays > 30 ? 'bad-t' : b.overdueDays > 0 ? 'warn-t' : 'muted')}>{b.overdueDays ? nDays(b.overdueDays) : 'Not due'}</td>
            </tr>
          ))}</tbody>
        </table></div>
      ))}
      {tab === 'ledger' && (
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Date</th><th className="l">Particulars</th><th className="r">Debit (+)</th><th className="r">Credit (−)</th><th className="r">Balance</th></tr></thead>
          <tbody>{entries.map(e => {
            running += e.amount
            return (
              <tr key={e.id} className={e.voucherId.startsWith('open:') ? '' : 'click'} onClick={() => !e.voucherId.startsWith('open:') && go('voucher/' + e.voucherId)}>
                <td className="l">{e.kind === 'opening' ? 'Opening' : fmtDate(e.date)}</td>
                <td className="l">{e.kind === 'opening' ? 'Opening balance' : e.kind === 'settled' ? `Paid against ${e.no}` : `${VT[e.kind as keyof typeof VT]?.label ?? e.kind} ${e.no}`}</td>
                <td className="r num">{e.amount > 0 ? money(e.amount) : ''}</td><td className="r num">{e.amount < 0 ? money(-e.amount) : ''}</td>
                <td className="r num"><b>{money(Math.abs(running))}</b> <small className="muted">{running >= 0 ? 'Dr' : 'Cr'}</small></td>
              </tr>
            )
          })}</tbody>
        </table></div>
      )}
      {tab === 'docs' && <VoucherTable vouchers={vouchers} />}
      {tab === 'prices' && <SpecialPrices party={party} />}
      {tab === 'follow' && <>
        <div className="row gap mb mt">{(can('money_in') || can('sell')) && <button className="btn" onClick={() => setLogging(true)}><Icon name="phone" /> Log a call or a promise</button>}</div>
        <History row={row} onStatement={statement} />
      </>}
      {logging && <LogContact row={row} onClose={() => setLogging(false)} />}
      {editing && <PartyEditor party={party} onClose={() => setEditing(false)} />}
    </div>
  )
}

export function VoucherTable({ vouchers }: { vouchers: import('../lib/types').Voucher[] }) {
  if (!vouchers.length) return <Empty title="Nothing here yet" />
  return (
    <div className="card table-wrap"><table className="list">
      <thead><tr><th className="l">Date</th><th className="l">Type</th><th className="l">No.</th><th className="l">Party</th><th className="l hide-sm">Mode</th><th className="r">Amount</th></tr></thead>
      <tbody>{vouchers.map(v => (
        <tr key={v.id} className={'click' + (v.status === 'cancelled' ? ' cancelled' : '')} onClick={() => go('voucher/' + v.id)}>
          <td className="l">{fmtDate(v.date)}</td><td className="l"><span className={'tag t-' + v.type}>{VT[v.type].label}</span>{v.channel === 'b2c' && v.type === 'sale' && <span className="tag">{region().freeRate ? 'Counter' : 'B2C'}</span>}</td>
          <td className="l mono">{v.no}</td><td className="l">{v.partyName || v.category}</td><td className="l hide-sm">{v.type === 'adjust' ? '' : v.paid || v.amount ? (region().freeRate ? payModeLabel(v.mode) : v.mode) : (region().freeRate ? 'On account' : 'credit')}</td>
          <td className="r num">{v.status === 'cancelled' ? 'Cancelled' : money(v.lines.length ? v.totals.total : v.amount)}</td>
        </tr>
      ))}</tbody>
    </table></div>
  )
}
