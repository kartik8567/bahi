import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, saveRecord, setMeta } from '../lib/db'
import { audit, can } from '../lib/auth'
import { fmtDate, money, today } from '../lib/format'
import { useBalances, useBusiness, useParties } from '../lib/hooks'
import { chequeList, dueList, type ChequeRow, type DueRow } from '../lib/insights'
import { canMessage, whatsappLink } from '../lib/print'
import { region } from '../lib/region'
import { L } from '../i18n'
import { SplitBar } from '../charts'
import { Empty, Icon, PageHead, Stat, Tabs, go, query, toast } from '../ui'

type Tab = 'owed' | 'cheques'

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

export default function Collect() {
  const [tab, setTab] = useState<Tab>((query('tab') as Tab) || 'owed')
  const biz = useBusiness()
  const parties = useParties()
  const balances = useBalances()
  const dues = useLiveQuery(() => dueList(parties), [parties, balances]) ?? null
  const reminded = useLiveQuery(async () => {
    const m = new Map<string, string>()
    await db.meta.where('key').startsWith('remind:').each(r => m.set(r.key.slice(7), String(r.value)))
    return m
  }, []) ?? new Map<string, string>()
  const vouchers = useLiveQuery(() => db.vouchers.where('type').anyOf('receipt', 'payment').toArray(), []) ?? []
  const cheques = chequeList(vouchers)
  const t = today()

  if (!dues) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>

  const overdueRows = dues.filter(d => d.overdue > 0)
  const totalOwed = dues.reduce((a, d) => a + d.balance, 0)
  const totalOverdue = overdueRows.reduce((a, d) => a + d.overdue, 0)
  const callable = overdueRows.filter(d => canMessage(d.party) && reminded.get(d.party.id) !== t)
  const chequesIn = cheques.filter(c => c.v.type === 'receipt')
  const chequesDue = cheques.filter(c => c.group === 'overdue' || c.group === 'today')

  function remind(d: DueRow) {
    window.open(whatsappLink(d.party.phone, reminderText(biz?.name ?? '', d.party.name, d.overdue, d.balance), { email: d.party.email, subject: `Payment reminder from ${biz?.name ?? ''}` }), '_blank', 'noopener')
    void setMeta('remind:' + d.party.id, t)
  }
  function remindNext() { if (callable[0]) remind(callable[0]) }

  return (
    <div>
      <PageHead title="Collect money" sub="Who owes you, who to remind today, and cheques waiting to clear"
        actions={tab === 'owed' && callable.length > 0 ? <button className="btn primary" onClick={remindNext}><Icon name="share" /> Send next reminder <span className="kbd">{callable.length} left</span></button> : undefined} />

      <div className="stats">
        <Stat label="Customers owe you" value={money(totalOwed)} sub={`${dues.length} ${dues.length === 1 ? 'customer' : 'customers'}`} />
        <Stat label="Overdue" value={money(totalOverdue)} tone={totalOverdue ? 'bad' : 'good'} sub={totalOverdue ? `${overdueRows.length} to chase` : 'Nobody is late'} meter={totalOwed > 0 ? { value: totalOverdue, max: totalOwed } : undefined} />
        <Stat label="Reminded today" value={String(overdueRows.filter(d => reminded.get(d.party.id) === t).length)} sub={callable.length ? `${callable.length} still to remind` : 'All done'} tone={callable.length ? undefined : 'good'} />
        <Stat label="Cheques in hand" value={money(chequesIn.reduce((a, c) => a + c.v.amount, 0))} sub={chequesDue.length ? `${chequesDue.length} due to deposit` : `${chequesIn.length} waiting`} tone={chequesDue.length ? 'warn' : undefined} />
      </div>

      {dues.length > 0 && tab === 'owed' && (
        <section className="card pad-card">
          <SplitBar parts={[
            { label: 'Not due yet', value: Math.max(0, totalOwed - totalOverdue), tone: 'good' },
            { label: 'Overdue', value: totalOverdue, tone: 'bad' },
          ]} />
        </section>
      )}

      <div className="toolbar"><Tabs value={tab} onChange={setTab} tabs={[['owed', `Customers (${dues.length})`], ['cheques', `Cheques (${cheques.length})`]]} /></div>

      {tab === 'owed' && (dues.length === 0
        ? <Empty title="Nobody owes you anything"><p>When you sell on credit, customers who owe you appear here, oldest and biggest first.</p></Empty>
        : <ul className="card clist">
          {dues.map(d => {
            const done = reminded.get(d.party.id) === t
            return (
              <li key={d.party.id} className={d.overdue > 0 ? '' : 'calm'}>
                <a href={'#/party/' + d.party.id} className="grow">
                  <b>{d.party.name}</b>
                  <span className="muted small">
                    {d.overdue > 0 ? `${d.bills} ${d.bills === 1 ? 'bill' : 'bills'} overdue · oldest ${d.oldestDays} days late` : 'Not due yet'}
                    {d.party.city ? ' · ' + d.party.city : ''}
                  </span>
                  {d.party.creditLimit > 0 && d.limitUsed >= 0.8 && <span className="chip bad">{Math.round(d.limitUsed * 100)}% of credit limit used</span>}
                </a>
                <span className="right">
                  <b className={'num ' + (d.overdue > 0 ? 'bad-t' : '')}>{money(d.overdue > 0 ? d.overdue : d.balance)}</b>
                  {d.overdue > 0 && d.balance - d.overdue > 0.5 && <small className="muted">of {money(d.balance)}</small>}
                </span>
                <span className="row gap">
                  {d.party.phone && <a className="btn sm ghost icon" href={'tel:' + d.party.phone} aria-label={'Call ' + d.party.name} title="Call"><Icon name="phone" size={15} /></a>}
                  {d.party.phone && <button className={'btn sm' + (done ? ' ghost' : '')} onClick={() => remind(d)} title="Send a WhatsApp reminder"><Icon name="share" size={15} /> {done ? 'Reminded' : 'Remind'}</button>}
                  {can('money_in') && <button className="btn sm primary" onClick={() => go('new/receipt?party=' + d.party.id)}>Got payment</button>}
                </span>
              </li>
            )
          })}
        </ul>)}

      {tab === 'cheques' && <Cheques rows={cheques} t={t} />}
    </div>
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
                    <small className="muted">{r.days < 0 ? `${-r.days} days ago` : r.due === t ? 'today' : `in ${r.days} days`}</small>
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
