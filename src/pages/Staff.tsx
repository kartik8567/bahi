import { useEffect, useMemo, useState } from 'react'
import { region } from '../lib/region'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, saveRecord } from '../lib/db'
import {
  ACTIONS, PERMS, ROLES, changeOwnPin, disableStaffMode, enableStaffMode, newRecoveryCode, lockedFor, login, newUser, recoverOwner, saveUser,
  useSession, validPin, weakPin,
} from '../lib/auth'
import { useBusiness } from '../lib/hooks'
import type { Perm, Role, User } from '../lib/types'
import { Empty, Field, Icon, Modal, go, numIn, toast } from '../ui'

const byName = (a: User, b: User) => a.name.localeCompare(b.name)
const useActiveUsers = () => useLiveQuery(async () => (await db.users.toArray()).filter(u => u.active && !u.deleted).sort(byName), []) ?? []

function pinError(pin: string, again: string) {
  if (!validPin(pin)) return 'PIN must be 4 to 8 digits'
  if (weakPin(pin)) return 'Pick a PIN that is not easy to guess (not 1234 or 0000)'
  if (pin !== again) return 'The two PINs do not match'
  return ''
}

// ---------- login ----------
export function PinPad({ value, onChange, onEnter }: { value: string; onChange: (v: string) => void; onEnter: () => void }) {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '→']
  return (
    <div className="pinpad">
      {keys.map(k => (
        <button key={k} type="button" className={k === '→' ? 'go' : ''} aria-label={k === '⌫' ? 'Delete' : k === '→' ? 'Log in' : k}
          onClick={() => k === '⌫' ? onChange(value.slice(0, -1)) : k === '→' ? onEnter() : value.length < 8 && onChange(value + k)}>{k}</button>
      ))}
    </div>
  )
}

export function LoginScreen() {
  const users = useActiveUsers()
  const biz = useBusiness()
  const [sel, setSel] = useState<string>('')
  const [pin, setPin] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [recover, setRecover] = useState(false)
  const user = users.find(u => u.id === sel)
  useEffect(() => { if (users.length === 1 && !sel) setSel(users[0].id) }, [users, sel])
  useEffect(() => { if (sel) lockedFor(sel).then(ms => setMsg(ms ? `Too many wrong PINs. Try again in ${Math.ceil(ms / 1000)} s` : '')) }, [sel])

  async function submit() {
    if (!user || busy || !pin) return
    setBusy(true)
    const r = await login(user.id, pin)
    setBusy(false)
    if (!r.ok) { setMsg(r.message); setPin('') }
  }

  return (
    <div className="onboard">
      <div className="onboard-card login">
        <div className="brand-big"><span className="logo">ब</span><div><h1>{biz?.name || 'Bahi'}</h1><p className="muted">Who is using Bahi?</p></div></div>
        {recover ? <Recover users={users} onDone={() => setRecover(false)} /> : <>
          <div className="user-tiles">
            {users.map(u => (
              <button key={u.id} className={'user-tile' + (u.id === sel ? ' on' : '')} onClick={() => { setSel(u.id); setPin(''); setMsg('') }}>
                <span className="avatar">{u.name.slice(0, 1).toUpperCase()}</span><b>{u.name}</b><small>{ROLES[u.role].label}</small>
              </button>
            ))}
          </div>
          {user && (
            <form className="pin-box" onSubmit={e => { e.preventDefault(); void submit() }}>
              <label className="lbl" htmlFor="pin">PIN for {user.name}</label>
              <input id="pin" className="pin-input" type="password" inputMode="numeric" autoComplete="off" autoFocus maxLength={8}
                value={pin} onChange={e => { setPin(e.target.value.replace(/\D/g, '')); setMsg('') }} />
              {msg && <div className="bad-t small">{msg}</div>}
              <PinPad value={pin} onChange={p => { setPin(p); setMsg('') }} onEnter={submit} />
              <button className="btn primary block" disabled={busy || pin.length < 4}>{busy ? 'Checking…' : 'Log in'}</button>
            </form>
          )}
          <button className="link" onClick={() => setRecover(true)}>Owner forgot PIN?</button>
        </>}
      </div>
    </div>
  )
}

function Recover({ users, onDone }: { users: User[]; onDone: () => void }) {
  const admins = users.filter(u => u.perms.includes('users'))
  const [code, setCode] = useState('')
  const [who, setWho] = useState(admins[0]?.id ?? '')
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  async function go() {
    const err = pinError(pin, again)
    if (err) return toast(err, 'bad')
    try { await recoverOwner(code, who, pin); toast('New PIN set. You are logged in.') } catch (e) { toast((e as Error).message, 'bad') }
  }
  return (
    <div className="form-grid">
      <p className="span4 muted">Enter the recovery code you wrote down when staff logins were turned on.</p>
      <Field label="Recovery code" span={4}><input className="mono" placeholder="ABC-DEF-GHJ" value={code} onChange={e => setCode(e.target.value.toUpperCase())} /></Field>
      <Field label="Reset PIN for" span={4}><select value={who} onChange={e => setWho(e.target.value)}>{admins.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      <Field label="New PIN" span={2}><input type="password" inputMode="numeric" maxLength={8} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} /></Field>
      <Field label="New PIN again" span={2}><input type="password" inputMode="numeric" maxLength={8} value={again} onChange={e => setAgain(e.target.value.replace(/\D/g, ''))} /></Field>
      <div className="span4 row end gap"><button className="btn" onClick={onDone}>Back</button><button className="btn primary" onClick={go}>Reset PIN</button></div>
    </div>
  )
}

// ---------- change my own PIN ----------
export function ChangePin({ onClose }: { onClose: () => void }) {
  const [old, setOld] = useState('')
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  async function save() {
    const err = pinError(pin, again)
    if (err) return toast(err, 'bad')
    try { await changeOwnPin(old, pin); toast('PIN changed'); onClose() } catch (e) { toast((e as Error).message, 'bad') }
  }
  return (
    <Modal title="Change my PIN" onClose={onClose}>
      <div className="form-grid">
        <Field label="Current PIN" span={4}><input type="password" inputMode="numeric" autoFocus maxLength={8} value={old} onChange={e => setOld(e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label="New PIN" span={2}><input type="password" inputMode="numeric" maxLength={8} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label="New PIN again" span={2}><input type="password" inputMode="numeric" maxLength={8} value={again} onChange={e => setAgain(e.target.value.replace(/\D/g, ''))} /></Field>
      </div>
      <div className="modal-foot"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Change PIN</button></div>
    </Modal>
  )
}

// ---------- staff editor ----------
function UserEditor({ user, onClose }: { user?: User; onClose: () => void }) {
  const isNew = !user
  const [u, setU] = useState<User>(() => user ? structuredClone(user) : newUser('sales'))
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const set = (p: Partial<User>) => setU(x => ({ ...x, ...p }))
  const setRole = (role: Role) => set({ role, perms: [...ROLES[role].perms], maxDiscPct: ROLES[role].maxDiscPct })
  const toggle = (p: Perm) => set({ perms: u.perms.includes(p) ? u.perms.filter(x => x !== p) : [...u.perms, p] })
  const custom = u.perms.slice().sort().join() !== ROLES[u.role].perms.slice().sort().join()
  async function save() {
    if (u.name.trim().length < 2) return toast('Enter a name', 'bad')
    const clash = (await db.users.toArray()).find(x => !x.deleted && x.id !== u.id && x.name.trim().toLowerCase() === u.name.trim().toLowerCase())
    if (clash) return toast('Someone already has that name', 'bad')
    if (isNew || pin || again) { const err = pinError(pin, again); if (err) return toast(err, 'bad') }
    try { await saveUser(u, pin || undefined); toast(`${u.name} saved`); onClose() } catch (e) { toast((e as Error).message, 'bad') }
  }
  return (
    <Modal title={isNew ? 'Add a person' : `Edit ${user!.name}`} onClose={onClose} wide>
      <div className="form-grid">
        <Field label="Name" span={2}><input autoFocus value={u.name} onChange={e => set({ name: e.target.value })} /></Field>
        <Field label="Phone"><input inputMode="tel" value={u.phone} onChange={e => set({ phone: e.target.value })} /></Field>
        <Field label="Role">
          <select value={u.role} onChange={e => setRole(e.target.value as Role)}>{(Object.keys(ROLES) as Role[]).map(r => <option key={r} value={r}>{ROLES[r].label}</option>)}</select>
        </Field>
        <p className="span4 muted small">{ROLES[u.role].hint}{custom ? ' · adjusted for this person' : ''}</p>
        <Field label={isNew ? 'PIN (4-8 digits)' : 'New PIN'} hint={isNew ? 'Tell them in person' : 'Leave empty to keep the current PIN'}>
          <input type="password" inputMode="numeric" maxLength={8} autoComplete="new-password" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} />
        </Field>
        <Field label="PIN again"><input type="password" inputMode="numeric" maxLength={8} autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label="Highest discount allowed (%)" hint="On any bill line. 100 = no limit">
          <input type="number" min={0} max={100} value={u.maxDiscPct} onChange={e => set({ maxDiscPct: Math.min(100, Math.max(0, numIn(e.target.value))) })} />
        </Field>
        <Field label="Status"><label className="check"><input type="checkbox" checked={u.active} onChange={() => set({ active: !u.active })} /> Can log in</label></Field>
      </div>
      <h4 className="sec">What {u.name.trim() || 'this person'} can do</h4>
      <div className="perm-grid">
        {PERMS.map(([p, l]) => <label key={p} className="check"><input type="checkbox" checked={u.perms.includes(p)} onChange={() => toggle(p)} /> {l}</label>)}
      </div>
      <div className="modal-foot"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Save</button></div>
    </Modal>
  )
}

function RecoveryCode({ code, onClose }: { code: string; onClose: () => void }) {
  const [noted, setNoted] = useState(false)
  return (
    <Modal title="Write down your recovery code" onClose={() => noted && onClose()}>
      <p>If you forget your PIN, this code is the only way back in. It is shown once.</p>
      <p className="recovery-code mono">{code}</p>
      <p className="muted small">Keep it on paper, away from the shop counter. Staff who see it can make themselves owner.</p>
      <label className="check"><input type="checkbox" checked={noted} onChange={() => setNoted(!noted)} /> I have written it down</label>
      <div className="modal-foot"><button className="btn primary" disabled={!noted} onClick={onClose}>Done</button></div>
    </Modal>
  )
}

function EnableStaff({ onClose }: { onClose: () => void }) {
  const [owner, setOwner] = useState<User>(() => ({ ...newUser('owner'), name: '' }))
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [code, setCode] = useState('')
  async function go() {
    if (owner.name.trim().length < 2) return toast('Enter your name', 'bad')
    const err = pinError(pin, again)
    if (err) return toast(err, 'bad')
    try { setCode(await enableStaffMode(owner, pin)) } catch (e) { toast((e as Error).message, 'bad') }
  }
  if (code) return <RecoveryCode code={code} onClose={onClose} />
  return (
    <Modal title="Turn on staff logins" onClose={onClose}>
      <p className="muted">You become the owner. Everyone else gets their own name and PIN, and Bahi records who made, edited or cancelled each bill.</p>
      <div className="form-grid">
        <Field label="Your name" span={4}><input autoFocus value={owner.name} onChange={e => setOwner({ ...owner, name: e.target.value })} /></Field>
        <Field label="Your PIN (4-8 digits)" span={2}><input type="password" inputMode="numeric" maxLength={8} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} /></Field>
        <Field label="PIN again" span={2}><input type="password" inputMode="numeric" maxLength={8} value={again} onChange={e => setAgain(e.target.value.replace(/\D/g, ''))} /></Field>
      </div>
      <div className="modal-foot"><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={go}>Turn on</button></div>
    </Modal>
  )
}

/** Settings → Staff & roles. */
export function StaffSection() {
  const { staffMode, user: me } = useSession()
  const biz = useBusiness()
  const all = useLiveQuery(async () => (await db.users.toArray()).filter(u => !u.deleted).sort(byName), []) ?? []
  const lastLogin = useLiveQuery(async () => {
    const m = new Map<string, number>()
    await db.audit.where('action').equals('login').each(a => { if ((m.get(a.userId) ?? 0) < a.at) m.set(a.userId, a.at) })
    return m
  }, []) ?? new Map<string, number>()
  const [edit, setEdit] = useState<User | 'new' | null>(null)
  const [enable, setEnable] = useState(false)
  const [confirmOff, setConfirmOff] = useState(false)
  const [code, setCode] = useState('')

  // the enable dialog sits outside both branches: it must survive the switch into staff mode to show the recovery code
  const enableDialog = enable && <EnableStaff onClose={() => setEnable(false)} />
  if (!staffMode) return (<>
    <section className="card pad-lg">
      <h3 className="sec tight"><Icon name="users" /> Staff logins &amp; roles</h3>
      {region().freeRate
        ? <p className="muted">Right now anyone using this device can do everything. Turn on staff logins to give each person their own PIN and role:
          sales staff who cannot see costs or profit, a warehouse person who only receives goods and counts inventory, a bookkeeper who handles payments and sales tax.
          Every invoice records who made, edited or canceled it.</p>
        : <p className="muted">Right now anyone using this device can do everything. Turn on staff logins to give each person their own PIN and role:
          billing staff who cannot see purchase rates or profit, a godown person who only enters purchases and stock, an accountant who handles payments and GST.
          Every bill records who made, edited or cancelled it.</p>}
      <button className="btn primary" onClick={() => setEnable(true)}>Turn on staff logins</button>
    </section>
    {enableDialog}
  </>)

  return (<>
    <section className="card pad-lg">
      <h3 className="sec tight"><Icon name="users" /> Staff &amp; roles</h3>
      <div className="card table-wrap flat"><table className="list">
        <thead><tr><th className="l">Name</th><th className="l">Role</th><th className="r hide-sm">Max disc.</th><th className="l hide-sm">Last login</th><th className="l">Status</th></tr></thead>
        <tbody>{all.map(u => (
          <tr key={u.id} className="click" onClick={() => setEdit(u)}>
            <td className="l"><b>{u.name}</b>{u.id === me?.id && <span className="tag">You</span>}{u.phone && <div className="muted small">{u.phone}</div>}</td>
            <td className="l">{ROLES[u.role].label}{u.perms.slice().sort().join() !== ROLES[u.role].perms.slice().sort().join() && <span className="muted small"> (adjusted)</span>}</td>
            <td className="r num hide-sm">{u.maxDiscPct >= 100 ? 'No limit' : u.maxDiscPct + '%'}</td>
            <td className="l hide-sm">{lastLogin.get(u.id) ? new Date(lastLogin.get(u.id)!).toLocaleString(region().locale, { dateStyle: 'medium', timeStyle: 'short' }) : <span className="muted">Never</span>}</td>
            <td className="l">{u.active ? <span className="tag good">Active</span> : <span className="tag">Off</span>}</td>
          </tr>
        ))}</tbody>
      </table></div>
      <div className="row gap wrap mt">
        <button className="btn primary" onClick={() => setEdit('new')}>Add a person</button>
        <button className="btn" onClick={async () => { try { setCode(await newRecoveryCode()) } catch (e) { toast((e as Error).message, 'bad') } }}>New recovery code</button>
        <label className="row gap"><span className="muted">Lock the screen after</span>
          <select style={{ width: 'auto' }} value={biz?.lockMinutes ?? 15} onChange={async e => { if (biz) { await saveRecord('business', { ...biz, lockMinutes: Number(e.target.value) }); toast('Auto-lock updated') } }}>
            {[[2, '2 minutes'], [5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [0, 'Never']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <span className="muted">idle</span></label>
      </div>
      <ActivityLog />
      <div className="mt">
        {confirmOff ? <div className="row gap wrap"><span className="small">Everyone's login is removed and this device goes back to one user with full access.</span>
          <button className="btn danger sm" onClick={async () => { try { await disableStaffMode(); toast('Staff logins turned off') } catch (e) { toast((e as Error).message, 'bad') } }}>Turn off staff logins</button>
          <button className="btn sm" onClick={() => setConfirmOff(false)}>Keep them</button></div>
          : <button className="btn ghost sm" onClick={() => setConfirmOff(true)}>Turn off staff logins…</button>}
      </div>
      {edit && <UserEditor user={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
      {code && <RecoveryCode code={code} onClose={() => setCode('')} />}
    </section>
    {enableDialog}
  </>)
}

function ActivityLog() {
  const [who, setWho] = useState('')
  const [kind, setKind] = useState('')
  const [limit, setLimit] = useState(100)
  const users = useLiveQuery(() => db.users.toArray(), []) ?? []
  const rows = useLiveQuery(async () => {
    const all = await db.audit.orderBy('at').reverse().toArray()
    return all.filter(a => (!who || a.userId === who) && (!kind || a.action.startsWith(kind)))
  }, [who, kind]) ?? []
  const shown = useMemo(() => rows.slice(0, limit), [rows, limit])
  async function open(ref: string) {
    const v = await db.vouchers.where('no').equals(ref).first()
    if (v) go('voucher/' + v.id)
  }
  return (
    <>
      <div className="panel-head spaced"><h3>Activity</h3>
        <div className="row gap wrap">
          <select style={{ width: 'auto' }} value={who} onChange={e => setWho(e.target.value)}><option value="">Everyone</option>{users.filter(u => !u.deleted).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
          <select style={{ width: 'auto' }} value={kind} onChange={e => setKind(e.target.value)}>
            <option value="">All activity</option><option value="bill.edit">Edited bills</option><option value="bill.cancel">Cancelled bills</option>
            <option value="bill">All bills</option><option value="login">Logins and wrong PINs</option><option value="user">Staff changes</option>
            <option value="credit">Over credit limit</option><option value="party">Credit terms</option><option value="data">Data export / restore</option>
          </select>
        </div>
      </div>
      {shown.length ? (
        <div className="card table-wrap flat"><table className="list">
          <thead><tr><th className="l">When</th><th className="l">Who</th><th className="l">What</th><th className="l">Detail</th></tr></thead>
          <tbody>{shown.map(a => (
            <tr key={a.id} className={a.action.startsWith('bill') ? 'click' : ''} onClick={() => a.action.startsWith('bill') && open(a.ref)}>
              <td className="l small">{new Date(a.at).toLocaleString(region().locale, { dateStyle: 'short', timeStyle: 'short' })}</td>
              <td className="l">{a.userName || 'Owner'}</td>
              <td className={'l ' + (/cancel|failed|override/.test(a.action) ? 'bad-t' : a.action === 'bill.edit' ? 'warn-t' : '')}>{ACTIONS[a.action] ?? a.action} <span className="mono">{a.ref}</span></td>
              <td className="l small">{a.detail}</td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <Empty title="Nothing recorded yet" />}
      {rows.length > limit && <button className="link" onClick={() => setLimit(l => l + 200)}>Show more ({rows.length - limit} older)</button>}
    </>
  )
}
