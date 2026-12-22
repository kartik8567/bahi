// Hours, overtime and labor cost. Pure functions: nothing here touches the database, so they are easy to test.
//
// What this is: a careful ESTIMATE of hours and wages from clock-in records and the schedule, for the owner and the
// payroll provider. What it is not: payroll. It does not withhold tax, file anything, or know every state rule
// (meal-break penalties, the 7th-consecutive-day rule, tipped wages, union rules). Check with a payroll provider or accountant.
import { addDays, iso, r2 } from './format'
import type { Employee, OtRule, Punch, Shift, TimeOff } from './types'

const MIN = 60_000

/** The first day of the week (Sunday by default) that contains `date`. */
export function weekStartOf(date: string, startDay = 0): string {
  const d = new Date(date + 'T00:00:00')
  const back = (d.getDay() - startDay + 7) % 7
  return addDays(date, -back)
}
export const weekDates = (start: string) => Array.from({ length: 7 }, (_, i) => addDays(start, i))

/** Minutes between two HH:MM times; an end before the start is a shift that runs past midnight. */
export function shiftMinutes(start: string, end: string): number {
  const m = (s: string) => { const [h, mi] = s.split(':').map(Number); return h * 60 + (mi || 0) }
  if (!/^\d{1,2}:\d{2}$/.test(start) || !/^\d{1,2}:\d{2}$/.test(end)) return 0
  const d = m(end) - m(start)
  return d > 0 ? d : d + 1440
}
export const shiftHours = (s: Pick<Shift, 'start' | 'end'>) => shiftMinutes(s.start, s.end) / 60

/** Paid minutes in a punch: time in minus unpaid breaks. A person still on the clock counts up to `now`. */
export function punchMinutes(p: Pick<Punch, 'in' | 'out' | 'breakMin' | 'breakStart'>, now: number, autoBreakMin = 0): number {
  const end = p.out || now
  let m = Math.max(0, Math.round((end - p.in) / MIN))
  let brk = p.breakMin || 0
  if (p.breakStart) brk += Math.max(0, Math.round((end - p.breakStart) / MIN))
  // many states require a meal break; when none was clocked on a long shift the shop can deduct a standard one
  if (autoBreakMin > 0 && !brk && m > 360) brk = autoBreakMin
  return Math.max(0, m - brk)
}

export type Hours = { regular: number; ot: number; dt: number; total: number }

/**
 * Split one person's hours in one workweek into regular, overtime (1.5x) and double time (2x).
 * `byDay` is hours worked on each date. Federal law counts hours over 40 in the workweek; some states add a daily rule.
 */
export function splitHours(byDay: number[], rule: OtRule): Hours {
  let reg = 0, ot = 0, dt = 0
  const dayReg: number[] = []
  for (const h of byDay) {
    if (rule === 'daily8') { dayReg.push(Math.min(h, 8)); ot += Math.max(0, h - 8) }
    else if (rule === 'daily12') { dayReg.push(Math.min(h, 12)); ot += Math.max(0, h - 12) }
    else if (rule === 'ca') { dayReg.push(Math.min(h, 8)); ot += Math.min(Math.max(0, h - 8), 4); dt += Math.max(0, h - 12) }
    else dayReg.push(h)
  }
  reg = dayReg.reduce((a, b) => a + b, 0)
  if (reg > 40) { ot += reg - 40; reg = 40 } // hours already paid as daily overtime are not counted twice
  const total = byDay.reduce((a, b) => a + b, 0)
  return { regular: r2(reg), ot: r2(ot), dt: r2(dt), total: r2(total) }
}

export type SheetRow = {
  employee: Employee
  byDate: Record<string, number> // hours per date in the period
  hours: Hours // summed over the weeks in the period
  pto: number // paid time-off hours
  pay: number // estimated gross pay
  open: boolean // somebody is still clocked in
  flags: string[] // things a manager should look at
}

const weekdayCount = (from: string, to: string, within: [string, string]) => {
  let n = 0
  for (let d = from < within[0] ? within[0] : from; d <= to && d <= within[1]; d = addDays(d, 1)) { const wd = new Date(d + 'T00:00:00').getDay(); if (wd !== 0 && wd !== 6) n++ }
  return n
}

/** Timesheet for a pay period: each employee's hours, overtime, time off and estimated pay. */
export function timesheet(
  employees: Employee[], punches: Punch[], timeoff: TimeOff[], from: string, to: string,
  opts: { rule: OtRule; autoBreakMin?: number; now: number; weekStart?: number },
): SheetRow[] {
  const rows: SheetRow[] = []
  for (const e of employees) {
    const mine = punches.filter(p => !p.deleted && p.employeeId === e.id && p.date >= from && p.date <= to)
    const byDate: Record<string, number> = {}
    let open = false
    const flags: string[] = []
    for (const p of mine) {
      const h = punchMinutes(p, opts.now, opts.autoBreakMin ?? 0) / 60
      byDate[p.date] = r2((byDate[p.date] ?? 0) + h)
      if (!p.out) { open = true; if (opts.now - p.in > 16 * 3600_000) flags.push('Clocked in for over 16 hours: forgot to clock out?') }
      else if (h > 16) flags.push(`${p.date}: ${r2(h)} h in one shift`)
    }
    // group the dates by workweek, because overtime is worked out week by week
    const weeks = new Map<string, number[]>()
    for (const d of Object.keys(byDate).sort()) {
      const wk = weekStartOf(d, opts.weekStart ?? 0)
      const idx = Math.round((new Date(d + 'T00:00:00').getTime() - new Date(wk + 'T00:00:00').getTime()) / 86400000)
      const arr = weeks.get(wk) ?? new Array(7).fill(0)
      arr[idx] += byDate[d]
      weeks.set(wk, arr)
    }
    const hours: Hours = { regular: 0, ot: 0, dt: 0, total: 0 }
    for (const arr of weeks.values()) {
      const h = e.otExempt ? { regular: arr.reduce((a, b) => a + b, 0), ot: 0, dt: 0, total: arr.reduce((a, b) => a + b, 0) } : splitHours(arr, opts.rule)
      hours.regular = r2(hours.regular + h.regular); hours.ot = r2(hours.ot + h.ot); hours.dt = r2(hours.dt + h.dt); hours.total = r2(hours.total + h.total)
    }
    // paid time off: weekdays in the period x hours a day. It is paid, but does not count toward overtime.
    let pto = 0
    for (const t of timeoff) {
      if (t.deleted || t.employeeId !== e.id || t.status !== 'approved' || t.kind === 'unpaid') continue
      pto += weekdayCount(t.from, t.to, [from, to]) * (t.hours || 8)
    }
    pto = r2(pto)
    const pay = r2(hours.regular * e.rate + hours.ot * e.rate * 1.5 + hours.dt * e.rate * 2 + pto * e.rate)
    rows.push({ employee: e, byDate, hours, pto, pay, open, flags })
  }
  return rows
}

export function payrollCsv(rows: SheetRow[], from: string, to: string): string {
  const q = (s: string | number) => { const x = String(s); return /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x }
  const head = ['Employee', 'Position', 'Pay type', 'Rate per hour', 'Regular hours', 'Overtime hours', 'Double-time hours', 'Paid time off hours', 'Total hours worked', 'Estimated gross pay', 'Period start', 'Period end']
  const body = rows.map(r => [r.employee.name, r.employee.position, r.employee.payType, r.employee.rate.toFixed(2), r.hours.regular.toFixed(2), r.hours.ot.toFixed(2),
    r.hours.dt.toFixed(2), r.pto.toFixed(2), r.hours.total.toFixed(2), r.pay.toFixed(2), from, to])
  return [head, ...body].map(r => r.map(q).join(',')).join('\r\n')
}

// ---------- schedule ----------
export type DayCell = { shifts: Shift[]; hours: number }
export type ScheduleRow = { employee: Employee | null; days: DayCell[]; hours: number; cost: number; overtime: boolean }

/** One row per employee (plus an 'open shifts' row) for the 7 days starting `start`. Cost is scheduled hours x rate, with 1.5x past 40 h. */
export function weekSchedule(employees: Employee[], shifts: Shift[], start: string): ScheduleRow[] {
  const dates = weekDates(start)
  const inWeek = shifts.filter(s => !s.deleted && s.date >= dates[0] && s.date <= dates[6])
  const build = (employee: Employee | null): ScheduleRow => {
    const mine = inWeek.filter(s => s.employeeId === (employee?.id ?? ''))
    const days = dates.map(d => { const sh = mine.filter(s => s.date === d).sort((a, b) => a.start.localeCompare(b.start)); return { shifts: sh, hours: r2(sh.reduce((a, s) => a + shiftHours(s), 0)) } })
    const hours = r2(days.reduce((a, d) => a + d.hours, 0))
    const rate = employee?.rate ?? 0
    const cost = employee ? r2(Math.min(hours, 40) * rate + Math.max(0, hours - 40) * rate * 1.5) : 0
    return { employee, days, hours, cost, overtime: !!employee && !employee.otExempt && hours > 40 }
  }
  const rows = employees.filter(e => e.active && !e.deleted).sort((a, b) => a.name.localeCompare(b.name)).map(build)
  const open = build(null)
  if (open.hours > 0) rows.push(open)
  return rows
}

/** New shifts for `toStart` copied day-for-day from `fromStart` (ids and timestamps are filled by the caller). */
export function copyWeek(shifts: Shift[], fromStart: string, toStart: string): Omit<Shift, 'id' | 'updatedAt' | 'deviceId'>[] {
  const f = weekDates(fromStart)
  return shifts.filter(s => !s.deleted && s.date >= f[0] && s.date <= f[6]).map(s => {
    const i = f.indexOf(s.date)
    return { employeeId: s.employeeId, date: addDays(toStart, i), start: s.start, end: s.end, position: s.position, note: s.note }
  })
}

export const hm = (h: number) => `${Math.floor(h)}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`
/** 14:30 -> 2:30 PM */
export function clock12(t: string): string {
  const [h, m] = t.split(':').map(Number)
  if (Number.isNaN(h)) return t
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
export const timeOfDay = (ms: number, locale = 'en-US') => new Date(ms).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
export { iso }
