// Collections: who to chase today, what to say, what they promised, and when to stop selling to them.
//
// Getting paid slips because it depends on someone remembering. This turns it into a list: each late customer sits on
// a step of a ladder (reminder, call, firm call, hold, final notice), and shows up as work only when the next step is
// due or a promise was broken. Bahi never sends anything itself: it opens the owner's own mail, text or phone app.
import { db, saveRecord, uid } from './db'
import { actor, audit } from './auth'
import { addDays, daysBetween, fmtDate, money, nDays, today } from './format'
import { openBills, type OpenBill } from './post'
import { region } from './region'
import type { Business, Entry, FollowKind, FollowUp, Party } from './types'

export type Step = { id: 'remind' | 'call' | 'firm' | 'hold' | 'final'; from: number; label: string; todo: string }
/** Days late -> what to do. Based on the ladder trade credit managers describe: remind, call, firm call, hold, final notice. */
export const LADDER: Step[] = [
  { id: 'remind', from: 1, label: 'Friendly reminder', todo: 'Send a reminder' },
  { id: 'call', from: 10, label: 'Phone call', todo: 'Call and ask for a payment date' },
  { id: 'firm', from: 30, label: 'Statement and firm call', todo: 'Send a statement, then call' },
  { id: 'hold', from: 60, label: 'Credit hold', todo: 'Tell them the account is on hold' },
  { id: 'final', from: 90, label: 'Final notice', todo: 'Send a final notice' },
]
export const stepFor = (daysLate: number): Step | null => [...LADDER].reverse().find(s => daysLate >= s.from) ?? null

export const holdDaysOf = (biz: Pick<Business, 'holdDays'> | undefined) => biz?.holdDays ?? 60

export type Hold = { held: boolean; why: string }
/** Should new invoices to this customer be stopped? A hand-set hold wins; otherwise the oldest late invoice decides. */
export function holdState(party: Pick<Party, 'hold'> | undefined, oldestDays: number, biz: Pick<Business, 'holdDays'> | undefined): Hold {
  if (!party) return { held: false, why: '' }
  if (party.hold === 'on') return { held: true, why: 'Put on hold by hand' }
  if (party.hold === 'off') return { held: false, why: '' }
  const d = holdDaysOf(biz)
  return d > 0 && oldestDays >= d ? { held: true, why: `Oldest invoice is ${nDays(oldestDays)} late (hold starts at ${d})` } : { held: false, why: '' }
}

export type Aging = { current: number; d30: number; d60: number; d90: number; over: number }
export type Account = {
  balance: number
  overdue: number
  bills: OpenBill[] // open bills, oldest first
  late: OpenBill[]
  oldestDays: number // days late of the oldest dated invoice (an opening balance has no date and does not count)
  aging: Aging
  advance: number
}
/** One customer's position, from their ledger entries. */
export function account(entries: Entry[], creditDays: number, asOf = today()): Account {
  const { bills, advance } = openBills(entries, creditDays, asOf)
  const late = bills.filter(b => b.overdueDays > 0 && b.open > 0)
  const dated = late.filter(b => !b.voucherId.startsWith('open:'))
  const aging: Aging = { current: 0, d30: 0, d60: 0, d90: 0, over: 0 }
  for (const b of bills) {
    const d = b.voucherId.startsWith('open:') ? (b.overdueDays > 0 ? 1 : 0) : b.overdueDays
    aging[d <= 0 ? 'current' : d <= 30 ? 'd30' : d <= 60 ? 'd60' : d <= 90 ? 'd90' : 'over'] += b.open
  }
  return {
    balance: entries.reduce((a, e) => a + e.amount, 0), overdue: late.reduce((a, b) => a + b.open, 0), bills, late,
    oldestDays: dated.length ? Math.max(...dated.map(b => b.overdueDays)) : late.length ? 1 : 0, aging, advance,
  }
}

export type Todo = 'broken' | 'do' | 'waiting' | 'promised' | 'none'
export type CollectRow = {
  party: Party
  acct: Account
  step: Step | null
  hold: Hold
  todo: Todo
  line: string // one sentence: what to do, or what we are waiting for
  promise?: FollowUp
  last?: FollowUp
  limitUsed: number
}

const CONTACT: FollowKind[] = ['reminder', 'statement', 'call', 'promise']
const ago = (d: string, t: string) => { const n = daysBetween(d, t); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${nDays(n)} ago` }
const KIND_PAST: Record<FollowKind, string> = { reminder: 'Reminded', statement: 'Statement sent', call: 'Called', promise: 'Promise taken', note: 'Note added', dispute: 'Dispute logged', hold: 'Put on hold', release: 'Hold released' }
export const kindText = (k: FollowKind) => KIND_PAST[k]

/** Where one customer stands today, given what has already been done. Pure, so it can be tested. */
export function rowFor(party: Party, acct: Account, follow: FollowUp[], biz: Pick<Business, 'holdDays'> | undefined, t = today()): CollectRow {
  const step = acct.overdue > 0.5 ? stepFor(acct.oldestDays) : null
  const hold = holdState(party, acct.oldestDays, biz)
  const mine = follow.filter(f => !f.deleted).sort((a, b) => b.at - a.at)
  const last = mine.find(f => CONTACT.includes(f.kind))
  const promise = mine.find(f => f.kind === 'promise')
  const limitUsed = party.creditLimit > 0 ? acct.balance / party.creditLimit : 0
  const base = { party, acct, step, hold, last, limitUsed }
  if (!step) return { ...base, todo: 'none', line: acct.balance > 0.5 ? 'Not due yet' : '' }
  // a promise is the newest word from the customer: wait for it, or chase it once it is broken
  if (promise && (!last || last.id === promise.id || last.at <= promise.at)) {
    if (promise.promiseDate >= t) return { ...base, promise, todo: 'promised', line: `Promised ${promise.promiseAmount ? money(promise.promiseAmount) + ' ' : ''}by ${fmtDate(promise.promiseDate)}` }
    return { ...base, promise, todo: 'broken', line: `Promise for ${fmtDate(promise.promiseDate)} was not kept: call again` }
  }
  const stepSince = addDays(t, -(acct.oldestDays - step.from))
  if (!last || last.date < stepSince) return { ...base, todo: 'do', line: step.todo }
  if (daysBetween(last.date, t) >= 7) return { ...base, todo: 'do', line: `Follow up: ${KIND_PAST[last.kind].toLowerCase()} ${ago(last.date, t)}, still unpaid` }
  return { ...base, todo: 'waiting', line: `${KIND_PAST[last.kind]} ${ago(last.date, t)}` }
}

const ORDER: Record<Todo, number> = { broken: 0, do: 1, waiting: 2, promised: 3, none: 4 }
/** Every customer who owes money, the ones needing action today first. */
export async function collectRows(parties: Party[], biz: Business | undefined): Promise<CollectRow[]> {
  const follow = new Map<string, FollowUp[]>()
  for (const f of await db.followups.toArray()) follow.set(f.partyId, [...(follow.get(f.partyId) ?? []), f])
  const out: CollectRow[] = []
  for (const p of parties) {
    if (p.type === 'supplier') continue
    const acct = account(await db.entries.where('partyId').equals(p.id).toArray(), p.creditDays)
    if (acct.balance <= 0.5 && p.hold !== 'on') continue
    out.push(rowFor(p, acct, follow.get(p.id) ?? [], biz))
  }
  return out.sort((a, b) => ORDER[a.todo] - ORDER[b.todo] || (b.step?.from ?? 0) - (a.step?.from ?? 0) || b.acct.overdue - a.acct.overdue || b.acct.balance - a.acct.balance)
}

/** Is this customer on hold right now? Used where orders and invoices are made. */
export async function holdFor(party: Party | undefined): Promise<Hold & { oldestDays: number }> {
  if (!party || party.type === 'supplier') return { held: false, why: '', oldestDays: 0 }
  const acct = account(await db.entries.where('partyId').equals(party.id).toArray(), party.creditDays)
  return { ...holdState(party, acct.oldestDays, await db.business.get('biz')), oldestDays: acct.oldestDays }
}

export async function logFollowUp(party: Party, kind: FollowKind, note = '', promise?: { date: string; amount: number }) {
  const rec: FollowUp = {
    id: uid('f'), updatedAt: 0, deviceId: '', partyId: party.id, partyName: party.name, at: Date.now(), date: today(), kind, note: note.trim(),
    promiseDate: promise?.date ?? '', promiseAmount: promise?.amount ?? 0, by: actor().name,
  }
  return saveRecord('followups', rec)
}

/** Put a customer on hold, release them, or go back to the automatic rule. */
export async function setHold(party: Party, hold: Party['hold'], note = '') {
  const { hold: _old, ...rest } = party
  await saveRecord('parties', hold ? { ...rest, hold } : rest)
  await logFollowUp(party, hold === 'on' ? 'hold' : 'release', note || (hold === 'on' ? 'Put on hold' : hold === 'off' ? 'Hold released: will not be held automatically' : 'Back to the automatic rule'))
  await audit('credit.hold', party.name, hold === 'on' ? 'on hold' : hold === 'off' ? 'never hold' : 'automatic')
}

// ---------- what to say ----------
/** The message for a step, in plain words. It opens in the owner's own mail or text app; nothing is sent by Bahi. */
export function stepMessage(step: Step['id'], bizName: string, party: Party, a: Account): string {
  const hi = region().freeRate ? `Hi ${party.name},` : `Namaste ${party.name},`
  const owed = `${money(a.overdue)} is past due (total balance ${money(a.balance)})`
  const list = a.late.slice(0, 6).map(b => `• ${b.no}${b.date === '2000-01-01' ? '' : ' dated ' + fmtDate(b.date)}: ${money(b.open)}${b.voucherId.startsWith('open:') ? '' : `, ${nDays(b.overdueDays)} late`}`).join('\n')
  if (step === 'remind') return `${hi} a friendly reminder from ${bizName}: ${owed}. Please send payment when you can, or let us know if you have a question. Thank you.`
  if (step === 'call') return `${hi} following up from ${bizName}: ${owed}.\n${list}\nCould you tell us when we can expect payment? Thank you.`
  if (step === 'firm') return `${hi} this is a second notice from ${bizName}. ${owed[0].toUpperCase() + owed.slice(1)}:\n${list}\nPlease pay this week or call us to agree a date. Thank you.`
  if (step === 'hold') return `${hi} your account with ${bizName} is on hold because ${owed}:\n${list}\nWe can ship again as soon as the past-due amount is paid. Please call us today.`
  return `${hi} final notice from ${bizName}: ${owed}, the oldest invoice ${nDays(a.oldestDays)} late.\n${list}\nIf we do not receive payment or hear from you within 10 days we will have to take further steps to collect. Please call us.`
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

/** A statement of account: every open invoice, how late it is, and the total by age. */
export function statementHtml(biz: Business | undefined, party: Party, a: Account, asOf = today()): string {
  const rows = a.bills.map(b => `<tr><td>${esc(b.no)}</td><td>${b.date === '2000-01-01' ? 'Opening balance' : esc(fmtDate(b.date))}</td><td>${b.date === '2000-01-01' ? '' : esc(fmtDate(b.due))}</td>
    <td class="r">${esc(money(b.amount))}</td><td class="r"><b>${esc(money(b.open))}</b></td><td class="r ${b.overdueDays > 0 ? 'late' : ''}">${b.overdueDays > 0 && !b.voucherId.startsWith('open:') ? nDays(b.overdueDays) + ' late' : b.overdueDays > 0 ? 'Past due' : 'Not due'}</td></tr>`).join('')
  const ages: [string, number][] = [['Not due', a.aging.current], ['1–30 days', a.aging.d30], ['31–60 days', a.aging.d60], ['61–90 days', a.aging.d90], ['Over 90 days', a.aging.over]]
  return `<!doctype html><html><head><meta charset="utf-8"><title>Statement · ${esc(party.name)}</title><style>
    body{font:13px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#111;margin:28px}
    h1{font-size:20px;margin:0 0 2px;letter-spacing:.04em} .top{display:flex;justify-content:space-between;gap:24px;margin-bottom:18px}
    .muted{color:#555} table{width:100%;border-collapse:collapse;margin-top:10px} th,td{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left}
    th{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#555} .r{text-align:right} .late{color:#b3261e;font-weight:600}
    .ages{display:flex;gap:0;margin-top:16px;border:1px solid #ccc} .ages div{flex:1;padding:8px 10px;border-right:1px solid #ccc} .ages div:last-child{border-right:0}
    .ages span{display:block;font-size:11px;color:#555} .total{margin-top:14px;font-size:16px;text-align:right} .pay{margin-top:18px;padding-top:10px;border-top:1px solid #ccc;white-space:pre-line}
    @media print{body{margin:10mm}}</style></head><body>
    <div class="top"><div><h1>STATEMENT</h1><div class="muted">As of ${esc(fmtDate(asOf))}</div></div>
      <div style="text-align:right"><b>${esc(biz?.name ?? '')}</b><br><span class="muted">${esc(biz?.address ?? '')}<br>${esc([biz?.phone, biz?.email].filter(Boolean).join(' · '))}</span></div></div>
    <div><span class="muted">To</span><br><b>${esc(party.name)}</b><br><span class="muted">${esc(party.address)}</span></div>
    <table><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th class="r">Amount</th><th class="r">Open</th><th class="r">Status</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="muted">No open invoices.</td></tr>'}</tbody></table>
    <div class="ages">${ages.map(([l, v]) => `<div><span>${l}</span><b>${esc(money(v))}</b></div>`).join('')}</div>
    <div class="total">Balance due: <b>${esc(money(a.balance))}</b>${a.overdue > 0.5 ? ` &nbsp; <span class="late">Past due: ${esc(money(a.overdue))}</span>` : ''}</div>
    ${a.advance > 0.5 ? `<div class="muted" style="text-align:right">Unapplied payments: ${esc(money(a.advance))}</div>` : ''}
    ${biz?.bankDetails ? `<div class="pay"><b>How to pay</b>\n${esc(biz.bankDetails)}</div>` : ''}
    </body></html>`
}

/** The same statement as plain text, for an email or a text message. */
export function statementText(bizName: string, party: Party, a: Account, bank = ''): string {
  const lines = a.bills.slice(0, 20).map(b => `${b.no}  ${b.date === '2000-01-01' ? 'opening balance' : fmtDate(b.date)}  ${money(b.open)}${b.overdueDays > 0 && !b.voucherId.startsWith('open:') ? `  (${nDays(b.overdueDays)} late)` : ''}`)
  return `Statement of account for ${party.name}, from ${bizName}, as of ${fmtDate(today())}\n\n${lines.join('\n')}\n\nBalance due: ${money(a.balance)}${a.overdue > 0.5 ? `\nPast due: ${money(a.overdue)}` : ''}${bank ? '\n\n' + bank : ''}\n\nThank you.`
}
