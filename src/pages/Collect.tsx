import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, saveRecord } from '../lib/db'
import { audit, can } from '../lib/auth'
import { collectRows, holdDaysOf, kindText, logFollowUp, setHold, statementHtml, statementText, stepMessage, type CollectRow } from '../lib/collect'
import { addDays, fmtDate, money, nDays, today } from '../lib/format'
import { useBalances, useBusiness, useParties } from '../lib/hooks'
import { chequeList, type ChequeRow } from '../lib/insights'
import { canMessage, printHtml, whatsappLink } from '../lib/print'
import { region } from '../lib/region'
import { L } from '../i18n'
import { SplitBar } from '../charts'
import type { FollowKind, FollowUp, Party } from '../lib/types'
import { Empty, Field, Icon, Modal, PageHead, Stat, Tabs, go, numIn, query, toast } from '../ui'

type Tab = 'todo' | 'owed' | 'cheques'

/** The reminder a customer receives, in the language the owner is using. */
export function reminderText(bizName: string, name: string, overdue: number, balance: number) {
  if (region().freeRate) return overdue > 0
    ? `Hi ${name}, a friendly reminder from ${bizName}: ${money(overdue)} is past due (total balance ${money(balance)}). Please send payment when you can, or let us know if you have a question. Thank you.`
    : `Hi ${name}, a note from ${bizName}: your balance with us is ${money(balance)}. Please pay when convenient. Thank you.`
  return overdue > 0
    ? L(`Namaste ${name}, a friendly reminder from ${bizName}: ${money(overdue)} is overdue (total balance ${money(balance)}). Kindly arrange the payment. Thank you.`,
        `नमस्ते ${name} जी, ${bizName} की ओर से याद दिलाना चाहते हैं: ${money(overdue)} का भुगतान बाकी है (कुल बकाया ${money(balance)})। कृपया जल्द भुगतान कर दें। धन्यवाद।`)
    : L(`Namaste ${name}, a note from ${bizName}: your balance with us is ${money(balance)}. Kindly pay when convenient. Thank you.`,
        `नमस्ते ${name} जी, ${bizName} की ओर से: आपका कुल बकाया ${money(balance)} है। सुविधानुसार भुगतान कर दें। धन्यवाद।`)
}

const TODO_CHIP: Record<CollectRow['todo'], [string, string]> = { broken: ['Promise broken', 'bad'], do: ['Do today', 'warn'], waiting: ['Waiting', ''], promised: ['Promised', 'info'], none: ['', ''] }

export default function Collect() {
  const [tab, setTab] = useState<Tab>((query('tab') as Tab) || 'todo')
  const biz = useBusiness()
  const parties = useParties()
  const balances = useBalances()
  const rows = useLiveQuery(() => collectRows(parties, biz), [parties, balances, biz?.holdDays]) ?? null
  const vouchers = useLiveQuery(() => db.vouchers.where('type').anyOf('receipt', 'payment').toArray(), []) ?? []
  const cheques = chequeList(vouchers)
  const [logFor, setLogFor] = useState<CollectRow | null>(null)
  const [open, setOpen] = useState('')
  const t = today()

  if (!rows) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>

  const todo = rows.filter(r => r.todo === 'broken' || r.todo === 'do')
  const totalOwed = rows.reduce((a, r) => a + Math.max(0, r.acct.balance), 0)
  const totalOverdue = rows.reduce((a, r) => a + r.acct.overdue, 0)
  const promised = rows.filter(r => r.todo === 'promised')
  const held = rows.filter(r => r.hold.held)
  const age = rows.reduce((a, r) => ({ current: a.current + r.acct.aging.current, d30: a.d30 + r.acct.aging.d30, d60: a.d60 + r.acct.aging.d60, d90: a.d90 + r.acct.aging.d90, over: a.over + r.acct.aging.over }), { current: 0, d30: 0, d60: 0, d90: 0, over: 0 })
  const chequesIn = cheques.filter(c => c.v.type === 'receipt')
  const chequesDue = cheques.filter(c => c.group === 'overdue' || c.group === 'today')
  const nextMsg = todo.find(r => r.todo === 'do' && (r.step?.id === 'remind' || r.step?.id === 'firm' || r.step?.id === 'final') && canMessage(r.party))

  /** Open the owner's own mail or text app with the message for this customer's step, and note that it was sent. */
  function message(r: CollectRow) {
    const step = r.step?.id ?? 'remind'
    const name = biz?.name ?? ''
    const text = step === 'firm' ? stepMessage('firm', name, r.party, r.acct) + '\n\n' + statementText(name, r.party, r.acct, biz?.bankDetails) : step === 'remind' ? reminderText(name, r.party.name, r.acct.overdue, r.acct.balance) : stepMessage(step, name, r.party, r.acct)
    window.open(whatsappLink(r.party.phone, text, { email: r.party.email, subject: `${step === 'final' ? 'Final notice' : step === 'firm' ? 'Statement and second notice' : 'Payment reminder'} from ${name}` }), '_blank', 'noopener')
    void logFollowUp(r.party, step === 'firm' ? 'statement' : 'reminder', r.step?.label ?? 'Reminder')
  }
  function statement(r: CollectRow) {
    printHtml(statementHtml(biz, r.party, r.acct))
    void logFollowUp(r.party, 'statement', 'Statement printed')
  }

  const list = tab === 'todo' ? todo : rows
  return (
    <div>
      <PageHead title="Collect money" sub="Who to chase today, what they promised, and who is on hold"
        actions={tab !== 'cheques' && nextMsg ? <button className="btn primary" onClick={() => message(nextMsg)}><Icon name="share" /> Send next reminder <span className="kbd">{todo.filter(r => r.todo === 'do' && canMessage(r.party)).length} left</span></button> : undefined} />

      <div className="stats">
        <Stat label="Customers owe you" value={money(totalOwed)} sub={`${rows.filter(r => r.acct.balance > 0.5).length} ${rows.length === 1 ? 'customer' : 'customers'}`} />
        <Stat label="Overdue" value={money(totalOverdue)} tone={totalOverdue ? 'bad' : 'good'} sub={totalOverdue ? `${rows.filter(r => r.acct.overdue > 0.5).length} late` : 'Nobody is late'} meter={totalOwed > 0 ? { value: totalOverdue, max: totalOwed } : undefined} />
        <Stat label="To do today" value={String(todo.length)} tone={todo.length ? 'warn' : 'good'} sub={todo.filter(r => r.todo === 'broken').length ? `${todo.filter(r => r.todo === 'broken').length} broken promises` : todo.length ? 'Reminders and calls due' : 'All done'} onClick={() => setTab('todo')} />
        <Stat label="Promised" value={money(promised.reduce((a, r) => a + (r.promise?.promiseAmount || r.acct.overdue), 0))} sub={promised.length ? `${promised.length} waiting on a date` : 'No open promises'} />
        <Stat label="On credit hold" value={String(held.length)} tone={held.length ? 'bad' : undefined} sub={holdDaysOf(biz) ? `Starts at ${holdDaysOf(biz)} days late` : 'Automatic hold is off'} />
        <Stat label="Cheques in hand" value={money(chequesIn.reduce((a, c) => a + c.v.amount, 0))} sub={chequesDue.length ? `${chequesDue.length} due to deposit` : `${chequesIn.length} waiting`} tone={chequesDue.length ? 'warn' : undefined} onClick={() => setTab('cheques')} />
      </div>

      {totalOwed > 0 && tab !== 'cheques' && (
        <section className="card pad-card">
          <SplitBar parts={[
            { label: 'Not due yet', value: age.current, tone: 'good' }, { label: '1–30 days late', value: age.d30, tone: 'warn' },
            { label: '31–60', value: age.d60, tone: 'serious' }, { label: '61–90', value: age.d90, tone: 'bad' }, { label: 'Over 90', value: age.over, tone: 'bad' },
          ].filter(p => p.value > 0.5) as never} />
        </section>
      )}

      <div className="toolbar"><Tabs value={tab} onChange={setTab} tabs={[['todo', `To do today (${todo.length})`], ['owed', `Everyone who owes (${rows.length})`], ['cheques', `Cheques (${cheques.length})`]]} /></div>

      {tab !== 'cheques' && (list.length === 0
        ? <Empty title={tab === 'todo' ? 'Nothing to chase today' : 'Nobody owes you anything'}><p>{tab === 'todo' ? 'Everyone who is late has been contacted, or has promised a date. They come back here when the next step is due or a promise is broken.' : 'When you sell on credit, customers who owe you appear here.'}</p></Empty>
        : <ul className="card clist">
          {list.map(r => {
            const [chip, tone] = TODO_CHIP[r.todo]
            const act = r.todo === 'broken' || r.todo === 'do'
            const callFirst = r.todo === 'broken' || r.step?.id === 'call' || r.step?.id === 'hold'
            return (
              <li key={r.party.id} className={r.acct.overdue > 0 ? 'crow' : 'crow calm'}>
                <a href={'#/party/' + r.party.id} className="grow">
                  <b>{r.party.name}{r.hold.held && <span className="tag bad">On hold</span>}</b>
                  <span className="muted small ux">
                    {r.acct.overdue > 0 ? `${r.acct.late.length} ${r.acct.late.length === 1 ? 'bill' : 'bills'} late · oldest ${nDays(r.acct.oldestDays)}${r.step ? ' · ' + r.step.label : ''}` : 'Not due yet'}
                    {r.party.city ? ' · ' + r.party.city : ''}
                  </span>
                  <span className={'cline ' + (r.todo === 'broken' ? 'bad-t' : act ? 'warn-t' : 'muted')}>{chip && <span className={'chip ' + tone}>{chip}</span>} {r.line}</span>
                  {r.party.creditLimit > 0 && r.limitUsed >= 0.8 && <span className="chip bad">{Math.round(r.limitUsed * 100)}% of credit limit used</span>}
                </a>
                <span className="right">
                  <b className={'num ' + (r.acct.overdue > 0 ? 'bad-t' : '')}>{money(r.acct.overdue > 0 ? r.acct.overdue : r.acct.balance)}</b>
                  {r.acct.overdue > 0 && r.acct.balance - r.acct.overdue > 0.5 && <small className="muted">of {money(r.acct.balance)}</small>}
                </span>
                <span className="row gap wrap">
                  {r.party.phone && <a className={'btn sm' + (act && callFirst ? ' primary' : '')} href={'tel:' + r.party.phone} aria-label={'Call ' + r.party.name}><Icon name="phone" size={15} /> Call</a>}
                  {canMessage(r.party) && r.acct.overdue > 0 && <button className={'btn sm' + (act && !callFirst ? ' primary' : '')} onClick={() => message(r)}><Icon name="share" size={15} /> {r.step?.id === 'firm' ? 'Statement' : r.step?.id === 'final' ? 'Final notice' : 'Remind'}</button>}
                  <button className="btn sm" onClick={() => setLogFor(r)}>Log…</button>
                  {can('money_in') && <button className="btn sm" onClick={() => go('new/receipt?party=' + r.party.id)}>Got payment</button>}
                  <button className="btn sm ghost icon" aria-expanded={open === r.party.id} aria-label={'History for ' + r.party.name} onClick={() => setOpen(open === r.party.id ? '' : r.party.id)}><Icon name="clock" size={15} /></button>
                </span>
                {open === r.party.id && <History row={r} onStatement={() => statement(r)} />}
              </li>
            )
          })}
        </ul>)}

      {tab === 'cheques' && <Cheques rows={cheques} t={t} />}
      {logFor && <LogContact row={logFor} onClose={() => setLogFor(null)} />}
    </div>
  )
}

/** What has been done with this customer so far, a statement to print, and the hold switch. */
export function History({ row, onStatement }: { row: CollectRow; onStatement: () => void }) {
  const items = useLiveQuery(() => db.followups.where('partyId').equals(row.party.id).reverse().sortBy('at'), [row.party.id]) ?? []
  const mode = row.party.hold ?? 'auto'
  return (
    <div className="chist">
      <div className="row gap wrap">
        <button className="btn sm" onClick={onStatement}><Icon name="print" size={15} /> Print statement</button>
        {can('credit_terms') && <label className="row gap small">Credit hold
          <select value={mode} style={{ width: 'auto' }} onChange={e => void setHold(row.party, e.target.value === 'auto' ? undefined : (e.target.value as Party['hold'])).then(() => toast('Saved'))}>
            <option value="auto">Automatic{row.hold.held && mode === 'auto' ? ' (on hold now)' : ''}</option><option value="on">On hold</option><option value="off">Never hold</option>
          </select></label>}
        {row.hold.held && <span className="muted small">{row.hold.why}</span>}
      </div>
      {items.length === 0 ? <p className="muted small">Nothing logged yet.</p> : (
        <ul className="tl">{items.slice(0, 8).map((f: FollowUp) => (
          <li key={f.id}><span className="tl-when">{fmtDate(f.date)}</span><span><b>{kindText(f.kind)}</b>{f.kind === 'promise' ? ` · ${f.promiseAmount ? money(f.promiseAmount) + ' ' : ''}by ${fmtDate(f.promiseDate)}` : ''}{f.note ? ' · ' + f.note : ''}{f.by ? <span className="muted"> · {f.by}</span> : null}</span></li>
        ))}</ul>
      )}
    </div>
  )
}

const OUTCOMES: [string, string, FollowKind][] = [
  ['promise', 'Promised a date', 'promise'], ['spoke', 'Spoke, no date', 'call'], ['msg', 'Left a message', 'call'], ['dispute', 'Disputes an invoice', 'dispute'], ['note', 'Just a note', 'note'],
]
/** Record what happened on a call: the date they promised, a dispute, or a note. */
export function LogContact({ row, onClose }: { row: CollectRow; onClose: () => void }) {
  const [what, setWhat] = useState('promise')
  const [date, setDate] = useState(addDays(today(), 3))
  const [amount, setAmount] = useState(Math.round(row.acct.overdue * 100) / 100)
  const [note, setNote] = useState('')
  async function save() {
    const o = OUTCOMES.find(x => x[0] === what)!
    if (what === 'promise' && date < today()) return toast('Pick a date from today on', 'bad')
    await logFollowUp(row.party, o[2], note || (what === 'promise' ? '' : o[1]), what === 'promise' ? { date, amount } : undefined)
    toast(what === 'promise' ? `${row.party.name} promised ${money(amount)} by ${fmtDate(date)}` : 'Logged')
    onClose()
  }
  return (
    <Modal title={'Log a contact · ' + row.party.name} onClose={onClose}>
      <div className="seg wrapseg" role="radiogroup">{OUTCOMES.map(([k, l]) => <button key={k} role="radio" aria-checked={what === k} className={what === k ? 'on' : ''} onClick={() => setWhat(k)}>{l}</button>)}</div>
      {what === 'promise' && (
        <div className="form-grid mt">
          <Field label="They will pay by"><input type="date" value={date} min={today()} onChange={e => setDate(e.target.value)} /></Field>
          <Field label="Amount promised" hint={`Past due is ${money(row.acct.overdue)}`}><input type="number" step="any" min={0} value={amount || ''} onChange={e => setAmount(numIn(e.target.value))} /></Field>
        </div>
      )}
      <Field label="Note"><textarea rows={3} value={note} placeholder={what === 'dispute' ? 'Which invoice, and what they say is wrong' : 'Who you spoke to, what was said'} onChange={e => setNote(e.target.value)} /></Field>
      <p className="muted small">{what === 'promise' ? 'They leave your to-do list until that date. If the money has not come by then, they return at the top as a broken promise.' : 'This is saved on the customer and shows in their history.'}</p>
      <div className="row gap end mt"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save</button></div>
    </Modal>
  )
}

const GROUPS: [ChequeRow['group'], string, string][] = [
  ['overdue', 'Date has passed', 'bad'], ['today', 'Today', 'warn'], ['soon', 'Next 7 days', ''], ['later', 'Later', ''],
]

function Cheques({ rows, t }: { rows: ChequeRow[]; t: string }) {
  if (!rows.length) return <Empty title="No cheques waiting"><p>Payments you record with mode “Cheque” show up here until you mark them cleared. Post-dated cheques are listed by their date.</p></Empty>
  async function clear(r: ChequeRow) {
    if (!can(r.v.type === 'receipt' ? 'money_in' : 'money_out')) { toast('You do not have permission for this', 'bad'); return }
    const cur = await db.vouchers.get(r.v.id)
    if (!cur) return
    await saveRecord('vouchers', { ...cur, chequeDone: true })
    await audit('cheque.clear', cur.no, cur.partyName)
    toast(`${cur.no} marked as cleared`)
  }
  return (
    <div>
      <p className="muted small hint-line">Cheque payments are already counted in the party's balance. Mark one cleared when the bank has paid it. If it bounces, open it and cancel the entry so the balance comes back.</p>
      {GROUPS.map(([g, title, tone]) => {
        const list = rows.filter(r => r.group === g)
        if (!list.length) return null
        return (
          <section key={g} className="chq-group">
            <div className="panel-head spaced"><h3>{title}</h3><span className="muted small">{list.length} · {money(list.reduce((a, r) => a + r.v.amount, 0))}</span></div>
            <ul className="card clist">
              {list.map(r => (
                <li key={r.v.id}>
                  <a href={'#/voucher/' + r.v.id} className="grow">
                    <b>{r.v.partyName || r.v.category}</b>
                    <span className="muted small">{r.v.type === 'receipt' ? 'Received' : 'Given'} · {r.v.ref || 'no cheque no.'} · dated {fmtDate(r.due)}</span>
                  </a>
                  <span className="right">
                    <b className={'num ' + (tone === 'bad' ? 'bad-t' : tone === 'warn' ? 'warn-t' : '')}>{money(r.v.amount)}</b>
                    <small className="muted">{r.days < 0 ? `${nDays(-r.days)} ago` : r.due === t ? 'today' : `in ${nDays(r.days)}`}</small>
                  </span>
                  <button className="btn sm" onClick={() => clear(r)}><Icon name="bill" size={15} /> Cleared</button>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
