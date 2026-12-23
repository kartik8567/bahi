import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, saveRecord, uid } from '../lib/db'
import { fmtDate, fmtExpiry, money, monthsToExpiry, packText, qty as fq, sym } from '../lib/format'
import { region } from '../lib/region'
import { INDUSTRIES } from '../lib/industry'
import { itemIsTaxable } from '../lib/ustax'
import { validGtin } from '../lib/us'
import { useBusiness, useItems, useStockByItem } from '../lib/hooks'
import { batchesFor, VT } from '../lib/post'
import type { Business, Item } from '../lib/types'
import { audit, can } from '../lib/auth'
import { Meter } from '../charts'
import { Empty, Field, Icon, Missing, Modal, PageHead, Stat, TaxRate, Tabs, go, numIn, toast } from '../ui'

type ItemEditorProps = { item?: Item; initialName?: string; onClose: (i?: Item) => void }
/** Waits for the shop settings first: the defaults (unit, batch tracking) depend on them and are only read once. */
export function ItemEditor(props: ItemEditorProps) {
  const biz = useBusiness()
  return biz ? <ItemEditorForm {...props} biz={biz} /> : null
}

function ItemEditorForm({ item, initialName = '', onClose, biz }: ItemEditorProps & { biz: Business }) {
  const units = INDUSTRIES[biz?.industry ?? 'general'].units
  const [it, setIt] = useState<Item>(() => item ? { ...item } : {
    id: uid('i'), updatedAt: 0, deviceId: '', name: initialName, sku: '', barcode: '', hsn: '', gstRate: region().indiaDocs ? INDUSTRIES[biz?.industry ?? 'general'].catalog[0]?.[3] ?? 18 : region().defaultRate, unit: units[0], company: '',
    category: '', mrp: 0, purchaseRate: 0, saleRate: 0, wholesaleRate: 0, reorderLevel: 0, rack: '', trackBatch: !!biz?.features.batches,
    packSize: 0, packUnit: INDUSTRIES[biz?.industry ?? 'general'].packUnit,
  })
  const set = (p: Partial<Item>) => setIt(x => ({ ...x, ...p }))
  const margin = it.purchaseRate && it.wholesaleRate ? Math.round(((it.wholesaleRate - it.purchaseRate) / it.purchaseRate) * 1000) / 10 : null
  const costs = can('see_costs') || !item
  const US = region().freeRate
  const taxable = itemIsTaxable(it)
  const gtinBad = US && /^\d{8}$|^\d{12,14}$/.test(it.barcode.trim()) && !validGtin(it.barcode)
  async function save() {
    if (!it.name.trim()) return toast('Item name is required', 'bad')
    if (US && it.service && it.trackBatch) it.trackBatch = false
    if (!can('items')) return toast('You are not allowed to add or edit items', 'bad')
    if (item && (item.wholesaleRate !== it.wholesaleRate || item.saleRate !== it.saleRate)) await audit('item.rates', it.name, `wholesale ${item.wholesaleRate} → ${it.wholesaleRate}, retail ${item.saleRate} → ${it.saleRate}`)
    const saved = await saveRecord('items', { ...it, name: it.name.trim(), saleRate: it.saleRate || it.mrp, wholesaleRate: it.wholesaleRate || it.saleRate || it.mrp })
    toast('Saved ' + saved.name)
    onClose(saved)
  }
  return (
    <Modal title={item ? 'Edit item' : 'New item'} onClose={() => onClose()} wide>
      <div className="form-grid" onKeyDown={e => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); void save() } }}>
        <Field label="Item name" span={2}><input autoFocus value={it.name} onChange={e => set({ name: e.target.value })} placeholder="e.g. Paracetamol 650 Tab (15s)" /></Field>
        <Field label="Company / brand"><input value={it.company} onChange={e => set({ company: e.target.value })} /></Field>
        <Field label="Unit"><input list="units" value={it.unit} onChange={e => set({ unit: e.target.value })} /><datalist id="units">{units.map(u => <option key={u}>{u}</option>)}</datalist></Field>
        {region().indiaDocs && <Field label="HSN code"><input value={it.hsn} inputMode="numeric" onChange={e => set({ hsn: e.target.value.replace(/\D/g, '') })} /></Field>}
        {!US && <Field label={region().taxName + ' %'}><TaxRate value={it.gstRate} onChange={n => set({ gstRate: n })} /></Field>}
        {US && <div className="field">
          <span className="lbl">Sales tax</span>
          <label className="check"><input type="checkbox" checked={taxable} onChange={e => set({ taxable: e.target.checked, gstRate: e.target.checked ? (it.gstRate || biz.taxRate || 0) : 0 })} /> Charge sales tax on this item</label>
          <span className="hint">{taxable ? `Uses your rate (${biz.taxRate ?? 0}%), or the customer's own rate. ` : 'No sales tax on this item. '}Which items are taxable differs by state: check yours.</span>
        </div>}
        <Field label="Barcode (UPC)" hint={gtinBad ? 'The last digit does not match: re-scan or retype' : undefined}><input value={it.barcode} onChange={e => set({ barcode: e.target.value })} placeholder="Scan here" aria-invalid={gtinBad || undefined} /></Field>
        <Field label="Rack / location"><input value={it.rack} onChange={e => set({ rack: e.target.value })} /></Field>
        {biz?.features.mrp && <Field label={`MRP (${sym()})`}><input type="number" step="any" value={it.mrp || ''} onChange={e => set({ mrp: numIn(e.target.value) })} /></Field>}
        {costs && <Field label={`Purchase rate (${sym()})`} hint={`Before ${US ? 'sales tax' : region().taxName}`}><input type="number" step="any" value={it.purchaseRate || ''} onChange={e => set({ purchaseRate: numIn(e.target.value) })} /></Field>}
        <Field label={`Wholesale rate (${sym()})`} hint={margin !== null && costs ? `Before ${US ? 'sales tax' : region().taxName} · ${margin}% margin` : `B2B, before ${US ? 'sales tax' : region().taxName}`}><input type="number" step="any" value={it.wholesaleRate || ''} onChange={e => set({ wholesaleRate: numIn(e.target.value) })} /></Field>
        <Field label={`Retail rate (${sym()})`} hint={US ? 'Counter sale, before sales tax' : `Counter sale, incl. ${region().taxName}`}><input type="number" step="any" value={it.saleRate || ''} onChange={e => set({ saleRate: numIn(e.target.value) })} /></Field>
        <Field label="Reorder level" hint="Alert when stock falls to this"><input type="number" value={it.reorderLevel || ''} onChange={e => set({ reorderLevel: numIn(e.target.value) })} /></Field>
        <Field label="Category"><input list="cats" value={it.category} onChange={e => set({ category: e.target.value })} /><datalist id="cats">{INDUSTRIES[biz?.industry ?? 'general'].categories.map(c => <option key={c}>{c}</option>)}</datalist></Field>
        <Field label={`Units in one ${it.packUnit || 'pack'}`} hint={it.packSize && it.packSize > 1 ? `Sell by the ${it.packUnit || 'pack'} or loose ${it.unit}. Stock shows both.` : 'Leave empty if you only sell loose'}><input type="number" min="0" value={it.packSize || ''} onChange={e => set({ packSize: numIn(e.target.value) })} placeholder="e.g. 24" /></Field>
        <Field label="Pack is called"><input list="packs" value={it.packUnit ?? ''} onChange={e => set({ packUnit: e.target.value })} /><datalist id="packs">{['case', 'carton', 'box', 'dozen', 'crate', 'bundle', 'bag'].map(u => <option key={u}>{u}</option>)}</datalist></Field>
        {US && <label className="check span2"><input type="checkbox" checked={!!it.service} onChange={e => set({ service: e.target.checked, trackBatch: e.target.checked ? false : !!biz?.features.batches })} /> This is a service or fee (delivery, labor, restocking): no stock is counted</label>}
        {biz?.features.batches && !it.service && <label className="check span2"><input type="checkbox" checked={it.trackBatch} onChange={e => set({ trackBatch: e.target.checked })} /> Track batch{biz.features.expiry ? ' & expiry' : ''} for this item</label>}
      </div>
      <div className="modal-foot">
        <button className="btn" onClick={() => onClose()}>Cancel</button>
        <button className="btn primary" onClick={save}>Save item</button>
      </div>
    </Modal>
  )
}

type Filter = 'all' | 'low' | 'expiry' | 'out'

export function ItemsPage() {
  const items = useItems()
  const stock = useStockByItem()
  const biz = useBusiness()
  const [tab, setTab] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Item | 'new' | null>(null)
  const expiring = useLiveQuery(async () => {
    const soon = new Set<string>()
    const rows = await db.stock.filter(s => s.qty > 0).toArray()
    for (const r of rows) {
      if (r.batchKey === r.itemId) continue
      const b = await db.batches.get(r.batchKey)
      if (b?.expiry && monthsToExpiry(b.expiry) <= 3) soon.add(r.itemId)
    }
    return soon
  }, []) ?? new Set<string>()
  const value = items.reduce((a, i) => a + Math.max(0, stock.get(i.id) ?? 0) * i.purchaseRate, 0)
  const low = items.filter(i => !i.service && (stock.get(i.id) ?? 0) > 0 && (stock.get(i.id) ?? 0) <= i.reorderLevel)
  const out = items.filter(i => !i.service && (stock.get(i.id) ?? 0) <= 0)
  const list = items.filter(i => {
    const s = stock.get(i.id) ?? 0
    if (tab === 'low' && (i.service || !(s > 0 && s <= i.reorderLevel))) return false
    if (tab === 'out' && (i.service || s > 0)) return false
    if (tab === 'expiry' && !expiring.has(i.id)) return false
    return !q || `${i.name} ${i.company} ${i.barcode} ${i.hsn}`.toLowerCase().includes(q.toLowerCase())
  })
  return (
    <div>
      <PageHead title="Stock" sub="Items, batches and what needs reordering"
        actions={<>
          {can('buy') && <button className="btn" onClick={() => go('new/purchase')}>Purchase entry</button>}
          {can('stock_adjust') && <button className="btn" onClick={() => go('new/adjust')}>Adjust stock</button>}
          {can('items') && <button className="btn primary" onClick={() => setEditing('new')}><Icon name="plus" /> New item</button>}
        </>} />
      <div className="stats">
        {can('see_costs') ? <Stat label="Stock value (cost)" value={money(value)} sub={`${items.length} items`} /> : <Stat label="Items" value={items.length} />}
        <Stat label="Low stock" value={low.length} tone={low.length ? 'warn' : 'good'} onClick={() => setTab('low')} />
        <Stat label="Out of stock" value={out.length} tone={out.length ? 'bad' : 'good'} onClick={() => setTab('out')} />
        {biz?.features.expiry && <Stat label="Expiring ≤ 3 months" value={expiring.size} tone={expiring.size ? 'bad' : 'good'} onClick={() => setTab('expiry')} />}
      </div>
      <div className="toolbar">
        <Tabs value={tab} onChange={setTab} tabs={[['all', 'All'], ['low', 'Low stock'], ['out', 'Out of stock'], ...(biz?.features.expiry ? [['expiry', 'Near expiry'] as [Filter, string]] : [])]} />
        <input className="search" placeholder={region().freeRate ? 'Search name, brand, UPC or SKU' : 'Search name, company, barcode, HSN'} value={q} onChange={e => setQ(e.target.value)} />
      </div>
      {list.length === 0 ? <Empty title={items.length ? 'Nothing matches' : 'No items yet'}>
        {!items.length && <p>Add items one by one, or import your Excel sheet from <a href="#/settings">Settings → Import</a>.</p>}
      </Empty> : (
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Item</th><th className="l hide-sm">Company</th>{biz?.features.mrp && <th className="r hide-sm">MRP</th>}
            <th className="r hide-sm">Wholesale</th><th className="r">Stock</th>{can('see_costs') && <th className="r hide-sm">Value</th>}</tr></thead>
          <tbody>{list.map(i => {
            const s = stock.get(i.id) ?? 0
            return (
              <tr key={i.id} className="click" onClick={() => go('item/' + i.id)}>
                <td className="l"><b>{i.name}</b>{expiring.has(i.id) && <span className="tag bad ux">expiry</span>}<div className="muted small">{region().freeRate ? [i.service ? 'Service' : itemIsTaxable(i) ? 'Taxable' : 'Not taxed', i.rack].filter(Boolean).join(' · ') : <>{i.hsn && 'HSN ' + i.hsn} · GST {i.gstRate}%{i.rack ? ' · ' + i.rack : ''}</>}</div></td>
                <td className="l hide-sm">{i.company}</td>{biz?.features.mrp && <td className="r num hide-sm">{i.mrp ? i.mrp.toFixed(2) : ''}</td>}
                <td className="r num hide-sm">{i.wholesaleRate.toFixed(2)}</td>
                <td className={'r num ' + (i.service ? 'muted' : s <= 0 ? 'bad-t' : s <= i.reorderLevel ? 'warn-t' : '')}>{i.service ? <small className="muted">Service</small> : <><b>{fq(s)}</b> <small className="muted">{i.unit}</small>{packText(s, i) && <small className="pack-t">{packText(s, i)}</small>}{i.reorderLevel > 0 && <Meter value={s} max={i.reorderLevel * 3} tone={s <= 0 ? 'bad' : s <= i.reorderLevel ? 'warn' : 'good'} label={'Stock against reorder level ' + i.reorderLevel} />}</>}</td>
                {can('see_costs') && <td className="r num hide-sm">{money(Math.max(0, s) * i.purchaseRate)}</td>}
              </tr>
            )
          })}</tbody>
        </table></div>
      )}
      {editing && <ItemEditor item={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

export function ItemDetail({ id }: { id: string }) {
  const found = useLiveQuery(async () => (await db.items.get(id)) ?? null, [id])
  const item = found ?? undefined
  const biz = useBusiness()
  const batches = useLiveQuery(async () => item ? batchesFor(item) : [], [item]) ?? []
  const moves = useLiveQuery(() => db.moves.where('itemId').equals(id).reverse().sortBy('date'), [id]) ?? []
  const parties = useLiveQuery(() => db.parties.toArray(), []) ?? []
  const vouchers = useLiveQuery(() => db.vouchers.bulkGet([...new Set(moves.map(m => m.voucherId))]), [moves]) ?? []
  const [editing, setEditing] = useState(false)
  if (found === null) return <Missing what="item" />
  if (!item) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>
  const total = batches.reduce((a, b) => a + b.qty, 0)
  const soldQty = moves.filter(m => m.type === 'sale').reduce((a, m) => a - m.qty, 0)
  return (
    <div>
      <PageHead title={item.name} back="stock" sub={`${item.company}${item.hsn ? ' · HSN ' + item.hsn : ''} · ${region().taxName} ${item.gstRate}%`}
        actions={can('items') && <button className="btn" onClick={() => setEditing(true)}><Icon name="edit" /> Edit item</button>} />
      <div className="stats">
        <Stat label="In stock" value={`${fq(total)} ${item.unit}`} tone={total <= 0 ? 'bad' : total <= item.reorderLevel ? 'warn' : 'good'} sub={`Reorder at ${item.reorderLevel}`} />
        <Stat label="Rates" value={money(item.wholesaleRate)} sub={(can('see_costs') ? `Buy ${money(item.purchaseRate)} · ` : '') + `Retail ${money(item.saleRate)}`} />
        <Stat label="Sold (all time)" value={`${fq(soldQty)} ${item.unit}`} />
      </div>
      {item.trackBatch && (
        <>
          <h3 className="sec">Batches {biz?.features.expiry && <small className="muted">· first expiry is sold first</small>}</h3>
          {batches.length === 0 ? <Empty title="No batches yet. They're created when you enter a purchase." /> : (
            <div className="card table-wrap"><table className="list">
              <thead><tr><th className="l">Batch</th>{biz?.features.expiry && <th className="l">Expiry</th>}<th className="r">MRP</th>{can('see_costs') && <th className="r">Cost</th>}<th className="r">Qty</th></tr></thead>
              <tbody>{batches.map(b => {
                const m = monthsToExpiry(b.expiry)
                return (
                  <tr key={b.key} className={b.qty === 0 ? 'dim' : ''}>
                    <td className="l mono">{b.batchNo}</td>
                    {biz?.features.expiry && <td className={'l ' + (m < 0 ? 'bad-t' : m <= 3 ? 'warn-t' : '')}>{fmtExpiry(b.expiry)}{m < 0 ? ' · expired' : m <= 3 ? ` · ${m} mo left` : ''}</td>}
                    <td className="r num">{b.mrp?.toFixed(2)}</td>{can('see_costs') && <td className="r num">{b.cost?.toFixed(2)}</td>}<td className="r num"><b>{fq(b.qty)}</b></td>
                  </tr>
                )
              })}</tbody>
            </table></div>
          )}
        </>
      )}
      <h3 className="sec">Movement</h3>
      {moves.length === 0 ? <Empty title="No movement yet" /> : (
        <div className="card table-wrap"><table className="list">
          <thead><tr><th className="l">Date</th><th className="l">Document</th><th className="l">Party</th><th className="r">Rate</th><th className="r">In / out</th></tr></thead>
          <tbody>{moves.slice(0, 300).map(m => {
            const v = vouchers.find(x => x?.id === m.voucherId)
            return (
              <tr key={m.id} className="click" onClick={() => go('voucher/' + m.voucherId)}>
                <td className="l">{fmtDate(m.date)}</td><td className="l"><span className={'tag t-' + m.type}>{VT[m.type].label}</span> <span className="mono">{v?.no}</span></td>
                <td className="l">{parties.find(p => p.id === m.partyId)?.name ?? v?.partyName ?? ''}</td>
                <td className="r num">{(m.qty > 0 && !can('see_costs')) ? '' : m.rate.toFixed(2)}</td><td className={'r num ' + (m.qty < 0 ? 'bad-t' : 'good-t')}>{m.qty > 0 ? '+' : ''}{fq(m.qty)}</td>
              </tr>
            )
          })}</tbody>
        </table></div>
      )}
      {editing && <ItemEditor item={item} onClose={() => setEditing(false)} />}
    </div>
  )
}
