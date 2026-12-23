// Sync server checks. Run with the server up:  node server/sync-test.mjs [url]
// Creates a throwaway shop ("sync-test") on the server and exercises two simulated devices against it.
const url = process.argv[2] || 'http://localhost:8787'
let failed = 0, passed = 0
const ok = (name, cond, info) => { if (cond) passed++; else { failed++; console.log('FAIL', name, info === undefined ? '' : JSON.stringify(info)) } }

const reg = await fetch(url + '/api/shops', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'sync-test' }) }).then(r => r.json())
const H = { 'content-type': 'application/json', 'x-shop': reg.shopId, 'x-key': reg.key }
const post = (body, headers = H) => fetch(url + '/api/sync', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) })
const sync = async (deviceId, changes = [], since = 0) => (await post({ deviceId, since, changes })).json()
const pullAll = async () => { let cur = 0, all = []; for (;;) { const r = await sync('puller', [], cur); all.push(...r.changes); cur = r.cursor; if (!r.more) return all } }
const ch = (table, id, updatedAt, deviceId, data = {}) => ({ table, id, updatedAt, deviceId, data: { id, updatedAt, deviceId, ...data } })

// 1. access control
ok('no credentials -> 401', (await post({ changes: [] }, { 'content-type': 'application/json' })).status === 401)
ok('wrong key -> 401', (await post({ changes: [] }, { ...H, 'x-key': 'nope' })).status === 401)
ok('wrong shop -> 401', (await post({ changes: [] }, { ...H, 'x-shop': 'shop_000' })).status === 401)

// 2. every table syncs between devices
const TABLES = ['business', 'items', 'batches', 'parties', 'vouchers', 'users', 'audit', 'routes', 'orders', 'visits', 'employees', 'shifts', 'punches', 'timeoff', 'pos', 'claims', 'followups', 'deliveries', 'counts']
const seed = TABLES.map((t, i) => ch(t, t + '1', 1000 + i, 'dA', { name: t }))
const a = await sync('dA', seed)
ok('all 19 tables applied', a.applied === TABLES.length, a.applied)
const b = await pullAll()
ok('device B sees all 19 tables', TABLES.every(t => b.some(c => c.table === t && c.data.name === t)), b.map(c => c.table))

// 3. unknown tables are ignored, not stored
const u = await sync('dA', [ch('secrets', 's1', 5000, 'dA')])
ok('unknown table ignored', u.applied === 0)

// 4. conflicts: last writer wins, ties broken by device id, stale writes dropped
await sync('dA', [ch('vouchers', 'v9', 2000, 'dA', { total: 100 })])
ok('newer edit wins', (await sync('dB', [ch('vouchers', 'v9', 3000, 'dB', { total: 200 })])).applied === 1)
ok('older edit loses', (await sync('dA', [ch('vouchers', 'v9', 2500, 'dA', { total: 150 })])).applied === 0)
ok('tie goes to higher device id', (await sync('dC', [ch('vouchers', 'v9', 3000, 'dC', { total: 300 })])).applied === 1)
ok('tie goes to higher device id (reverse)', (await sync('dA', [ch('vouchers', 'v9', 3000, 'dA', { total: 111 })])).applied === 0)
const v9 = (await pullAll()).filter(c => c.id === 'v9')
ok('exactly one copy of the record, latest value', v9.length === 1 && v9[0].data.total === 300, v9)
ok('re-sending the same change is a no-op', (await sync('dC', [ch('vouchers', 'v9', 3000, 'dC', { total: 300 })])).applied === 0)

// 5. soft delete travels like any edit
await sync('dA', [ch('items', 'i9', 4000, 'dA', { name: 'x' })])
await sync('dB', [ch('items', 'i9', 4100, 'dB', { name: 'x', deleted: true })])
ok('delete propagates', (await pullAll()).find(c => c.id === 'i9').data.deleted === true)

// 6. the activity log is append-only
await sync('dA', [ch('audit', 'a9', 6000, 'dA', { action: 'bill.cancel' })])
ok('audit row cannot be rewritten', (await sync('dB', [ch('audit', 'a9', 9999, 'dB', { action: 'nothing happened' })])).applied === 0)
ok('audit row unchanged', (await pullAll()).find(c => c.id === 'a9').data.action === 'bill.cancel')

// 7. bad input must not block good changes in the same batch (otherwise one bad record stops a shop syncing for good)
const poison = [null, 5, 'x', { table: 'items' }, { table: 'items', id: 'p1' }, { table: 'items', id: 'p2', updatedAt: 'soon', data: {} },
  { table: 'items', id: 'p3', updatedAt: 7000, deviceId: 'dA' }, ch('items', 'good1', 7000, 'dA', { name: 'survivor' })]
const pr = await post({ deviceId: 'dA', since: 0, changes: poison })
ok('batch with bad entries is not rejected', pr.status === 200, pr.status)
const prj = pr.status === 200 ? await pr.json() : {}
ok('the valid change in that batch was kept', (await pullAll()).some(c => c.id === 'good1'))
ok('bad entries were not stored', !(await pullAll()).some(c => ['p1', 'p2', 'p3'].includes(c.id)))

// 8. malformed requests
ok('invalid JSON -> 400 not a crash', (await post('{not json')).status === 400)
ok('changes not an array -> still answers', (await post({ changes: 'lots' })).status === 200)
ok('negative / text cursor tolerated', (await post({ since: 'abc', changes: [] })).status === 200)

// 9. paging and ordering with many records
const many = Array.from({ length: 1500 }, (_, i) => ch('items', 'bulk' + i, 10000 + i, 'dA', { n: i }))
for (let i = 0; i < many.length; i += 500) await sync('dA', many.slice(i, i + 500))
const all = await pullAll()
ok('1500 records all arrive across pages', all.filter(c => c.id.startsWith('bulk')).length === 1500)
let seqOk = true, last = -1
{ let cur = 0; for (;;) { const r = await sync('p', [], cur); if (r.cursor < last) seqOk = false; last = r.cursor; cur = r.cursor; if (!r.more) break } }
ok('cursor only moves forward', seqOk)

// 10. a device that edits offline and syncs later still converges
const dB = await sync('dB', [], 0)
await sync('dA', [ch('parties', 'pp', 20000, 'dA', { name: 'A edit' })])
await sync('dB', [ch('parties', 'pp', 20005, 'dB', { name: 'B edit (later)' })])
ok('both devices converge on the later edit', (await pullAll()).find(c => c.id === 'pp').data.name === 'B edit (later)')

ok('server still healthy', (await fetch(url + '/api/health').then(r => r.json())).ok === true)
console.log(failed ? `${failed} FAILED, ${passed} passed` : `sync: all ${passed} checks passed`)
process.exit(failed ? 1 : 0)
