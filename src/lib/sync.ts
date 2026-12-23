// Sync engine: outbox push + pull-since-cursor against a tiny self-hostable server
// (server/server.mjs). Works with zero connectivity: the app never waits on it.
import { db, deviceId, getMeta, setMeta, SYNC_TABLES } from './db'
import { postPartyOpening, postVoucher } from './post'
import type { Party, SyncTable, Voucher } from './types'
import { region } from './region'

export type SyncConfig = { url: string; shopId: string; key: string }
export type SyncState = { status: 'off' | 'idle' | 'syncing' | 'offline' | 'error'; lastAt: number; message: string; pending: number }

let state: SyncState = { status: 'off', lastAt: 0, message: '', pending: 0 }
const listeners = new Set<(s: SyncState) => void>()
export const onSync = (fn: (s: SyncState) => void) => { listeners.add(fn); fn(state); return () => { listeners.delete(fn) } }
function set(p: Partial<SyncState>) { state = { ...state, ...p }; listeners.forEach(l => l(state)) }

export const getConfig = () => getMeta<SyncConfig | null>('sync', null)
export const setConfig = (c: SyncConfig | null) => setMeta('sync', c)

type Change = { table: SyncTable; id: string; updatedAt: number; deviceId: string; data: unknown }

const newer = (a: { updatedAt: number; deviceId: string }, b?: { updatedAt: number; deviceId: string }) =>
  !b || a.updatedAt > b.updatedAt || (a.updatedAt === b.updatedAt && a.deviceId > b.deviceId)

let running = false
export async function syncNow(): Promise<void> {
  const cfg = await getConfig()
  set({ pending: await db.outbox.count() })
  if (!cfg?.url) return set({ status: 'off' })
  if (!navigator.onLine) return set({ status: 'offline', message: 'No internet. Changes are saved on this device.' })
  if (running) return
  running = true
  set({ status: 'syncing', message: '' })
  try {
    const dev = await deviceId()
    // 1. push
    const queued = await db.outbox.orderBy('at').limit(500).toArray()
    const changes: Change[] = []
    for (const q of queued) {
      const rec = await (db[q.table] as any).get(q.id)
      if (rec) changes.push({ table: q.table, id: q.id, updatedAt: rec.updatedAt, deviceId: rec.deviceId, data: rec })
    }
    // 2. pull (server returns everything after our cursor)
    let cursor = await getMeta<number>('syncCursor', 0)
    let more = true, first = true
    while (more) {
      const res = await fetch(cfg.url.replace(/\/$/, '') + '/api/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-shop': cfg.shopId, 'x-key': cfg.key },
        body: JSON.stringify({ deviceId: dev, since: cursor, changes: first ? changes : [] }),
      })
      if (!res.ok) throw new Error((await res.text()) || res.statusText)
      const body = (await res.json()) as { changes: Change[]; cursor: number; more: boolean; subscription?: Record<string, unknown>; held?: number }
      if (body.subscription) await setMeta('subscription', { ...body.subscription, checkedAt: Date.now() })
      if (first) {
        // only clear outbox rows that weren't modified again while we were pushing
        for (const q of queued) {
          const cur = await db.outbox.get(q.key)
          if (cur && cur.at === q.at) await db.outbox.delete(q.key)
        }
        first = false
      }
      await applyRemote(body.changes)
      cursor = body.cursor
      await setMeta('syncCursor', cursor)
      more = body.more
    }
    const pending = await db.outbox.count()
    set({ status: 'idle', lastAt: Date.now(), message: '', pending })
    if (pending) scheduleSync(200) // large first upload goes in 500-record pages
  } catch (e) {
    set({ status: 'error', message: e instanceof Error ? e.message : String(e) })
  } finally {
    running = false
  }
}

async function applyRemote(changes: Change[]) {
  const toPost: Voucher[] = []
  const parties: Party[] = []
  for (const c of changes) {
    if (!SYNC_TABLES.includes(c.table)) continue
    const table = db[c.table] as any
    const local = await table.get(c.id)
    if (!newer(c, local)) continue
    await table.put(c.data)
    if (c.table === 'vouchers') toPost.push(c.data as Voucher)
    if (c.table === 'parties') parties.push(c.data as Party)
  }
  for (const p of parties) await postPartyOpening(p)
  for (const v of toPost.sort((a, b) => a.date.localeCompare(b.date))) await postVoucher(v)
}

let timer: number | undefined
/** Called after local writes; debounced. */
export function scheduleSync(delay = 1500) {
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void syncNow(), delay)
}

export function startSyncLoop() {
  void syncNow()
  window.addEventListener('online', () => void syncNow())
  window.addEventListener('offline', () => set({ status: 'offline' }))
  window.setInterval(() => void syncNow(), 30000)
  db.outbox.hook('creating', () => { scheduleSync() })
  db.outbox.hook('updating', () => { scheduleSync() })
}

/** Android "Share" from a message app opens the installed app at /?text=…: keep the text and go to the order reader. */
export function captureShare() {
  try {
    const q = new URLSearchParams(location.search)
    const text = [q.get('title'), q.get('text'), q.get('url')].filter(Boolean).join('\n').trim()
    if (!text) return
    sessionStorage.setItem('bahi.shared-text', text.slice(0, 8000))
    history.replaceState(null, '', location.pathname + '#/intake')
  } catch { /* storage blocked: the app just opens as usual */ }
}

/** A partner link looks like https://app/?ref=CA-NEHA. Remember the code so it is sent when the shop signs up. */
export function captureRef() {
  try {
    const r = new URLSearchParams(location.search).get('ref')
    if (r && /^[A-Za-z0-9_-]{1,32}$/.test(r)) localStorage.setItem('bahi-ref', r)
  } catch { /* storage blocked: no referral, nothing else breaks */ }
}

export async function registerShop(url: string, name: string): Promise<SyncConfig> {
  let ref = ''
  try { ref = localStorage.getItem('bahi-ref') || '' } catch { /* ignore */ }
  const res = await fetch(url.replace(/\/$/, '') + '/api/shops', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, ref, currency: region().currency === 'USD' ? 'USD' : 'INR' }),
  })
  if (!res.ok) throw new Error(await res.text())
  const { shopId, key, subscription } = await res.json()
  if (subscription) await setMeta('subscription', { ...subscription, checkedAt: Date.now() })
  return { url, shopId, key }
}
