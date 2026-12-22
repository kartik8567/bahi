// Team: who is working, the time clock, weekly timesheets with overtime, the schedule, people and time off.
// Hours and pay here are ESTIMATES for the owner and the payroll provider. Bahi does not run payroll or file taxes.
import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { can } from '../lib/auth'
import { addDays, fmtDate, money, today } from '../lib/format'
import { useBusiness } from '../lib/hooks'
import { printHtml } from '../lib/print'
import { OT_RULES, otRuleFor } from '../lib/us'
import {
  checkClockPin, clockIn, clockOut, deletePunch, deleteShift, endBreak, newEmployee, newShift, newTimeOff, removeEmployee, saveEmployee, savePunchByHand,
  saveShift, saveTimeOff, startBreak, useEmployees,
} from '../lib/team'
import { clock12, copyWeek, hm, payrollCsv, punchMinutes, shiftHours, timeOfDay, timesheet, weekDates, weekSchedule, weekStartOf } from '../lib/time'
import type { Employee, OtRule, Punch, Shift, TimeOff } from '../lib/types'
import { Empty, Field, Icon, Modal, PageHead, Stat, Tabs, numIn, query, toast } from '../ui'
import { PinPad } from './Staff'

type Tab = 'clock' | 'sheets' | 'schedule' | 'people' | 'off'
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const FED_MIN_WAGE = 7.25

/** Re-renders every `ms`, so "in for 2:14" keeps counting. */
function useNow(ms = 30_000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t) }, [ms])
  return now
}
function saveCsv(name: string, csv: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
const hours2 = (h: number) => h.toFixed(2)
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))

export default function Team() {
  const manager = can('team')
  const [tab, setTab] = useState<Tab>((query('tab') as Tab) || 'clock')
  const tabs: [Tab, string][] = [['clock', 'Time clock'], ...(manager ? [['sheets', 'Timesheets'], ['schedule', 'Schedule'], ['people', 'People'], ['off', 'Time off']] as [Tab, string][] : [])]
  return (
    <div>
      <PageHead title="Team" sub="Clock in and out, weekly hours with overtime, who works when" />
      <div className="toolbar"><Tabs value={manager ? tab : 'clock'} onChange={setTab} tabs={tabs} /></div>
      {(!manager || tab === 'clock') && <ClockPanel />}
      {manager && tab === 'sheets' && <Timesheets />}
      {manager && tab === 'schedule' && <Schedule />}
      {manager && tab === 'people' && <People />}
      {manager && tab === 'off' && <TimeOffTab />}
    </div>
  )
}

// ---------- time clock ----------
export function useOpenPunches() {
  return useLiveQuery(async () => (await db.punches.toArray()).filter(p => !p.deleted && !p.out), []) ?? ([] as Punch[])
}

function ClockPanel() {
  const employees = useEmployees()
  const open = useOpenPunches()
  const now = useNow()
  const [sel, setSel] = useState<Employee | null>(null)
  const byEmp = new Map(open.map(p => [p.employeeId, p]))
  if (!employees.length) return <Empty title="No employees yet">{can('team') ? 'Add people on the People tab, give each a clock-in PIN, then they can clock in here.' : 'Ask a manager to add you.'}</Empty>
  const inNow = open.length
  return (
    <>
      <div className="stats">
        <Stat label="Clocked in now" value={String(inNow)} tone={inNow ? 'good' : undefined} sub={inNow ? [...byEmp.values()].map(p => p.employeeName.split(' ')[0]).slice(0, 4).join(', ') : 'Nobody yet'} />
        <Stat label="On a break" value={String(open.filter(p => p.breakStart).length)} />
      </div>
      <div className="user-tiles clock-tiles">
        {employees.map(e => {
          const p = byEmp.get(e.id)
          return (
            <button key={e.id} className={'user-tile' + (p ? ' on' : '')} onClick={() => setSel(e)} aria-label={`${e.name}: ${p ? (p.breakStart ? 'on break' : 'clocked in') : 'clocked out'}`}>
              <span className="avatar">{e.name.slice(0, 1).toUpperCase()}</span><b>{e.name}</b>
              <small>{e.position || ' '}</small>
              {p ? <span className={'chip ' + (p.breakStart ? 'warn' : 'info')}>{p.breakStart ? 'On break' : 'In ' + timeOfDay(p.in)}</span> : <span className="chip">Out</span>}
              {p && <small>{hm(punchMinutes(p, now) / 60)} h</small>}
            </button>
          )
        })}
      </div>
      {sel && <ClockModal employee={sel} onClose={() => setSel(null)} />}
    </>
  )
}

function ClockModal({ employee, onClose }: { employee: Employee; onClose: () => void }) {
  const [pin, setPin] = useState('')
  const [ok, setOk] = useState(false)
  const [msg, setMsg] = useState('')
  const open = useOpenPunches().find(p => p.employeeId === employee.id)
  const week = useLiveQuery(async () => {
    const from = weekStartOf(today())
    return (await db.punches.where('employeeId').equals(employee.id).toArray()).filter(p => !p.deleted && p.date >= from)
  }, [employee.id]) ?? []
  const now = useNow(10_000)
  const manager = can('team')
  const weekHours = week.reduce((a, p) => a + punchMinutes(p, now) / 60, 0)

  async function check() {
    const r = await checkClockPin(employee, pin)
    if (r.ok) { setOk(true); setMsg('') } else { setMsg(r.message); setPin('') }
  }
  async function act(f: () => Promise<unknown>, done: string) {
    try { await f(); toast(`${employee.name}: ${done}`); onClose() } catch (e) { toast((e as Error).message, 'bad') }
  }
  return (
    <Modal title={employee.name} onClose={onClose}>
      {!ok ? (
        <form onSubmit={e => { e.preventDefault(); void check() }} className="pin-box">
          <label className="lbl" htmlFor="cpin">Clock-in PIN</label>
          <input id="cpin" className="pin-input" type="password" inputMode="numeric" autoComplete="off" autoFocus maxLength={8} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} />
          <PinPad value={pin} onChange={setPin} onEnter={check} />
          {msg && <p className="bad-t">{msg}</p>}
          {manager && <button type="button" className="btn ghost" onClick={() => setOk(true)}>I'm a manager: continue without the PIN</button>}
        </form>
      ) : (
        <div className="clock-actions">
          <p>{open ? <>Clocked in since <b>{timeOfDay(open.in)}</b>{open.breakStart ? ' · on a break' : ''} · {hm(punchMinutes(open, now) / 60)} h so far</> : <>Not clocked in.</>} This week so far: <b>{hm(weekHours)} h</b>.</p>
          <div className="row gap wrap">
            {!open && <button className="btn primary big" onClick={() => act(() => clockIn(employee), 'clocked in')}>Clock in</button>}
            {open && !open.breakStart && <button className="btn big" onClick={() => act(() => startBreak(employee), 'break started')}>Start break</button>}
            {open?.breakStart ? <button className="btn primary big" onClick={() => act(() => endBreak(employee), 'back from break')}>End break</button> : null}
            {open && <button className="btn big danger" onClick={() => act(() => clockOut(employee), 'clocked out')}>Clock out</button>}
          </div>
        </div>
      )}
    </Modal>
  )
}

// ---------- timesheets ----------
function usePeriod() {
  const biz = useBusiness()
  const [kind, setKind] = useState<'week' | 'biweek' | 'custom'>('week')
  const [anchor, setAnchor] = useState(weekStartOf(today()))
  const [cFrom, setCFrom] = useState(addDays(today(), -13))
  const [cTo, setCTo] = useState(today())
  const rule: OtRule = biz?.otRule ?? otRuleFor(biz?.stateCode ?? '')
  const from = kind === 'custom' ? cFrom : anchor
  const to = kind === 'custom' ? cTo : addDays(anchor, kind === 'week' ? 6 : 13)
  const step = (dir: number) => setAnchor(a => addDays(a, dir * (kind === 'week' ? 7 : 14)))
  return { kind, setKind, from, to, cFrom, cTo, setCFrom, setCTo, step, rule, biz }
}

function Timesheets() {
  const P = usePeriod()
  const employees = useEmployees(true)
  const now = useNow()
  const punches = useLiveQuery(async () => (await db.punches.toArray()).filter(p => !p.deleted && p.date >= addDays(P.from, -7) && p.date <= P.to), [P.from, P.to]) ?? []
  const timeoff = useLiveQuery(() => db.timeoff.toArray(), []) ?? []
  const sales = useLiveQuery(async () => {
    const vs = await db.vouchers.where('type').equals('sale').toArray()
    return vs.filter(v => !v.deleted && v.status === 'final' && v.date >= P.from && v.date <= P.to).reduce((a, v) => a + v.totals.taxable, 0)
  }, [P.from, P.to]) ?? 0
  const [detail, setDetail] = useState<Employee | null>(null)
  const rows = useMemo(() => timesheet(employees.filter(e => e.active || punches.some(p => p.employeeId === e.id && p.date >= P.from)), punches.filter(p => p.date >= P.from), timeoff, P.from, P.to,
    { rule: P.rule, autoBreakMin: P.biz?.autoBreakMin ?? 0, now, weekStart: 0 }), [employees, punches, timeoff, P.from, P.to, P.rule, P.biz?.autoBreakMin, now])
  const tot = rows.reduce((a, r) => ({ h: a.h + r.hours.total, ot: a.ot + r.hours.ot + r.hours.dt, pay: a.pay + r.pay }), { h: 0, ot: 0, pay: 0 })
  const dates = P.kind === 'week' ? weekDates(P.from) : []
  const flagged = rows.filter(r => r.flags.length)
  return (
    <>
      <div className="toolbar">
        <div className="seg">{([['week', 'Week'], ['biweek', '2 weeks'], ['custom', 'Custom']] as const).map(([k, l]) => <button key={k} className={P.kind === k ? 'on' : ''} onClick={() => P.setKind(k)}>{l}</button>)}</div>
        {P.kind !== 'custom' ? <>
          <button className="btn ghost" onClick={() => P.step(-1)} aria-label="Previous period">‹</button>
          <b>{fmtDate(P.from)} – {fmtDate(P.to)}</b>
          <button className="btn ghost" onClick={() => P.step(1)} aria-label="Next period">›</button>
        </> : <><input type="date" value={P.cFrom} onChange={e => P.setCFrom(e.target.value)} /> to <input type="date" value={P.cTo} onChange={e => P.setCTo(e.target.value)} /></>}
        <button className="btn" onClick={() => saveCsv(`payroll-hours-${P.from}-to-${P.to}.csv`, payrollCsv(rows, P.from, P.to))}><Icon name="download" size={16} /> Payroll hours CSV</button>
      </div>
      <div className="stats">
        <Stat label="Hours worked" value={hm(tot.h)} sub={`${rows.filter(r => r.hours.total > 0).length} people`} />
        <Stat label="Overtime hours" value={hm(tot.ot)} tone={tot.ot ? 'warn' : 'good'} sub={OT_RULES[P.rule].label} />
        <Stat label="Estimated wages" value={money(tot.pay)} sub="Before taxes and benefits" />
        {can('reports') && <Stat label="Labor % of sales" value={sales > 0 ? (tot.pay / sales * 100).toFixed(1) + '%' : '–'} sub={sales > 0 ? `of ${money(sales)} sales` : 'No sales in this period'} />}
      </div>
      {flagged.length > 0 && <div className="banner bad"><Icon name="alert" /> {flagged.map(r => `${r.employee.name}: ${r.flags[0]}`).join(' · ')}</div>}
      {rows.length === 0 ? <Empty title="No employees yet">Add people on the People tab.</Empty> : (
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Employee</th>{dates.map(d => <th key={d} className="r">{DAY[new Date(d + 'T00:00:00').getDay()]} {d.slice(8)}</th>)}
            <th className="r">Regular</th><th className="r">OT 1.5x</th>{P.rule === 'ca' && <th className="r">DT 2x</th>}<th className="r">PTO</th><th className="r">Total</th><th className="r">Est. pay</th></tr></thead>
          <tbody>{rows.map(r => (
            <tr key={r.employee.id} className={'click' + (r.employee.active ? '' : ' dim')} onClick={() => setDetail(r.employee)}>
              <td className="l"><b>{r.employee.name}</b>{r.open && <span className="chip info" style={{ marginLeft: 6 }}>on the clock</span>}<div className="muted small">{r.employee.position} · {money(r.employee.rate)}/h{r.employee.otExempt ? ' · exempt' : ''}</div></td>
              {dates.map(d => <td key={d} className={'r num' + (r.byDate[d] ? '' : ' muted')}>{r.byDate[d] ? hours2(r.byDate[d]) : '–'}</td>)}
              <td className="r num">{hours2(r.hours.regular)}</td><td className={'r num' + (r.hours.ot ? ' warn-t' : '')}>{hours2(r.hours.ot)}</td>
              {P.rule === 'ca' && <td className={'r num' + (r.hours.dt ? ' warn-t' : '')}>{hours2(r.hours.dt)}</td>}
              <td className="r num">{r.pto ? hours2(r.pto) : '–'}</td><td className="r num"><b>{hours2(r.hours.total)}</b></td><td className="r num">{money(r.pay)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <p className="muted small">An estimate to help you run payroll, not payroll itself: it does not withhold tax, apply meal-break penalties, the 7th-day rule, tips or union rules. Confirm with your payroll provider or accountant. Federal law needs time records kept for 2 years and payroll records for 3 (state rules can be longer).</p>
      {detail && <PunchList employee={detail} from={P.from} to={P.to} onClose={() => setDetail(null)} />}
    </>
  )
}

const toLocalInput = (ms: number) => { if (!ms) return ''; const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16) }
const fromLocalInput = (s: string) => (s ? new Date(s).getTime() : 0)

function PunchList({ employee, from, to, onClose }: { employee: Employee; from: string; to: string; onClose: () => void }) {
  const punches = useLiveQuery(async () => (await db.punches.where('employeeId').equals(employee.id).toArray()).filter(p => !p.deleted && p.date >= from && p.date <= to).sort((a, b) => a.in - b.in), [employee.id, from, to]) ?? []
  const [edit, setEdit] = useState<Punch | null>(null)
  const now = useNow(10_000)
  const blank = (): Punch => {
    const d = new Date(); d.setHours(9, 0, 0, 0)
    return { id: 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), updatedAt: 0, deviceId: '', employeeId: employee.id, employeeName: employee.name, date: today(), in: d.getTime(), out: d.getTime() + 8 * 3600_000, breakMin: 30, breakStart: 0, note: '', source: 'manual' }
  }
  return (
    <Modal title={`${employee.name}: time entries`} onClose={onClose} wide>
      <div className="row end"><button className="btn" onClick={() => setEdit(blank())}><Icon name="plus" size={16} /> Add a missed shift</button></div>
      {punches.length === 0 ? <Empty title="No time entries in this period" /> : (
        <div className="table-wrap"><table className="list compact">
          <thead><tr><th className="l">Date</th><th className="l">In</th><th className="l">Out</th><th className="r">Break</th><th className="r">Hours</th><th className="l">Note</th><th /></tr></thead>
          <tbody>{punches.map(p => (
            <tr key={p.id}><td className="l">{fmtDate(p.date)}</td><td className="l">{timeOfDay(p.in)}</td><td className="l">{p.out ? timeOfDay(p.out) : <span className="chip info">still in</span>}</td>
              <td className="r">{p.breakMin ? p.breakMin + ' min' : '–'}</td><td className="r num">{hours2(punchMinutes(p, now) / 60)}</td>
              <td className="l small muted">{p.editedBy ? `edited by ${p.editedBy}` : p.source === 'manual' ? 'added by hand' : ''} {p.note}</td>
              <td className="r"><button className="btn ghost icon" aria-label="Edit entry" onClick={() => setEdit(p)}><Icon name="edit" size={16} /></button></td></tr>
          ))}</tbody>
        </table></div>
      )}
      {edit && <PunchEditor punch={edit} onClose={() => setEdit(null)} />}
    </Modal>
  )
}

function PunchEditor({ punch, onClose }: { punch: Punch; onClose: () => void }) {
  const [p, setP] = useState(punch)
  const exists = punch.updatedAt > 0
  async function save() {
    try { await savePunchByHand(p); toast('Time entry saved'); onClose() } catch (e) { toast((e as Error).message, 'bad') }
  }
  return (
    <Modal title={exists ? 'Edit time entry' : 'Add a missed shift'} onClose={onClose}>
      <div className="form-grid">
        <Field label="Time in" span={2}><input type="datetime-local" value={toLocalInput(p.in)} onChange={e => setP({ ...p, in: fromLocalInput(e.target.value) })} /></Field>
        <Field label="Time out" span={2} hint="Leave empty if still working"><input type="datetime-local" value={toLocalInput(p.out)} onChange={e => setP({ ...p, out: fromLocalInput(e.target.value) })} /></Field>
        <Field label="Unpaid break (minutes)"><input type="number" min={0} value={p.breakMin} onChange={e => setP({ ...p, breakMin: numIn(e.target.value) })} /></Field>
        <Field label="Note" span={3}><input value={p.note} onChange={e => setP({ ...p, note: e.target.value })} placeholder="Forgot to clock out, covered a shift…" /></Field>
      </div>
      <div className="row end gap">
        {exists && <button className="btn danger-outline" onClick={async () => { await deletePunch(p); toast('Entry deleted'); onClose() }}><Icon name="trash" size={16} /> Delete</button>}
        <button className="btn primary" onClick={save}>Save</button>
      </div>
    </Modal>
  )
}

// ---------- schedule ----------
function Schedule() {
  const employees = useEmployees()
  const [start, setStart] = useState(weekStartOf(today()))
  const shifts = useLiveQuery(async () => (await db.shifts.toArray()).filter(s => !s.deleted), []) ?? []
  const timeoff = useLiveQuery(async () => (await db.timeoff.toArray()).filter(t => !t.deleted && t.status === 'approved'), []) ?? []
  const [edit, setEdit] = useState<Shift | null>(null)
  const rows = weekSchedule(employees, shifts, start)
  const dates = weekDates(start)
  const totalH = rows.reduce((a, r) => a + r.hours, 0)
  const totalC = rows.reduce((a, r) => a + r.cost, 0)
  const offOn = (empId: string, d: string) => timeoff.find(t => t.employeeId === empId && t.from <= d && t.to >= d)

  async function copyLast() {
    const prev = addDays(start, -7)
    const copy = copyWeek(shifts, prev, start)
    if (!copy.length) return toast('Last week has no shifts to copy', 'bad')
    if (shifts.some(s => s.date >= dates[0] && s.date <= dates[6]) && !confirm("This week already has shifts. Add last week's shifts on top?")) return
    for (const c of copy) await saveShift({ ...newShift(c.employeeId, c.date), ...c })
    toast(`Copied ${copy.length} shifts from last week`)
  }
  function print() {
    const head = `<tr><th style="text-align:left">Employee</th>${dates.map(d => `<th>${DAY[new Date(d + 'T00:00:00').getDay()]} ${fmtDate(d).slice(0, 5)}</th>`).join('')}<th>Hours</th></tr>`
    const body = rows.map(r => `<tr><td><b>${esc(r.employee?.name ?? 'Open shifts')}</b></td>${r.days.map(c => `<td>${c.shifts.map(s => `${clock12(s.start)}–${clock12(s.end)}${s.position ? `<br><small>${esc(s.position)}</small>` : ''}`).join('<hr>')}</td>`).join('')}<td style="text-align:right">${hm(r.hours)}</td></tr>`).join('')
    printHtml(`<!doctype html><html><head><meta charset="utf-8"><title>Schedule</title><style>body{font:12px system-ui,sans-serif;margin:18px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:5px 6px;vertical-align:top;text-align:center}hr{border:0;border-top:1px dotted #aaa}small{color:#555}</style></head><body><h2>Schedule: ${fmtDate(dates[0])} – ${fmtDate(dates[6])}</h2><table>${head}${body}</table></body></html>`)
  }
  if (!employees.length) return <Empty title="Add people first">The schedule needs employees. Add them on the People tab.</Empty>
  return (
    <>
      <div className="toolbar">
        <button className="btn ghost" onClick={() => setStart(addDays(start, -7))} aria-label="Previous week">‹</button>
        <b>{fmtDate(dates[0])} – {fmtDate(dates[6])}</b>
        <button className="btn ghost" onClick={() => setStart(addDays(start, 7))} aria-label="Next week">›</button>
        <button className="btn ghost" onClick={() => setStart(weekStartOf(today()))}>This week</button>
        <button className="btn" onClick={copyLast}><Icon name="refill" size={16} /> Copy last week</button>
        <button className="btn" onClick={print}><Icon name="print" size={16} /> Print</button>
      </div>
      <div className="stats">
        <Stat label="Scheduled hours" value={hm(totalH)} />
        <Stat label="Estimated labor cost" value={money(totalC)} sub="Hours x rate, 1.5x past 40 h" />
        <Stat label="Over 40 hours" value={String(rows.filter(r => r.overtime).length)} tone={rows.some(r => r.overtime) ? 'warn' : 'good'} sub={rows.filter(r => r.overtime).map(r => r.employee!.name.split(' ')[0]).join(', ') || 'Nobody'} />
      </div>
      <div className="card table-wrap"><table className="list schedule">
        <thead><tr><th className="l">Employee</th>{dates.map(d => <th key={d} className={d === today() ? 'today' : ''}>{DAY[new Date(d + 'T00:00:00').getDay()]}<br /><small>{fmtDate(d).slice(0, 5)}</small></th>)}<th className="r">Hours</th><th className="r">Cost</th></tr></thead>
        <tbody>{rows.map(r => (
          <tr key={r.employee?.id ?? 'open'}>
            <td className="l"><b>{r.employee?.name ?? 'Open shifts'}</b><div className="muted small">{r.employee?.position ?? 'Nobody assigned yet'}</div></td>
            {r.days.map((c, i) => {
              const off = r.employee ? offOn(r.employee.id, dates[i]) : undefined
              return (
                <td key={i} className="shift-cell" onClick={() => setEdit(newShift(r.employee?.id ?? '', dates[i]))}>
                  {c.shifts.map(s => <button key={s.id} className="shift-chip" onClick={e => { e.stopPropagation(); setEdit(s) }}>{clock12(s.start)}–{clock12(s.end)}{s.position ? <small> {s.position}</small> : null}</button>)}
                  {off && <span className="chip warn">{off.kind === 'pto' ? 'PTO' : off.kind === 'sick' ? 'Sick' : 'Off'}</span>}
                  {!c.shifts.length && !off && <span className="add-hint">+</span>}
                </td>
              )
            })}
            <td className={'r num' + (r.overtime ? ' warn-t' : '')}>{hm(r.hours)}</td><td className="r num">{r.employee ? money(r.cost) : '–'}</td>
          </tr>
        ))}</tbody>
      </table></div>
      <p className="muted small">Click a day to add a shift, or a shift to change it. Leave the employee empty for an open shift. Night shifts that end after midnight are fine (end earlier than start).</p>
      {edit && <ShiftEditor shift={edit} employees={employees} onClose={() => setEdit(null)} />}
    </>
  )
}

function ShiftEditor({ shift, employees, onClose }: { shift: Shift; employees: Employee[]; onClose: () => void }) {
  const [s, setS] = useState(shift)
  const exists = shift.updatedAt > 0
  const clash = useLiveQuery(async () => (await db.shifts.where('date').equals(s.date).toArray()).filter(x => !x.deleted && x.id !== s.id && x.employeeId && x.employeeId === s.employeeId), [s.date, s.employeeId, s.id]) ?? []
  const overlap = clash.some(x => !(s.end <= x.start || s.start >= x.end))
  async function save() { try { await saveShift(s); toast('Shift saved'); onClose() } catch (e) { toast((e as Error).message, 'bad') } }
  return (
    <Modal title={exists ? 'Edit shift' : 'New shift'} onClose={onClose}>
      <div className="form-grid">
        <Field label="Employee" span={2}><select value={s.employeeId} onChange={e => { const emp = employees.find(x => x.id === e.target.value); setS({ ...s, employeeId: e.target.value, position: s.position || emp?.position || '' }) }}>
          <option value="">Open shift (nobody yet)</option>{employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
        <Field label="Date" span={2}><input type="date" value={s.date} onChange={e => setS({ ...s, date: e.target.value })} /></Field>
        <Field label="Starts"><input type="time" value={s.start} onChange={e => setS({ ...s, start: e.target.value })} /></Field>
        <Field label="Ends"><input type="time" value={s.end} onChange={e => setS({ ...s, end: e.target.value })} /></Field>
        <Field label="Position" span={2}><input value={s.position} onChange={e => setS({ ...s, position: e.target.value })} placeholder="Cashier, Driver, Line cook…" /></Field>
        <Field label="Note" span={4}><input value={s.note} onChange={e => setS({ ...s, note: e.target.value })} /></Field>
      </div>
      <p className="muted small">{hm(shiftHours(s))} hours{overlap ? ' · this overlaps another shift for the same person' : ''}</p>
      <div className="row end gap">
        {exists && <button className="btn danger-outline" onClick={async () => { await deleteShift(s); toast('Shift removed'); onClose() }}><Icon name="trash" size={16} /> Remove</button>}
        <button className="btn primary" onClick={save}>Save shift</button>
      </div>
    </Modal>
  )
}

// ---------- people ----------
function People() {
  const employees = useEmployees(true)
  const [edit, setEdit] = useState<Employee | null>(null)
  return (
    <>
      <div className="toolbar"><button className="btn primary" onClick={() => setEdit(newEmployee())}><Icon name="plus" size={16} /> Add employee</button></div>
      {employees.length === 0 ? <Empty title="No employees yet">Add each person who clocks in. Set their hourly rate and a clock-in PIN.</Empty> : (
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Name</th><th className="l">Position</th><th className="r">Rate</th><th className="l">Status</th><th className="l">Clock PIN</th></tr></thead>
          <tbody>{employees.map(e => (
            <tr key={e.id} className={'click' + (e.active ? '' : ' dim')} onClick={() => setEdit(e)}>
              <td className="l"><b>{e.name}</b><div className="muted small">{[e.phone, e.email].filter(Boolean).join(' · ')}</div></td><td className="l">{e.position || '–'}</td>
              <td className="r num">{money(e.rate)}/h</td><td className="l">{e.active ? (e.otExempt ? 'Active · exempt' : 'Active') : 'Inactive'}</td><td className="l">{e.pinHash ? 'Set' : <span className="warn-t">Not set</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {edit && <EmployeeEditor employee={edit} onClose={() => setEdit(null)} />}
    </>
  )
}

function EmployeeEditor({ employee, onClose }: { employee: Employee; onClose: () => void }) {
  const [e, setE] = useState(employee)
  const [pin, setPin] = useState('')
  const exists = employee.updatedAt > 0
  const set = (p: Partial<Employee>) => setE(x => ({ ...x, ...p }))
  async function save() {
    try {
      if (!exists && !pin) throw new Error('Set a 4 to 8 digit clock-in PIN')
      await saveEmployee(e, pin || undefined)
      toast(e.rate > 0 && e.rate < FED_MIN_WAGE ? `Saved. Note: ${money(e.rate)} is below the federal minimum wage of ${money(FED_MIN_WAGE)}.` : 'Employee saved')
      onClose()
    } catch (err) { toast((err as Error).message, 'bad') }
  }
  return (
    <Modal title={exists ? e.name : 'Add employee'} onClose={onClose} wide>
      <div className="form-grid">
        <Field label="Full name" span={2}><input autoFocus value={e.name} onChange={x => set({ name: x.target.value })} /></Field>
        <Field label="Position" span={2}><input value={e.position} onChange={x => set({ position: x.target.value })} placeholder="Cashier, Driver, Stylist…" /></Field>
        <Field label="Phone"><input value={e.phone} onChange={x => set({ phone: x.target.value })} /></Field>
        <Field label="Email" span={2}><input value={e.email} onChange={x => set({ email: x.target.value })} /></Field>
        <Field label="Start date"><input type="date" value={e.startDate} onChange={x => set({ startDate: x.target.value })} /></Field>
        <Field label="Pay type"><select value={e.payType} onChange={x => set({ payType: x.target.value as Employee['payType'] })}><option value="hourly">Hourly</option><option value="salary">Salary</option></select></Field>
        <Field label={e.payType === 'salary' ? 'Hourly equivalent ($)' : 'Hourly rate ($)'} hint={e.payType === 'salary' ? 'Used only to estimate cost' : undefined}><input type="number" min={0} step="0.01" value={e.rate || ''} onChange={x => set({ rate: numIn(x.target.value) })} /></Field>
        <Field label={exists ? 'New clock-in PIN' : 'Clock-in PIN'} hint={exists ? 'Leave empty to keep the current PIN' : '4 to 8 digits. Only for clocking in and out.'}>
          <input type="password" inputMode="numeric" maxLength={8} autoComplete="new-password" value={pin} onChange={x => setPin(x.target.value.replace(/\D/g, ''))} /></Field>
        <div className="span2" style={{ alignSelf: 'end' }}>
          <label className="check"><input type="checkbox" checked={!!e.otExempt} onChange={x => set({ otExempt: x.target.checked })} /> Exempt from overtime</label>
          <div className="hint">Only for salaried staff who qualify as exempt. Whether someone is exempt is a legal question: ask your accountant.</div>
        </div>
        <Field label="Notes" span={4}><input value={e.notes} onChange={x => set({ notes: x.target.value })} /></Field>
      </div>
      <div className="row end gap">
        {exists && <label className="check"><input type="checkbox" checked={e.active} onChange={x => set({ active: x.target.checked })} /> Active</label>}
        {exists && <button className="btn danger-outline" onClick={async () => { if (confirm(`Remove ${e.name}? Their past time entries stay in the records.`)) { await removeEmployee(e); onClose() } }}><Icon name="trash" size={16} /> Remove</button>}
        <button className="btn primary" onClick={save}>Save</button>
      </div>
    </Modal>
  )
}

// ---------- time off ----------
function TimeOffTab() {
  const employees = useEmployees()
  const list = useLiveQuery(async () => (await db.timeoff.toArray()).filter(t => !t.deleted).sort((a, b) => b.from.localeCompare(a.from)), []) ?? []
  const [edit, setEdit] = useState<TimeOff | null>(null)
  const set = (t: TimeOff, status: TimeOff['status']) => saveTimeOff({ ...t, status })
  return (
    <>
      <div className="toolbar"><button className="btn primary" disabled={!employees.length} onClick={() => setEdit(newTimeOff(employees[0]))}><Icon name="plus" size={16} /> Add time off</button></div>
      {list.length === 0 ? <Empty title="No time off recorded">Approved paid time off is added to the timesheet. Unpaid leave only blocks scheduling.</Empty> : (
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Employee</th><th className="l">Dates</th><th className="l">Type</th><th className="r">Hours/day</th><th className="l">Status</th><th /></tr></thead>
          <tbody>{list.map(t => (
            <tr key={t.id}><td className="l"><b>{t.employeeName}</b><div className="muted small">{t.note}</div></td><td className="l">{fmtDate(t.from)}{t.to !== t.from ? ' – ' + fmtDate(t.to) : ''}</td>
              <td className="l">{t.kind === 'pto' ? 'Paid time off' : t.kind === 'sick' ? 'Paid sick' : 'Unpaid'}</td><td className="r num">{t.kind === 'unpaid' ? '–' : t.hours}</td>
              <td className="l"><span className={'chip ' + (t.status === 'approved' ? 'info' : t.status === 'declined' ? 'bad' : 'warn')}>{t.status}</span></td>
              <td className="r">{t.status !== 'approved' && <button className="btn sm" onClick={() => set(t, 'approved')}>Approve</button>} {t.status !== 'declined' && <button className="btn sm ghost" onClick={() => set(t, 'declined')}>Decline</button>} <button className="btn ghost icon" aria-label="Edit" onClick={() => setEdit(t)}><Icon name="edit" size={16} /></button></td></tr>
          ))}</tbody>
        </table></div>
      )}
      {edit && (
        <Modal title={edit.updatedAt ? 'Edit time off' : 'Add time off'} onClose={() => setEdit(null)}>
          <div className="form-grid">
            <Field label="Employee" span={2}><select value={edit.employeeId} onChange={e => setEdit({ ...edit, employeeId: e.target.value, employeeName: employees.find(x => x.id === e.target.value)?.name ?? edit.employeeName })}>{employees.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
            <Field label="Type" span={2}><select value={edit.kind} onChange={e => setEdit({ ...edit, kind: e.target.value as TimeOff['kind'] })}><option value="pto">Paid time off</option><option value="sick">Paid sick leave</option><option value="unpaid">Unpaid</option></select></Field>
            <Field label="First day"><input type="date" value={edit.from} onChange={e => setEdit({ ...edit, from: e.target.value, to: edit.to < e.target.value ? e.target.value : edit.to })} /></Field>
            <Field label="Last day"><input type="date" value={edit.to} min={edit.from} onChange={e => setEdit({ ...edit, to: e.target.value })} /></Field>
            <Field label="Paid hours per day"><input type="number" min={0} max={24} value={edit.hours} onChange={e => setEdit({ ...edit, hours: numIn(e.target.value) })} /></Field>
            <Field label="Status"><select value={edit.status} onChange={e => setEdit({ ...edit, status: e.target.value as TimeOff['status'] })}><option value="pending">Pending</option><option value="approved">Approved</option><option value="declined">Declined</option></select></Field>
            <Field label="Note" span={4}><input value={edit.note} onChange={e => setEdit({ ...edit, note: e.target.value })} /></Field>
          </div>
          <div className="row end gap"><button className="btn primary" onClick={async () => { try { await saveTimeOff(edit); toast('Saved'); setEdit(null) } catch (e) { toast((e as Error).message, 'bad') } }}>Save</button></div>
        </Modal>
      )}
    </>
  )
}
