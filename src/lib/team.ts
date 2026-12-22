// Team data: employees, the time clock, shifts and time off. Everything is stored like any other record (works offline,
// syncs between devices). The clock PIN is separate from the staff login PIN: it only lets a person clock themselves in and out.
import { useLiveQuery } from 'dexie-react-hooks'
import { db, saveRecord, uid } from './db'
import { actor, hashSecret, validPin, verifySecret } from './auth'
import { today } from './format'
import type { Employee, Punch, Shift, TimeOff } from './types'

export const useEmployees = (includeInactive = false) =>
  useLiveQuery(async () => (await db.employees.toArray()).filter(e => !e.deleted && (includeInactive || e.active)).sort((a, b) => a.name.localeCompare(b.name)), [includeInactive]) ?? ([] as Employee[])

export const newEmployee = (): Employee => ({
  id: uid('e'), updatedAt: 0, deviceId: '', name: '', phone: '', email: '', position: '', payType: 'hourly', rate: 0, startDate: today(), active: true,
  pinHash: '', pinSalt: '', notes: '',
})

export async function saveEmployee(e: Employee, pin?: string): Promise<Employee> {
  if (!e.name.trim()) throw new Error('Enter the employee\'s name')
  if (!(e.rate >= 0) || e.rate > 1000) throw new Error('Check the hourly rate')
  let rec = { ...e, name: e.name.trim() }
  if (pin) {
    if (!validPin(pin)) throw new Error('Clock-in PIN must be 4 to 8 digits')
    const h = await hashSecret(pin)
    rec = { ...rec, pinHash: h.hash, pinSalt: h.salt }
  }
  return saveRecord('employees', rec)
}
export const removeEmployee = (e: Employee) => saveRecord('employees', { ...e, active: false, deleted: 1 as const })

// ---------- clock ----------
const tries = new Map<string, { n: number; until: number }>()
/** Check an employee's clock PIN. After 5 wrong tries in a row the person waits 30 seconds. */
export async function checkClockPin(e: Employee, pin: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const t = tries.get(e.id) ?? { n: 0, until: 0 }
  if (t.until > Date.now()) return { ok: false, message: `Too many wrong PINs. Try again in ${Math.ceil((t.until - Date.now()) / 1000)} seconds.` }
  if (!e.pinHash) return { ok: false, message: 'No clock-in PIN is set for this person. Ask a manager.' }
  if (await verifySecret(pin, e.pinHash, e.pinSalt)) { tries.delete(e.id); return { ok: true } }
  t.n++
  if (t.n >= 5) { t.n = 0; t.until = Date.now() + 30_000 }
  tries.set(e.id, t)
  return { ok: false, message: 'Wrong PIN' }
}

/** The punch this person has open right now (clocked in, not yet out), if any. */
export async function openPunch(employeeId: string): Promise<Punch | undefined> {
  return (await db.punches.where('employeeId').equals(employeeId).toArray()).filter(p => !p.deleted && !p.out).sort((a, b) => b.in - a.in)[0]
}

export async function clockIn(e: Employee, at = Date.now()): Promise<Punch> {
  const open = await openPunch(e.id)
  if (open) throw new Error(`${e.name} is already clocked in`)
  const d = new Date(at)
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return saveRecord('punches', { id: uid('k'), updatedAt: 0, deviceId: '', employeeId: e.id, employeeName: e.name, date, in: at, out: 0, breakMin: 0, breakStart: 0, note: '', source: 'clock' as const })
}
export async function clockOut(e: Employee, at = Date.now()): Promise<Punch> {
  const p = await openPunch(e.id)
  if (!p) throw new Error(`${e.name} is not clocked in`)
  const breakMin = p.breakMin + (p.breakStart ? Math.max(0, Math.round((at - p.breakStart) / 60000)) : 0) // a break still running ends with the shift
  return saveRecord('punches', { ...p, out: at, breakMin, breakStart: 0 })
}
export async function startBreak(e: Employee, at = Date.now()): Promise<Punch> {
  const p = await openPunch(e.id)
  if (!p) throw new Error(`${e.name} is not clocked in`)
  if (p.breakStart) return p
  return saveRecord('punches', { ...p, breakStart: at })
}
export async function endBreak(e: Employee, at = Date.now()): Promise<Punch> {
  const p = await openPunch(e.id)
  if (!p || !p.breakStart) throw new Error(`${e.name} is not on a break`)
  return saveRecord('punches', { ...p, breakMin: p.breakMin + Math.max(0, Math.round((at - p.breakStart) / 60000)), breakStart: 0 })
}

/** A manager adds or corrects a punch (forgotten clock-out, wrong time). Marked with who changed it. */
export async function savePunchByHand(p: Punch): Promise<Punch> {
  if (!(p.in > 0)) throw new Error('Enter the time in')
  if (p.out && p.out <= p.in) throw new Error('Time out must be after time in')
  if (p.out && p.out - p.in > 24 * 3600_000) throw new Error('A shift cannot be longer than 24 hours')
  const d = new Date(p.in)
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return saveRecord('punches', { ...p, date, breakMin: Math.max(0, p.breakMin || 0), editedBy: actor().name })
}
export const deletePunch = (p: Punch) => saveRecord('punches', { ...p, deleted: 1 as const, editedBy: actor().name })

// ---------- schedule and time off ----------
export const newShift = (employeeId: string, date: string): Shift => ({ id: uid('s'), updatedAt: 0, deviceId: '', employeeId, date, start: '09:00', end: '17:00', position: '', note: '' })
export async function saveShift(s: Shift): Promise<Shift> {
  if (!/^\d{1,2}:\d{2}$/.test(s.start) || !/^\d{1,2}:\d{2}$/.test(s.end)) throw new Error('Enter start and end times')
  if (s.start === s.end) throw new Error('Start and end cannot be the same time')
  return saveRecord('shifts', s)
}
export const deleteShift = (s: Shift) => saveRecord('shifts', { ...s, deleted: 1 as const })

export const newTimeOff = (e: Employee): TimeOff => ({ id: uid('t'), updatedAt: 0, deviceId: '', employeeId: e.id, employeeName: e.name, from: today(), to: today(), kind: 'pto', hours: 8, status: 'pending', note: '' })
export async function saveTimeOff(t: TimeOff): Promise<TimeOff> {
  if (t.to < t.from) throw new Error('The last day cannot be before the first day')
  return saveRecord('timeoff', t)
}
