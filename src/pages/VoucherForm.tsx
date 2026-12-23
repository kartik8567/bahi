import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { fmtDate, fmtExpiry, money, monthsToExpiry, qty as fq, r2, today, packText } from '../lib/format'
import { calcLine, calcTotals } from '../lib/gst'
import { useBalances, useBusiness, useItems, useParties, useStockByItem } from '../lib/hooks'
import { batchesFor, lastRate, newVoucher, openBills, peekNumber, saveVoucher, VT, type BatchStock } from '../lib/post'
import { printVoucher } from '../lib/print'
import { actor, audit, can } from '../lib/auth'
import { linesFromOrder, markBilled } from '../lib/orders'
import type { Entry, Item, Line, Party, Voucher, VoucherType } from '../lib/types'
import { ExpiryInput, Icon, Missing, PageHead, Picker, TaxRate, go, numIn, query, toast } from '../ui'
import { payModes, region, taxRows } from '../lib/region'
import { CERT_TEXT, baseRate, certStatus, earlyPayText, exemptSnapshot, termsText } from '../lib/ustax'
import { PartyEditor } from './Parties'
import { ItemEditor } from './Items'
import { RESTOCK_KEY } from './Buying'
import { account, holdState } from '../lib/collect'

const OUTWARD: VoucherType[] = ['sale', 'purchase_return']

export default function VoucherForm({ type, editId }: { type: VoucherType; editId?: string }) {
  const biz = useBusiness()
  const items = useItems()
  const parties = useParties()
  const stockByItem = useStockByItem()
  const balances = useBalances()
  const [v, setV] = useState<Voucher | null>(null)
  const [nextNo, setNextNo] = useState('')
  const [batchMap, setBatchMap] = useState<Record<string, BatchStock[]>>({})
  const [newParty, setNewParty] = useState<string | null>(null)
  const [newItem, setNewItem] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [missing, setMissing] = useState(false)
  const shortAck = useRef('') // the stock shortage the user has already seen and accepted
  const itemInput = useRef<HTMLInputElement>(null)
  const qtyRefs = useRef<Record<number, HTMLInputElement | null>>({})
  const [focusLine, setFocusLine] = useState<number | null>(null)
  const origLines = useRef<Line[]>([])
  const [fromRestock, setFromRestock] = useState(0)
  const [fromOrder, setFromOrder] = useState<{ id: string; no: string; by: string; short: string[] } | null>(null)

  const vt = v?.type ?? type
  const isSaleSide = vt === 'sale' || vt === 'sale_return'
  const isPurchaseSide = vt === 'purchase' || vt === 'purchase_return'
  const features = biz?.features

  // load / reset
  useEffect(() => {
    let live = true
    ;(async () => {
      const base = editId ? await db.vouchers.get(editId) : await newVoucher(type)
      if (!live) return
      if (!base) { setMissing(true); return }
      origLines.current = editId && base.status === 'final' ? base.lines : []
      if (!editId && type === 'sale') { base.channel = 'b2b'; base.taxInclusive = false }
      const pre = !editId && query('party') ? await db.parties.get(query('party')) : undefined
      const b = await db.business.get('biz')
      if (pre && b) Object.assign(base, { partyId: pre.id, partyName: pre.name, partyGstin: pre.gstin,
        interState: !!pre.stateCode && pre.stateCode !== b.stateCode, placeOfSupply: pre.stateCode || b.stateCode,
        // a customer chosen from their own page buys on the same tax terms as one picked on this form
        ...(type === 'sale' || type === 'sale_return' ? { taxExempt: !!pre.taxExempt, ...(region().freeRate ? { shipTo: pre.shipTo || '', exempt: pre.taxExempt ? exemptSnapshot(pre) : undefined } : {}) } : {}) })
      if (!pre && b) base.placeOfSupply = base.placeOfSupply || b.stateCode
      const src = !editId && query('copy') ? await db.vouchers.get(query('copy')) : undefined
      if (src) Object.assign(base, { partyId: src.partyId, partyName: src.partyName, partyGstin: src.partyGstin, channel: src.channel,
        interState: src.interState, placeOfSupply: src.placeOfSupply, taxInclusive: src.taxInclusive, lines: structuredClone(src.lines), totals: src.totals })
      // turning a field order into an invoice
      const ord = !editId && type === 'sale' && query('order') ? await db.orders.get(query('order')) : undefined
      if (ord && ord.status === 'open' && b) {
        const p = await db.parties.get(ord.partyId)
        if (p) Object.assign(base, { partyId: p.id, partyName: p.name, partyGstin: p.gstin, interState: !!p.stateCode && p.stateCode !== b.stateCode,
          placeOfSupply: p.stateCode || b.stateCode, channel: 'b2b', taxInclusive: false, taxExempt: !!p.taxExempt,
          ...(region().freeRate ? { shipTo: p.shipTo || '', exempt: p.taxExempt ? exemptSnapshot(p) : undefined } : {}) })
        const { lines, short } = await linesFromOrder(ord)
        base.lines = lines
        base.totals = calcTotals(lines, base.interState)
        if (ord.notes) base.notes = ord.notes
        if (live) setFromOrder({ id: ord.id, no: ord.no, by: ord.salesmanName, short })
      }
      // from the restock planner: the items to order, with the quantities worked out there
      if (!editId && type === 'purchase' && query('restock') && b) {
        try {
          const plan = JSON.parse(sessionStorage.getItem(RESTOCK_KEY) || 'null') as { partyId: string; lines: { itemId: string; qty: number }[] } | null
          sessionStorage.removeItem(RESTOCK_KEY)
          const sup = plan?.partyId ? await db.parties.get(plan.partyId) : undefined
          if (sup) Object.assign(base, { partyId: sup.id, partyName: sup.name, partyGstin: sup.gstin, interState: !!sup.stateCode && sup.stateCode !== b.stateCode, placeOfSupply: sup.stateCode || b.stateCode })
          const lines: Line[] = []
          for (const r of plan?.lines ?? []) {
            const it = await db.items.get(r.itemId)
            if (!it || it.deleted) continue
            const rate = (sup && (await lastRate(it.id, sup.id, 'purchase'))) || it.purchaseRate
            lines.push(calcLine({ itemId: it.id, name: it.name, hsn: it.hsn, unit: it.unit, batchId: '', batchNo: '', expiry: '', mrp: it.mrp, qty: r.qty, free: 0, rate, discPct: 0, gstRate: region().freeRate ? 0 : it.gstRate, taxable: 0, tax: 0, amount: 0 }, base.taxInclusive))
          }
          base.lines = lines
          base.totals = calcTotals(lines, base.interState)
          if (lines.length) base.notes = ''
          if (live) setFromRestock(lines.length)
        } catch { /* a bad draft is just ignored */ }
      }
      setV(structuredClone(base))
      const map: Record<string, BatchStock[]> = {}
      for (const l of base.lines) { const it = await db.items.get(l.itemId); if (it) map[it.id] = await batchesFor(it) }
      if (live) setBatchMap(map)
    })()
    return () => { live = false }
  }, [type, editId])

  useEffect(() => { if (v && !v.no) peekNumber(v.type, v.date).then(setNextNo) }, [v?.type, v?.date, v?.no])
  useEffect(() => {
    if (focusLine !== null) { qtyRefs.current[focusLine]?.focus(); qtyRefs.current[focusLine]?.select(); setFocusLine(null) }
  })

  const party = useMemo(() => parties.find(p => p.id === v?.partyId), [parties, v?.partyId])
  const partyEntries = useLiveQuery(() => v?.partyId ? db.entries.where('partyId').equals(v.partyId).toArray() : Promise.resolve([] as Entry[]), [v?.partyId]) ?? []
  const partyBills = useLiveQuery(async () => {
    if (!v?.partyId || (vt !== 'sale' && vt !== 'purchase')) return [] as Voucher[]
    const all = await db.vouchers.where('partyId').equals(v.partyId).toArray()
    return all.filter(x => x.type === vt && x.status === 'final' && !x.deleted && x.id !== editId).sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt).slice(0, 12)
  }, [v?.partyId, vt, editId]) ?? []
  const overdue = party ? openBills(partyEntries, party.creditDays).bills.filter(b => b.overdueDays > 0 && b.open > 0) : []

  const recalc = useCallback((draft: Voucher): Voucher => {
    const lines = draft.lines.map(l => calcLine(draft.taxExempt ? { ...l, gstRate: 0 } : l, draft.taxInclusive))
    return { ...draft, lines, totals: calcTotals(lines, draft.interState) }
  }, [])
  const update = (patch: Partial<Voucher>) => setV(cur => cur ? recalc({ ...cur, ...patch }) : cur)
  const updateLine = (i: number, patch: Partial<Line>) =>
    setV(cur => cur ? recalc({ ...cur, lines: cur.lines.map((l, j) => j === i ? { ...l, ...patch } : l) }) : cur)

  // Ctrl+S / Ctrl+P work anywhere on the page, even when nothing in the form has focus
  const saveRef = useRef<(andPrint: boolean) => Promise<unknown>>(async () => {})
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return
      const key = e.key.toLowerCase()
      if (key === 's' || key === 'p') { e.preventDefault(); void saveRef.current(key === 'p') }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])

  if (missing) return <Missing what="bill" />
  if (!v || !biz) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>
  if (editId && v.einv?.irn && v.einv.status === 'active') return (
    <div>
      <PageHead title={`${VT[v.type].label} ${v.no}`} back={'voucher/' + editId} />
      <div className="banner bad">This bill has an IRN, so it cannot be edited. Issue a credit or debit note for the difference, or cancel the IRN on the IRP within 24 hours and make a new bill.</div>
    </div>
  )

  const partyChoices = parties.filter(p => isSaleSide ? p.type !== 'supplier' : isPurchaseSide ? p.type !== 'customer' : true)

  function pickParty(p: Party) {
    const inter = !!p.stateCode && p.stateCode !== biz!.stateCode
    const wasExempt = !!v!.taxExempt
    update({ partyId: p.id, partyName: p.name, partyGstin: p.gstin, interState: inter, placeOfSupply: p.stateCode || biz!.stateCode, taxExempt: !!p.taxExempt,
      channel: vt === 'sale' && !p.gstin && v!.channel === 'b2c' ? 'b2c' : v!.channel,
      ...(region().freeRate ? { shipTo: p.shipTo || '', exempt: p.taxExempt ? exemptSnapshot(p) : undefined } : {}) })
    if (region().freeRate) { if (isSaleSide) void retax(p) }
    else if (wasExempt && !p.taxExempt) void restoreRates()
    setTimeout(() => itemInput.current?.focus(), 0)
  }
  function clearParty() {
    const wasExempt = !!v!.taxExempt
    update({ partyId: '', partyName: '', partyGstin: '', interState: false, placeOfSupply: biz!.stateCode, taxExempt: false, ...(region().freeRate ? { shipTo: '', exempt: undefined } : {}) })
    if (region().freeRate) void retax(undefined)
    else if (wasExempt) void restoreRates()
  }
  /** US: put every line on the tax rate that fits this customer's delivery address (or the shop's default), and 0 for a non-taxable item. */
  async function retax(p: Party | undefined) {
    const ids = [...new Set(v!.lines.map(l => l.itemId))]
    if (!ids.length) return
    const found = await db.items.bulkGet(ids)
    const byId = new Map(ids.map((id, i) => [id, found[i]]))
    setV(cur => cur ? recalc({ ...cur, lines: cur.lines.map(l => {
      const it = byId.get(l.itemId)
      if (!it) return l
      const r = baseRate(it, p, biz)
      return { ...l, gstRate: cur.taxExempt ? 0 : r, listRate: r }
    }) }) : cur)
  }
  /** After a tax-exempt customer is replaced, put each line back to its item's own tax rate. */
  async function restoreRates() {
    const ids = [...new Set(v!.lines.map(l => l.itemId))]
    const found = await db.items.bulkGet(ids)
    const rate = new Map(ids.map((id, i) => [id, found[i]?.gstRate]))
    setV(cur => cur ? recalc({ ...cur, lines: cur.lines.map(l => ({ ...l, gstRate: rate.get(l.itemId) ?? l.gstRate })) }) : cur)
  }

  async function addItem(it: Item) {
    // same item already on the bill (not a purchase, where each batch is its own line): jump to it
    const batches = await batchesFor(it)
    const used = new Set(v!.lines.filter(l => l.itemId === it.id).map(l => l.batchId))
    const existing = vt !== 'purchase' ? v!.lines.findIndex(l => l.itemId === it.id) : -1
    const otherBatch = it.trackBatch && batches.some(b => b.qty > 0 && !used.has(b.batchId))
    if (existing >= 0 && !otherBatch) { toast(`${it.name} is already on this bill. Change its quantity.`); setFocusLine(existing); return }
    setBatchMap(m => ({ ...m, [it.id]: batches }))
    const { line } = await buildLine(it, v!.lines, batches)
    setV(cur => {
      if (!cur) return cur
      setFocusLine(cur.lines.length)
      return recalc({ ...cur, lines: [...cur.lines, line] })
    })
  }

  /** One new bill line for an item: the party's last rate, and the earliest-expiring batch that has stock. */
  async function buildLine(it: Item, cur: Line[], preBatches?: BatchStock[]): Promise<{ line: Line; batches: BatchStock[] }> {
    const batches = preBatches ?? await batchesFor(it)
    const used = new Set(cur.filter(l => l.itemId === it.id).map(l => l.batchId))
    let rate = vt === 'purchase' || vt === 'purchase_return' || vt === 'adjust' ? it.purchaseRate
      : v!.channel === 'b2c' ? it.saleRate : (party?.priceTier === 'retail' ? it.saleRate : it.wholesaleRate)
    if (v!.partyId && vt !== 'adjust') {
      const last = await lastRate(it.id, v!.partyId, vt === 'sale_return' ? 'sale' : vt === 'purchase_return' ? 'purchase' : vt)
      if (last) rate = last
      // a price agreed with this customer wins over the last price they paid
      const agreed = isSaleSide ? party?.prices?.[it.id] : undefined
      if (agreed) rate = agreed
    }
    // FEFO: earliest-expiring batch that has stock and isn't expired
    let b: BatchStock | undefined
    if (it.trackBatch && vt !== 'purchase') {
      const free = batches.filter(x => !used.has(x.batchId))
      b = free.find(x => x.qty > 0 && monthsToExpiry(x.expiry) >= 0) ?? free.find(x => x.qty > 0) ?? batches[0]
    }
    // goods bought for resale carry no US sales tax (the rate can still be typed on the line if a supplier charged it)
    const lineRate = region().freeRate ? (isSaleSide ? baseRate(it, party, biz) : 0) : it.gstRate
    const line: Line = {
      itemId: it.id, name: it.name, hsn: it.hsn, unit: it.unit, batchId: b?.batchId ?? '', batchNo: b?.batchNo ?? '',
      expiry: b?.expiry ?? '', mrp: b?.mrp || it.mrp, qty: 1, free: 0, rate, discPct: 0, gstRate: v!.taxExempt ? 0 : lineRate, taxable: 0, tax: 0, amount: 0,
      ...(region().freeRate ? { listRate: lineRate } : {}), ...(it.service ? { svc: true } : {}),
    }
    return { line, batches }
  }

  /** Same items and quantities as this party's last bill, at today's batches. */
  async function repeatLast() {
    const last = partyBills[0]
    if (!last) return
    const lines: Line[] = [...v!.lines]
    const map: Record<string, BatchStock[]> = {}
    let skipped = 0
    for (const l of last.lines) {
      const it = items.find(x => x.id === l.itemId)
      if (!it) { skipped++; continue }
      const { line, batches } = await buildLine(it, lines)
      lines.push({ ...line, qty: l.qty, free: l.free, discPct: l.discPct })
      map[it.id] = batches
    }
    setBatchMap(m => ({ ...m, ...map }))
    setV(cur => cur ? recalc({ ...cur, lines }) : cur)
    toast(`Copied ${last.no}${skipped ? ` (${skipped} item${skipped > 1 ? 's' : ''} no longer exist)` : ''}. Check quantities.`)
  }

  function chooseBatch(i: number, key: string) {
    const l = v!.lines[i]
    const b = batchMap[l.itemId]?.find(x => x.key === key)
    if (b) updateLine(i, { batchId: b.batchId, batchNo: b.batchNo, expiry: b.expiry, mrp: b.mrp || l.mrp })
  }

  function lineWarning(l: Line): string {
    if (l.svc || !OUTWARD.includes(vt) || !l.itemId) return ''
    const it = items.find(x => x.id === l.itemId)
    const avail = it?.trackBatch
      ? batchMap[l.itemId]?.find(b => b.batchId === l.batchId)?.qty ?? 0
      : stockByItem.get(l.itemId) ?? 0
    // when editing, stock already excludes this bill's own quantity, so add it back
    const already = origLines.current.filter(x => x.batchId === l.batchId && x.itemId === l.itemId).reduce((a, x) => a + x.qty + x.free, 0)
    const need = l.qty + l.free
    const m = monthsToExpiry(l.expiry)
    if (l.expiry && m < 0) return 'Expired batch'
    if (need > avail + already) return `Only ${fq(avail + already)} in stock`
    if (vt === 'sale' && it && can('see_costs')) {
      const cost = batchMap[l.itemId]?.find(b => b.batchId === l.batchId)?.cost || it.purchaseRate
      const net = (l.rate * (1 - (l.discPct || 0) / 100)) / (v!.taxInclusive ? 1 + l.gstRate / 100 : 1)
      if (cost > 0 && l.rate > 0 && net < cost - 0.005) return `Below your cost of ${money(cost)}`
    }
    if (l.expiry && m <= 3) return `Expires ${fmtExpiry(l.expiry)}`
    return ''
  }

  // quick re-ordering: what this party usually buys, and a one-tap copy of their last bill
  const usual = (() => {
    const count = new Map<string, number>()
    for (const b of partyBills) for (const l of b.lines) count.set(l.itemId, (count.get(l.itemId) ?? 0) + 1)
    const onBill = new Set(v.lines.map(l => l.itemId))
    return [...count.entries()].filter(([id]) => !onBill.has(id)).sort((a, b) => b[1] - a[1]).map(([id]) => items.find(i => i.id === id)).filter(Boolean).slice(0, 6) as Item[]
  })()
  const usualBar = v.partyId && partyBills.length > 0 && !editId ? (
    <div className="usual">
      {v.lines.length === 0 && <button className="btn sm" onClick={repeatLast}><Icon name="refill" size={15} /> Repeat last bill <span className="muted">{partyBills[0].no}</span></button>}
      {usual.length > 0 && <><span className="lbl">{vt === 'purchase' ? 'Usually bought:' : 'Usually buys:'}</span>{usual.map(i => <button key={i.id} className="chip-btn" onClick={() => addItem(i)}>+ {i.name}</button>)}</>}
    </div>
  ) : null

  const total = v.totals.total
  const balance = party ? balances.get(party.id) ?? 0 : 0
  const overLimit = vt === 'sale' && party && party.creditLimit > 0 && balance + total - v.paid > party.creditLimit
  // credit hold: the customer's oldest invoice is too late (or they were put on hold by hand); cash sales still go through
  const hold = vt === 'sale' && party && !editId ? holdState(party, account(partyEntries, party.creditDays).oldestDays, biz) : { held: false, why: '' }
  const heldNow = hold.held && v.paid < total

  saveRef.current = save
  async function save(andPrint: boolean) {
    if (saving) return
    const cur = v!
    const lines = cur.lines.filter(l => l.itemId && (l.qty || l.free))
    if (!lines.length) return toast('Add at least one item', 'bad')
    if (vt !== 'adjust' && vt !== 'sale' && !cur.partyId) return toast(isPurchaseSide ? 'Choose a supplier' : 'Choose a party', 'bad')
    if (vt === 'sale' && !cur.partyId && cur.paid < total) return toast('Walk-in bills must be fully paid. Pick a party to sell on credit.', 'bad')
    // staff limits: discount cap and credit limit
    const me = actor()
    if (isSaleSide) {
      const over = lines.find(l => (l.discPct || 0) > me.maxDiscPct)
      if (over) return toast(`${over.name}: ${over.discPct}% discount is above your limit of ${me.maxDiscPct}%. Ask a manager.`, 'bad')
    }
    if (overLimit && !can('override_credit')) return toast(`${party!.name} would go over their credit limit. Take payment now, or ask a manager to make this bill.`, 'bad')
    if (heldNow && !can('override_credit')) return toast(`${party!.name} is on credit hold. Take full payment now, or ask a manager to make this bill.`, 'bad')
    if (vt === 'sale') {
      const expired = lines.find(l => lineWarning(l) === 'Expired batch')
      if (expired) return toast(`${expired.name}: this batch has expired and cannot be sold. Pick another batch.`, 'bad')
      const short = lines.filter(l => lineWarning(l).startsWith('Only '))
      const sig = short.map(l => l.itemId + l.batchId + l.qty + l.free).join('|')
      if (short.length && shortAck.current !== sig) { shortAck.current = sig; return toast(`${short[0].name}: ${lineWarning(short[0]).toLowerCase()}. Press save again to sell it anyway.`, 'bad') }
    }
    if (vt === 'purchase' && features?.batches) {
      const missing = lines.find(l => items.find(i => i.id === l.itemId)?.trackBatch && !l.batchNo)
      if (missing) return toast(`Enter batch no. for ${missing.name}`, 'bad')
      const noExpiry = features.expiry ? lines.find(l => items.find(i => i.id === l.itemId)?.trackBatch && !l.expiry) : undefined
      if (noExpiry) return toast(`Enter the expiry date for ${noExpiry.name}. Without it the stock never shows in expiry alerts.`, 'bad')
    }
    setSaving(true)
    try {
      const final = recalc({ ...cur, lines })
      if (!final.partyId && vt === 'sale') final.partyName = final.partyName || 'Walk-in customer'
      if (final.paid > 0 && final.mode === 'credit') final.mode = 'cash'
      if (!final.paid) final.mode = 'credit'
      let saved
      try { saved = await saveVoucher(final) } catch (e) { return toast((e as Error).message, 'bad') }
      if (overLimit) await audit('credit.override', saved.no, `${party!.name}: balance ${money(balance + final.totals.total - final.paid)} vs limit ${money(party!.creditLimit)}`)
      if (heldNow) await audit('credit.override', saved.no, `${party!.name}: sold on credit while on hold (${hold.why})`)
      if (fromOrder) { await markBilled(fromOrder.id, saved, fromOrder.short); toast(`Order ${fromOrder.no} billed`); return go('voucher/' + saved.id) }
      toast(`${VT[vt].label} ${saved.no} saved`)
      if (andPrint) await printVoucher(saved)
      if (editId) go('voucher/' + saved.id)
      else {
        const fresh = await newVoucher(vt)
        if (vt === 'sale') { fresh.channel = cur.channel; fresh.taxInclusive = cur.taxInclusive; if (cur.channel === 'b2b') fresh.taxInclusive = false }
        setV(fresh)
        setBatchMap({})
        setNextNo(await peekNumber(fresh.type, fresh.date)) // the number just used is taken
      }
    } finally { setSaving(false) }
  }


  const usSale = region().freeRate && vt === 'sale'
  const certState = party && v.taxExempt ? certStatus(party, v.date) : 'ok'
  const showBatch = !!features?.batches
  const showExp = !!features?.expiry
  const showFree = !!features?.freeQty && vt !== 'adjust'
  const title = editId ? `Edit ${VT[vt].label.toLowerCase()} ${v.no}` : `New ${VT[vt].label.toLowerCase()}`

  return (
    <div className="voucher">
      <PageHead title={title} back={editId ? 'voucher/' + editId : undefined}
        sub={<>{v.no || nextNo} · <span className="kbd">Ctrl+S</span> save · <span className="kbd">Ctrl+P</span> save &amp; print</>}
        actions={vt === 'sale' && (
          <div className="seg" role="radiogroup" aria-label="Bill type">
            <button className={v.channel === 'b2b' ? 'on' : ''} onClick={() => update({ channel: 'b2b', taxInclusive: false })}>Wholesale (B2B)</button>
            <button className={v.channel === 'b2c' ? 'on' : ''} onClick={() => update({ channel: 'b2c', taxInclusive: !region().freeRate })}>Counter (B2C)</button>
          </div>
        )} />

      <section className={'card vhead' + (usSale ? ' stack' : '')}>
        {vt !== 'adjust' ? (
          <div className="party-box">
            <span className="lbl">{isPurchaseSide ? 'Supplier' : vt === 'sale' && v.channel === 'b2c' ? 'Customer (optional)' : 'Party'}</span>
            {party ? (
              <div className="party-chip">
                <div>
                  <b>{party.name}</b>
                  <span className="muted">{[party.city || party.phone, party.gstin || (region().freeRate ? '' : 'unregistered')].filter(Boolean).map(x => ' · ' + x).join('')}</span>
                  <div className="chips">
                    <span className={'chip ' + (balance > 0 ? 'warn' : balance < 0 ? 'info' : '')}>
                      {Math.abs(balance) < 0.005 ? 'No balance' : <>{balance > 0 ? 'Owes you ' : 'You owe '}{money(Math.abs(balance))}</>}
                    </span>
                    {overdue.length > 0 && <span className="chip bad">{overdue.length} bill{overdue.length > 1 ? 's' : ''} overdue · {money(overdue.reduce((a, b) => a + b.open, 0))}</span>}
                    {party.creditLimit > 0 && <span className="chip">Limit {money(party.creditLimit)}</span>}
                    {v.interState && region().split && <span className="chip info">Inter-state · IGST</span>}
                    {v.taxExempt && <span className="chip info">Tax-exempt customer</span>}
                    {usSale && <span className="chip">{termsText(party.creditDays, party)}</span>}
                  </div>
                </div>
                <button className="btn ghost icon" onClick={clearParty} aria-label="Change party"><Icon name="x" /></button>
              </div>
            ) : (
              <div className="row gap">
                <Picker items={partyChoices} label={p => `${p.name} ${p.city} ${p.phone}`} placeholder={region().freeRate ? 'Search by name, city or phone…' : 'Search party by name, city or phone…'}
                  autoFocus={!editId} onPick={pickParty} onCreate={can('parties') ? t => setNewParty(t) : undefined}
                  render={p => <div className="opt"><span>{p.name}<small> {p.city}</small></span><small className={(balances.get(p.id) ?? 0) > 0 ? 'warn-t' : ''}>{money(balances.get(p.id) ?? 0)}</small></div>} />
                {vt === 'sale' && v.channel === 'b2c' && (
                  <input className="w-name" placeholder="Name on bill (optional)" value={v.partyName} onChange={e => update({ partyName: e.target.value })} />
                )}
              </div>
            )}
            {usualBar}
          </div>
        ) : (
          <div className="party-box"><span className="lbl">Reason</span>
            <input list="adj-reasons" value={v.category} onChange={e => update({ category: e.target.value })} placeholder={region().freeRate ? 'Opening inventory, damage, past best-by, count correction…' : 'Opening stock, damage, expiry write-off, count correction…'} />
            <datalist id="adj-reasons"><option>Opening stock</option><option>Physical count correction</option><option>Damaged / breakage</option><option>Expired write-off</option><option>Free sample</option></datalist>
            <span className="hint">Use + quantity to add stock, − quantity to remove.</span>
          </div>
        )}
        <div className="vmeta">
          <label className="field"><span className="lbl">Date</span><input type="date" value={v.date} max={today()} onChange={e => update({ date: e.target.value })} /></label>
          {usSale && <label className="field"><span className="lbl">Customer PO #</span><input value={v.po ?? ''} maxLength={40} onChange={e => update({ po: e.target.value })} placeholder="Optional" /></label>}
          {usSale && <label className="field wide"><span className="lbl">Ship to</span><input value={v.shipTo ?? ''} maxLength={160} onChange={e => update({ shipTo: e.target.value })} placeholder="Same as billing address" /></label>}
          {usSale && party && earlyPayText(party, v.date, fmtDate) && <span className="hint early-pay">{earlyPayText(party, v.date, fmtDate)}</span>}
          {isPurchaseSide && <label className="field"><span className="lbl">Supplier bill no.</span><input value={v.ref} onChange={e => update({ ref: e.target.value })} /></label>}
          {vt !== 'adjust' && (
            <label className="check"><input type="checkbox" checked={v.taxInclusive} onChange={e => update({ taxInclusive: e.target.checked })} /> Rates include {region().taxName}</label>
          )}
        </div>
      </section>

      {fromRestock > 0 && <div className="banner info">{fromRestock} item{fromRestock > 1 ? 's' : ''} filled in from your restock list. Enter the batch, expiry and rate from the supplier's bill.</div>}
      {fromOrder && <div className={'banner ' + (fromOrder.short.length ? 'bad' : 'info')}>From order {fromOrder.no}{fromOrder.by ? ' by ' + fromOrder.by : ''}. Batches picked earliest-expiry first.{fromOrder.short.length ? ' Short: ' + fromOrder.short.join('; ') + '.' : ''}</div>}
      {usSale && party && v.taxExempt && certState !== 'ok' && (
        <div className="banner bad"><Icon name="alert" /> {party.name}: {CERT_TEXT[certState].toLowerCase()}. Selling tax-free without a valid certificate can leave you owing the tax. Ask for a current certificate, then update the customer, or save them as a taxable customer.</div>
      )}
      {heldNow && <div className="banner bad"><Icon name="lock" /> {party!.name} is on credit hold. {hold.why}.{can('override_credit') ? ' You can still save this bill; it will be noted in the activity log.' : ' Take full payment now, or ask a manager.'}</div>}
      {overLimit && <div className="banner bad"><Icon name="alert" /> This bill takes {party!.name} over their credit limit of {money(party!.creditLimit)} (balance after bill: {money(balance + total - v.paid)}).{can('override_credit') ? ' Saving it will be noted in the activity log.' : ' Take payment now, or ask a manager to make this bill.'}</div>}

      <section className="card lines-card">
        <div className="add-bar">
          <Picker inputRef={itemInput} items={items} label={i => `${i.name} ${i.company} ${i.barcode} ${i.sku}`} placeholder={region().freeRate ? 'Add item: type name, brand or scan barcode…' : 'Add item: type name, company or scan barcode…'}
            onPick={addItem} onCreate={can('items') ? t => setNewItem(t) : undefined}
            filter={(i, q) => i.barcode === q || q.split(/\s+/).every(w => `${i.name} ${i.company} ${i.sku}`.toLowerCase().includes(w))}
            render={i => {
              const s = stockByItem.get(i.id) ?? 0
              if (i.service) return <div className="opt"><span>{i.name}<small> {i.company}</small></span><small>Service · no stock</small></div>
              return <div className="opt"><span>{i.name}<small> {i.company}</small></span>
                <small className={s <= 0 ? 'bad-t' : s <= i.reorderLevel ? 'warn-t' : ''}>{packText(s, i) || `${fq(s)} ${i.unit}`}{features?.mrp && i.mrp ? ` · MRP ${i.mrp}` : ''}</small></div>
            }} />

          <span className="hint muted">Enter adds the item · scan a barcode here</span>
        </div>
        {v.lines.length === 0 && <div className="lines-empty">Nothing added yet. Search an item above to start.</div>}
        <div className="table-wrap">
          <table className="lines">
            <thead><tr>
              <th className="l">Item</th>{showBatch && <th>Batch</th>}{showExp && <th>Exp</th>}
              <th className="r">Qty</th>{showFree && <th className="r">Free</th>}
              <th className="r">Rate</th>{vt !== 'adjust' && <th className="r">Disc %</th>}{vt !== 'adjust' && <th className="r">{region().taxName} %</th>}
              <th className="r">Amount</th><th></th>
            </tr></thead>
            <tbody>
              {v.lines.map((l, i) => {
                const it = items.find(x => x.id === l.itemId)
                const warn = lineWarning(l)
                const batches = batchMap[l.itemId] ?? []
                return (
                  <tr key={i} className={warn ? 'has-warn' : ''}>
                    <td className="l name">
                      <div>{l.name}</div>
                      <small className="muted">{l.hsn && 'HSN ' + l.hsn}{features?.mrp && l.mrp ? ' · MRP ' + l.mrp : ''}{warn && <span className="warn-t"> · {warn}</span>}</small>
                    </td>
                    {showBatch && <td>{!it?.trackBatch ? <span className="muted">—</span>
                      : vt === 'purchase' || (vt === 'adjust' && l.qty > 0 && !batches.length)
                        ? <input className="w-batch" value={l.batchNo} placeholder="Batch" onChange={e => updateLine(i, { batchNo: e.target.value.toUpperCase() })} />
                        : <select value={l.batchId} onChange={e => chooseBatch(i, e.target.value)}>
                            {!l.batchId && <option value="">Pick batch</option>}
                            {batches.map(b => <option key={b.key} value={b.batchId}>{b.batchNo} · {fmtExpiry(b.expiry)} · {fq(b.qty)}</option>)}
                          </select>}
                    </td>}
                    {showExp && <td>{it?.trackBatch && (vt === 'purchase' || (vt === 'adjust' && !batches.length))
                      ? <ExpiryInput className="w-exp" value={l.expiry} onChange={x => updateLine(i, { expiry: x })} />
                      : <span className={monthsToExpiry(l.expiry) <= 3 ? 'warn-t' : ''}>{fmtExpiry(l.expiry)}</span>}</td>}
                    <td className="r"><input ref={el => { qtyRefs.current[i] = el }} className="w-num" type="number" step="any" value={l.qty || ''}
                      onChange={e => updateLine(i, { qty: numIn(e.target.value) })}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); itemInput.current?.focus() } }} />
                      {it?.packSize && it.packSize > 1 && (
                        <div className="packbar">
                          <button type="button" className="btn sm" title={`Add one ${it.packUnit || 'pack'} (${it.packSize} ${it.unit})`} onClick={() => updateLine(i, { qty: l.qty + it.packSize! })}>+ {it.packUnit || 'pack'}</button>
                          {packText(l.qty, it) && <small className="pack-t">{packText(l.qty, it)}</small>}
                        </div>
                      )}</td>
                    {showFree && <td className="r"><input className="w-num" type="number" step="any" value={l.free || ''} onChange={e => updateLine(i, { free: numIn(e.target.value) })} /></td>}
                    <td className="r"><input className="w-num" type="number" step="any" value={l.rate || ''} onChange={e => updateLine(i, { rate: numIn(e.target.value) })} /></td>
                    {vt !== 'adjust' && <td className="r"><input className="w-sm" type="number" step="any" value={l.discPct || ''} onChange={e => updateLine(i, { discPct: numIn(e.target.value) })} /></td>}
                    {vt !== 'adjust' && <td className="r"><TaxRate value={l.gstRate} onChange={n => updateLine(i, region().freeRate ? { gstRate: n, listRate: n } : { gstRate: n })} /></td>}
                    <td className="r num">{money(vt === 'adjust' ? r2(l.qty * l.rate) : region().freeRate && !v.taxInclusive ? l.taxable : l.amount)}</td>
                    <td><button className="btn ghost icon sm" aria-label="Remove line" onClick={() => setV(cur => cur ? recalc({ ...cur, lines: cur.lines.filter((_, j) => j !== i) }) : cur)}><Icon name="trash" size={15} /></button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="vfoot">
        <div className="card notes">
          {vt !== 'adjust' && (
            <div className="pay">
              <span className="lbl">{vt === 'sale' ? 'Received now' : vt === 'purchase' ? 'Paid now' : 'Settled now'}</span>
              <div className="row gap">
                <input className="w-amt" type="number" step="any" value={v.paid || ''} placeholder={region().freeRate ? '0 = on account' : '0 = on credit'}
                  onChange={e => update({ paid: numIn(e.target.value), mode: v.mode === 'credit' ? 'cash' : v.mode })} />
                <button className="btn sm" onClick={() => update({ paid: total, mode: v.mode === 'credit' ? 'cash' : v.mode })}>Full {money(total)}</button>
              </div>
              {v.paid > 0 && <div className="seg sm">{payModes().map(([m, l]) => <button key={m} className={v.mode === m ? 'on' : ''} onClick={() => update({ mode: m })}>{l}</button>)}</div>}
              {v.paid > 0 && v.mode !== 'cash' && <input placeholder={region().code === 'IN' ? 'UPI / cheque / txn reference' : 'Check no. / transaction reference'} value={v.ref} onChange={e => update({ ref: e.target.value })} />}
            </div>
          )}
          <textarea placeholder={region().freeRate ? 'Notes (printed on the document)' : 'Notes (printed on bill)'} value={v.notes} onChange={e => update({ notes: e.target.value })} rows={2} />
        </div>
        <div className="card totals">
          {vt === 'adjust' ? (
            <div className="trow grand"><span>Stock value change</span><b>{money(v.lines.reduce((a, l) => a + l.qty * l.rate, 0))}</b></div>
          ) : (<>
            <div className="trow"><span>Items</span><span>{v.lines.length} · {fq(v.lines.reduce((a, l) => a + l.qty, 0))} qty{v.lines.some(l => l.free) ? ` + ${fq(v.lines.reduce((a, l) => a + l.free, 0))} free` : ''}</span></div>
            {v.totals.discount > 0 && <div className="trow"><span>Discount</span><span>−{money(v.totals.discount)}</span></div>}
            <div className="trow"><span>{region().freeRate ? 'Subtotal' : 'Taxable value'}</span><span>{money(v.totals.taxable)}</span></div>
            {taxRows(v.totals, v.interState).map(r => <div className="trow" key={r.label}><span>{r.label}</span><span>{money(r.amount)}</span></div>)}
            {region().roundToUnit && <div className="trow"><span>Round off</span><span>{v.totals.roundOff.toFixed(2)}</span></div>}
            <div className="trow grand"><span>Total</span><b>{money(total)}</b></div>
            {v.paid > 0 && v.paid < total && <div className="trow"><span>On credit</span><span className="warn-t">{money(total - v.paid)}</span></div>}
          </>)}
          <div className="row gap end">
            <button className="btn" disabled={saving} onClick={() => save(true)}><Icon name="print" /> Save &amp; print</button>
            <button className="btn primary" disabled={saving} onClick={() => save(false)}>{`Save ${VT[vt].label.toLowerCase()}`}</button>
          </div>
        </div>
      </section>

      {newParty !== null && <PartyEditor initialName={newParty} defaultType={isPurchaseSide ? 'supplier' : 'customer'} onClose={p => { setNewParty(null); if (p) pickParty(p) }} />}
      {newItem !== null && <ItemEditor initialName={newItem} onClose={it => { setNewItem(null); if (it) void addItem(it) }} />}
    </div>
  )
}
