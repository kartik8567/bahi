// Staff logins and roles.
//
// Logins work offline: every device holds the staff list (synced like any other
// record) with a salted PBKDF2 hash of each PIN, never the PIN itself. Until the
// owner turns staff logins on, Bahi runs as a single owner with every permission,
// exactly as before.
//
// What this protects: who can do what at the counter, and a tamper-evident record
// of who did it. What it does not: someone with developer tools on an unlocked
// device can read the local database. See README "Staff logins" for the limits.
import { useSyncExternalStore } from 'react'
import { db, deviceId, getMeta, saveRecord, setMeta, uid } from './db'
import type { Subscription } from './subscription'
import type { AuditRow, Business, Perm, Role, User } from './types'

// ---------- roles ----------
export const PERMS: [Perm, string][] = [
  ['sell', 'Make sales bills and sale returns'],
  ['buy', 'Make purchase bills and purchase returns'],
  ['money_in', 'Record payments received'],
  ['money_out', 'Record payments made and expenses'],
  ['stock_adjust', 'Adjust stock (damage, write-off, opening)'],
  ['edit_bills', 'Edit or cancel saved bills and payments'],
  ['all_bills', "See everyone's bills (otherwise only their own)"],
  ['items', 'Add and edit items and selling rates'],
  ['parties', 'Add and edit parties'],
  ['credit_terms', 'Change credit limits, credit days and opening balances'],
  ['override_credit', 'Bill a party beyond their credit limit'],
  ['see_costs', 'See purchase rates, stock value, margins and profit'],
  ['reports', 'See reports (GST, outstanding, expiry)'],
  ['edocs', 'Make e-invoices and e-way bills'],
  ['orders', 'Take orders and log visits on a route'],
  ['routes', 'Plan routes, see all orders and visit reports'],
  ['team', 'Manage employees, pay rates, timesheets and the schedule'],
  ['data', 'Import, export, back up and restore data'],
  ['settings', 'Change business settings and sync'],
  ['users', 'Manage staff, roles and see the activity log'],
]
export const ALL_PERMS = PERMS.map(p => p[0])

export const ROLES: Record<Role, { label: string; hint: string; perms: Perm[]; maxDiscPct: number }> = {
  owner: { label: 'Owner', hint: 'Everything, including staff and settings', perms: ALL_PERMS, maxDiscPct: 100 },
  manager: {
    label: 'Manager', hint: 'Runs the shop day to day; no staff, settings or data restore',
    perms: ALL_PERMS.filter(p => !['users', 'settings', 'data'].includes(p)), maxDiscPct: 100,
  },
  accountant: {
    label: 'Accountant', hint: 'Payments, purchases, GST, reports and corrections',
    perms: ['buy', 'money_in', 'money_out', 'edit_bills', 'all_bills', 'parties', 'credit_terms', 'see_costs', 'reports', 'edocs'], maxDiscPct: 0,
  },
  sales: {
    label: 'Billing / sales', hint: 'Sales bills and collections at the counter; no costs or profit',
    perms: ['sell', 'money_in', 'parties', 'edocs', 'orders'], maxDiscPct: 5,
  },
  field: {
    label: 'Field salesman', hint: 'Takes orders and collects payments on their routes, from a phone',
    perms: ['orders', 'money_in'], maxDiscPct: 3,
  },
  store: {
    label: 'Godown / store', hint: 'Purchases, stock adjustments and the item list',
    perms: ['buy', 'stock_adjust', 'items'], maxDiscPct: 0,
  },
}

// ---------- PIN hashing (WebCrypto, works offline) ----------
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')
const unhex = (h: string) => new Uint8Array(h.match(/../g)!.map(x => parseInt(x, 16)))
const ITER = 150_000

export async function hashSecret(secret: string, saltHex?: string) {
  const salt = saltHex ? unhex(saltHex) : crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, key, 256)
  return { hash: hex(bits), salt: hex(salt) }
}
async function matches(secret: string, hash: string, salt: string) {
  if (!hash || !salt) return false
  const h = (await hashSecret(secret, salt)).hash
  let diff = h.length ^ hash.length
  for (let i = 0; i < Math.min(h.length, hash.length); i++) diff |= h.charCodeAt(i) ^ hash.charCodeAt(i)
  return diff === 0
}
/** Does this PIN match the stored hash? (constant-time compare) */
export const verifySecret = (secret: string, hash: string, salt: string) => matches(secret, hash, salt)
export const validPin = (pin: string) => /^\d{4,8}$/.test(pin)
const WEAK = new Set(['0000', '1111', '1234', '4321', '123456', '000000', '111111', '654321', '12345678'])
export const weakPin = (pin: string) => WEAK.has(pin) || /^(\d)\1+$/.test(pin)

// ---------- session store ----------
type Session = { staffMode: boolean; user: User | null; ready: boolean }
const OWNER: User = {
  id: '', name: 'Owner', phone: '', role: 'owner', perms: ALL_PERMS, maxDiscPct: 100, pinHash: '', pinSalt: '', active: true, updatedAt: 0, deviceId: '',
}
let session: Session = { staffMode: false, user: null, ready: false }
const subs = new Set<() => void>()
function setSession(p: Partial<Session>) { session = { ...session, ...p }; subs.forEach(f => f()) }
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const useSession = () => useSyncExternalStore(subscribe, () => session)

/** The person acting now: the logged-in user, or the implicit owner when staff logins are off. */
export const actor = (): User => (session.staffMode ? session.user ?? { ...OWNER, perms: [] } : OWNER)
// owners always have everything, including permissions added in later versions
export const can = (p: Perm) => { const a = actor(); return a.role === 'owner' || a.perms.includes(p) }
export function requirePerm(p: Perm, what: string) {
  if (!can(p)) throw new Error(`${actor().name || 'This user'} is not allowed to ${what}`)
}

const SESSION_KEY = 'bahi.session'
const activeUsers = (users: User[]) => users.filter(u => u.active && !u.deleted)

/** Called on start-up and whenever the staff list changes (including from sync). */
export async function refreshUsers(users?: User[]) {
  const list = activeUsers(users ?? (await db.users.toArray()))
  const staffMode = list.length > 0
  let user = session.user ? list.find(u => u.id === session.user!.id) ?? null : null
  if (!session.ready && staffMode) {
    // survive a page reload within the idle window (sessionStorage dies with the tab)
    try {
      const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null') as { id: string; last: number } | null
      const biz = await db.business.get('biz')
      if (s && (await withinIdle(s.last, biz))) user = list.find(u => u.id === s.id) ?? null
    } catch { /* ignore */ }
  }
  if (!staffMode) user = null
  setSession({ staffMode, user, ready: true })
  if (user) remember(user.id)
}

async function withinIdle(last: number, biz?: Business) {
  const mins = biz?.lockMinutes ?? 15
  return mins === 0 || Date.now() - last < mins * 60_000
}
function remember(id: string) { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ id, last: Date.now() })) }

// ---------- log in / out ----------
type Fail = { n: number; until: number }
const failKey = (id: string) => 'pinFail:' + id
export async function lockedFor(userId: string) {
  const f = await getMeta<Fail>(failKey(userId), { n: 0, until: 0 })
  return Math.max(0, f.until - Date.now())
}

export async function login(userId: string, pin: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const user = await db.users.get(userId)
  if (!user || !user.active || user.deleted) return { ok: false, message: 'This user is not active' }
  const wait = await lockedFor(userId)
  if (wait) return { ok: false, message: `Too many wrong PINs. Try again in ${Math.ceil(wait / 1000)} s` }
  if (!(await matches(pin, user.pinHash, user.pinSalt))) {
    const f = await getMeta<Fail>(failKey(userId), { n: 0, until: 0 })
    const n = f.n + 1
    // 5 free tries, then 30 s, 60 s, 2 min … up to 15 min between tries
    const until = n >= 5 ? Date.now() + Math.min(15 * 60_000, 30_000 * 2 ** (n - 5)) : 0
    await setMeta(failKey(userId), { n, until })
    await audit('login_failed', user.name, `Wrong PIN (${n} in a row)`, user)
    return { ok: false, message: n >= 5 ? `Wrong PIN. Locked for ${Math.round((until - Date.now()) / 1000)} s` : `Wrong PIN (${5 - n} tries left before a pause)` }
  }
  await setMeta(failKey(userId), { n: 0, until: 0 })
  setSession({ user })
  remember(user.id)
  await audit('login', user.name, '', user)
  return { ok: true }
}

export function lock() {
  sessionStorage.removeItem(SESSION_KEY)
  setSession({ user: null })
}

/** Keep the session alive while someone is using the device; lock after the idle window. */
export function startIdleWatch() {
  let last = Date.now()
  const bump = () => {
    if (!session.user) return
    if (Date.now() - last > 15_000) remember(session.user.id)
    last = Date.now()
  }
  for (const ev of ['pointerdown', 'keydown', 'touchstart', 'wheel']) window.addEventListener(ev, bump, { passive: true })
  window.setInterval(async () => {
    if (!session.staffMode || !session.user) return
    const biz = await db.business.get('biz')
    if (!(await withinIdle(last, biz))) lock()
  }, 20_000)
}

// ---------- staff management ----------
export function newUser(role: Role = 'sales'): User {
  return { id: uid('u'), updatedAt: 0, deviceId: '', name: '', phone: '', role, perms: [...ROLES[role].perms], maxDiscPct: ROLES[role].maxDiscPct, pinHash: '', pinSalt: '', active: true }
}

export async function saveUser(u: User, pin?: string) {
  if (session.staffMode) requirePerm('users', 'manage staff')
  const before = await db.users.get(u.id)
  const rec = { ...u, name: u.name.trim() }
  if (pin) Object.assign(rec, await hashSecret(pin).then(h => ({ pinHash: h.hash, pinSalt: h.salt })))
  // never leave the shop without someone who can manage staff
  const others = activeUsers(await db.users.toArray()).filter(x => x.id !== rec.id && x.perms.includes('users'))
  const keepsAdmin = rec.active && !rec.deleted && rec.perms.includes('users')
  if (before && !others.length && !keepsAdmin) throw new Error('At least one active person must keep "Manage staff"')
  // the plan decides how many logins a shop may have
  const seats = (await getMeta<Subscription | null>('subscription', null))?.maxUsers
  if (seats && !before && activeUsers(await db.users.toArray()).length >= seats) throw new Error(`Your plan includes ${seats} staff logins. Upgrade to add more.`)
  const saved = await saveRecord('users', rec)
  const what = !before ? 'added' : [
    before.role !== rec.role && `role ${ROLES[before.role].label} → ${ROLES[rec.role].label}`,
    before.active !== rec.active && (rec.active ? 'reactivated' : 'deactivated'),
    pin && 'PIN changed',
    before.perms.join() !== rec.perms.join() && 'permissions changed',
    before.maxDiscPct !== rec.maxDiscPct && `max discount ${before.maxDiscPct}% → ${rec.maxDiscPct}%`,
  ].filter(Boolean).join(', ') || 'details edited'
  await audit('user.change', rec.name, what)
  await refreshUsers()
  if (session.user?.id === saved.id) setSession({ user: saved })
  return saved
}

/** Anyone may change their own PIN, after proving the old one. */
export async function changeOwnPin(oldPin: string, newPin: string) {
  const me = session.user
  if (!me) throw new Error('Log in first')
  const cur = (await db.users.get(me.id))!
  if (!(await matches(oldPin, cur.pinHash, cur.pinSalt))) throw new Error('Current PIN is wrong')
  const h = await hashSecret(newPin)
  const saved = await saveRecord('users', { ...cur, pinHash: h.hash, pinSalt: h.salt })
  setSession({ user: saved })
  await audit('user.change', saved.name, 'changed own PIN')
}

/** First owner: switches staff logins on and returns the one-time recovery code. */
async function setRecoveryCode(): Promise<string> {
  const code = [...crypto.getRandomValues(new Uint8Array(9))].map(b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('').replace(/(.{3})(?=.)/g, '$1-')
  const biz = (await db.business.get('biz'))!
  const r = await hashSecret(code.replace(/-/g, ''))
  await saveRecord('business', { ...biz, recoveryHash: r.hash, recoverySalt: r.salt, lockMinutes: biz.lockMinutes ?? 15 })
  return code
}

/** Replaces the recovery code; the old one stops working. */
export async function newRecoveryCode() {
  requirePerm('users', 'make a new recovery code')
  const code = await setRecoveryCode()
  await audit('user.change', 'Recovery code', 'new recovery code made')
  return code
}

export async function enableStaffMode(owner: User, pin: string): Promise<string> {
  const code = await setRecoveryCode()
  const h = await hashSecret(pin)
  const rec: User = { ...owner, name: owner.name.trim(), role: 'owner', perms: [...ALL_PERMS], maxDiscPct: 100, active: true, pinHash: h.hash, pinSalt: h.salt }
  // Log in BEFORE writing: the write wakes the staff-list watcher, and if it saw staff mode with
  // nobody logged in it would flash the login screen and throw away the recovery-code dialog.
  setSession({ staffMode: true, user: rec })
  remember(rec.id)
  const saved = await saveRecord('users', rec)
  setSession({ user: saved })
  await audit('staff_on', saved.name, 'Staff logins turned on', saved)
  return code
}

/** Forgotten owner PIN: the recovery code sets a new one. */
export async function recoverOwner(code: string, userId: string, newPin: string) {
  const biz = await db.business.get('biz')
  if (!biz?.recoveryHash || !(await matches(code.toUpperCase().replace(/[^A-Z0-9]/g, ''), biz.recoveryHash, biz.recoverySalt ?? ''))) {
    await audit('recovery_failed', '', 'Wrong recovery code')
    throw new Error('That recovery code is not right')
  }
  const u = await db.users.get(userId)
  if (!u || !u.perms.includes('users')) throw new Error('Pick a person who can manage staff')
  const h = await hashSecret(newPin)
  const saved = await saveRecord('users', { ...u, pinHash: h.hash, pinSalt: h.salt, active: true })
  await setMeta(failKey(userId), { n: 0, until: 0 })
  setSession({ user: saved })
  remember(saved.id)
  await audit('recovery', saved.name, 'PIN reset with the recovery code', saved)
}

/** Owner turns staff logins off: everyone is removed and the app is single-user again. */
export async function disableStaffMode() {
  requirePerm('users', 'turn off staff logins')
  await audit('staff_off', '', 'Staff logins turned off')
  for (const u of await db.users.toArray()) if (!u.deleted) await saveRecord('users', { ...u, active: false, deleted: 1 as const })
  sessionStorage.removeItem(SESSION_KEY)
  await refreshUsers()
}

// ---------- activity log ----------
export async function audit(action: string, ref: string, detail = '', who: User = actor()) {
  const row: AuditRow = {
    id: uid('a'), updatedAt: 0, deviceId: await deviceId(), at: Date.now(),
    userId: who.id, userName: who.name, action, ref, detail,
  }
  await saveRecord('audit', row)
}

export const ACTIONS: Record<string, string> = {
  login: 'Logged in', login_failed: 'Wrong PIN', recovery: 'Used recovery code', recovery_failed: 'Wrong recovery code',
  'bill.create': 'Made', 'bill.edit': 'Edited', 'bill.cancel': 'Cancelled', 'user.change': 'Staff', staff_off: 'Staff logins off', staff_on: 'Staff logins on',
  'party.terms': 'Credit terms', 'data.export': 'Exported', 'data.backup': 'Backup', 'data.restore': 'Restored backup',
  'data.import': 'Imported', 'settings.change': 'Settings', 'credit.override': 'Over credit limit', 'irn.cancel': 'IRN cancelled', 'item.rates': 'Rates changed', 'cheque.clear': 'Cheque cleared', 'order.create': 'Order', 'order.edit': 'Order edited', 'order.cancel': 'Order cancelled', 'order.billed': 'Order billed', 'route.change': 'Route',
  'po.create': 'Purchase order', 'po.edit': 'Purchase order edited', 'po.cancel': 'Purchase order cancelled', 'po.close': 'Purchase order closed', 'po.receive': 'Goods received',
  'claim.open': 'Supplier claim', 'claim.credited': 'Supplier credit received', 'claim.dropped': 'Supplier claim dropped', 'credit.hold': 'Credit hold',
  'delivery.done': 'Delivery', 'count.post': 'Stock count',
}
