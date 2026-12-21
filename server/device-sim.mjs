// Simulates a second device (bill series "B") against the sync server.
// Usage: node server/device-sim.mjs <url> <shopId> <key>
// Pulls the whole shop, then records a ₹5,000 receipt from the first customer and pushes it.
const [url, shop, key] = process.argv.slice(2)
const headers = { 'content-type': 'application/json', 'x-shop': shop, 'x-key': key }
const call = body => fetch(url + '/api/sync', { method: 'POST', headers, body: JSON.stringify(body) }).then(r => r.json())

let cursor = 0, all = []
for (;;) {
  const r = await call({ deviceId: 'd_simB', since: cursor, changes: [] })
  all.push(...r.changes); cursor = r.cursor
  if (!r.more) break
}
const count = t => all.filter(c => c.table === t).length
console.log('Device B pulled:', ['business', 'items', 'batches', 'parties', 'vouchers'].map(t => `${t}=${count(t)}`).join(' '))

const party = all.find(c => c.table === 'parties' && c.data.name === 'City Care Pharmacy').data
const now = Date.now()
const v = {
  id: 'vsimB' + now.toString(36), updatedAt: now, deviceId: 'd_simB', type: 'receipt', no: 'RCT-B/2627/0001',
  date: new Date().toISOString().slice(0, 10), partyId: party.id, partyName: party.name, partyGstin: party.gstin, channel: 'b2b',
  interState: false, placeOfSupply: party.stateCode, taxInclusive: false, lines: [],
  totals: { gross: 0, discount: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, roundOff: 0, total: 0 },
  paid: 0, mode: 'upi', ref: 'UPI from counter B', chequeDate: '', category: '', amount: 5000, notes: 'Collected on device B', status: 'final',
}
const r = await call({ deviceId: 'd_simB', since: cursor, changes: [{ table: 'vouchers', id: v.id, updatedAt: v.updatedAt, deviceId: v.deviceId, data: v }] })
console.log('Device B pushed receipt', v.no, '-> applied:', r.applied)
