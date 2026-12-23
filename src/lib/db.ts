import Dexie, { type Table } from 'dexie'
import type {
  AuditRow, BalRow, Claim, Count, Delivery, Employee, FollowUp, Order, PurchaseOrder, Route, Visit, Batch, Business, Entry, Item, Meta, Move, OutboxRow, Party, Punch, Shift, StockRow, SyncTable, TimeOff, User, Voucher,
} from './types'

export class BahiDB extends Dexie {
  business!: Table<Business, string>
  items!: Table<Item, string>
  batches!: Table<Batch, string>
  parties!: Table<Party, string>
  vouchers!: Table<Voucher, string>
  moves!: Table<Move, string>
  entries!: Table<Entry, string>
  stock!: Table<StockRow, string>
  balances!: Table<BalRow, string>
  outbox!: Table<OutboxRow, string>
  meta!: Table<Meta, string>
  users!: Table<User, string>
  audit!: Table<AuditRow, string>
  routes!: Table<Route, string>
  orders!: Table<Order, string>
  visits!: Table<Visit, string>
  employees!: Table<Employee, string>
  shifts!: Table<Shift, string>
  punches!: Table<Punch, string>
  timeoff!: Table<TimeOff, string>
  pos!: Table<PurchaseOrder, string>
  claims!: Table<Claim, string>
  followups!: Table<FollowUp, string>
  deliveries!: Table<Delivery, string>
  counts!: Table<Count, string>

  constructor() {
    super('bahi')
    this.version(1).stores({
      business: 'id',
      items: 'id, name, barcode, sku, company, updatedAt',
      batches: 'id, itemId, expiry, updatedAt',
      parties: 'id, name, type, phone, updatedAt',
      vouchers: 'id, type, date, partyId, no, updatedAt, [type+date]',
      moves: 'id, voucherId, itemId, batchKey, date, [itemId+partyId], type',
      entries: 'id, voucherId, partyId, date',
      stock: 'batchKey, itemId',
      balances: 'partyId',
      outbox: 'key, at',
      meta: 'key',
    })
    // v2: staff logins + activity log
    this.version(2).stores({ users: 'id, name', audit: 'id, at, userId, action' })
    // v3: field sales
    this.version(3).stores({ routes: 'id, name', orders: 'id, no, date, status, partyId, routeId, salesmanId', visits: 'id, date, salesmanId, partyId, routeId' })
    // v4: team (people, time clock, schedule, time off)
    this.version(4).stores({ employees: 'id, name', shifts: 'id, date, employeeId', punches: 'id, date, employeeId, in', timeoff: 'id, employeeId, from' })
    // v5: purchase orders, supplier credits owed, collection follow-ups, deliveries, stock counts
    this.version(5).stores({ pos: 'id, no, status, partyId, date', claims: 'id, status, partyId, billId', followups: 'id, partyId, at, kind', deliveries: 'id, voucherId, date, partyId', counts: 'id, date, status' })
  }
}

export const db = new BahiDB()

export const SYNC_TABLES: SyncTable[] = ['business', 'items', 'batches', 'parties', 'vouchers', 'users', 'audit', 'routes', 'orders', 'visits', 'employees', 'shifts', 'punches', 'timeoff', 'pos', 'claims', 'followups', 'deliveries', 'counts']

export async function getMeta<T>(key: string, fallback: T): Promise<T> {
  const row = await db.meta.get(key)
  return row ? (row.value as T) : fallback
}
export async function setMeta(key: string, value: unknown) {
  await db.meta.put({ key, value })
}

// A random id per install. Used to break LWW ties and to ignore our own echoes.
let cachedDevice = ''
export async function deviceId(): Promise<string> {
  if (cachedDevice) return cachedDevice
  let id = await getMeta<string>('deviceId', '')
  if (!id) {
    id = 'd_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    await setMeta('deviceId', id)
  }
  cachedDevice = id
  return id
}

export function uid(prefix = ''): string {
  // time-ordered, collision-safe across offline devices
  const t = Date.now().toString(36).padStart(9, '0')
  const r = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
  return prefix + t + r
}

// Mark a record as locally changed so the sync engine pushes it.
export async function touch(table: SyncTable, id: string) {
  await db.outbox.put({ key: table + ':' + id, table, id, at: Date.now() })
}

/** Stamp + save a synced record and queue it for sync. */
export async function saveRecord<T extends { id: string }>(table: SyncTable, rec: T): Promise<T> {
  const dev = await deviceId()
  const stamped = { ...rec, updatedAt: Date.now(), deviceId: dev }
  await (db[table] as unknown as Table<T, string>).put(stamped)
  await touch(table, rec.id)
  return stamped
}

/** Ask the browser not to evict our data under storage pressure. */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persisted && (await navigator.storage.persisted())) return true
    if (navigator.storage?.persist) return await navigator.storage.persist()
  } catch { /* ignore */ }
  return false
}
