// Stock counts: a short list to count each day, entered on the phone while walking the shelves.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../lib/db'
import { can } from '../lib/auth'
import { COUNT_EVERY, COUNT_REASONS, accuracy, cancelCount, countDone, countPlan, postCount, saveCount, shelfOrder, startCount, todaysList, variance, type CountPlanRow } from '../lib/counts'
import { fmtDate, money, qty as fq, today } from '../lib/format'
import { useItems, useStockByItem } from '../lib/hooks'
import type { Count, CountLine } from '../lib/types'
import { Meter } from '../charts'
import { Icon, Missing, NumInput, PageHead, Stat, go, toast } from '../ui'

const CLS_TEXT = { A: 'Fast seller', B: 'Steady', C: 'Slow' }

export default function Counts() {
  const items = useItems()
  const stock = useStockByItem()
  const plan = useLiveQuery(() => countPlan(items, stock), [items, stock])
  const countsAll = useLiveQuery(() => db.counts.toArray(), [])
  const counts = useMemo(() => (countsAll ?? []).filter(c => !c.deleted), [countsAll])
  const acc = useLiveQuery(() => accuracy(counts), [counts])
  const [n, setN] = useState(12)
  const [blind, setBlind] = useState(false)
  const [bin, setBin] = useState('')
  const [busy, setBusy] = useState(false)
  if (!plan) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>

  const due = plan.filter(r => r.due)
  const list: CountPlanRow[] = bin ? shelfOrder(plan.filter(r => (r.item.rack || 'No bin set') === bin)) : todaysList(plan, n)
  const bins = [...new Set(plan.map(r => r.item.rack || 'No bin set'))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const open = counts.filter(c => c.status === 'open').sort((a, b) => b.updatedAt - a.updatedAt)
  const posted = counts.filter(c => c.status === 'posted').sort((a, b) => b.postedAt - a.postedAt)
  const never = plan.filter(r => r.daysSince === null).length

  async function start() {
    if (busy) return
    setBusy(true)
    try {
      const c = await startCount(list, bin ? `Bin ${bin} · ${fmtDate(today())}` : `Daily count · ${fmtDate(today())}`, blind)
      go('count/' + c.id)
    } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
  }

  return (
    <div>
      <PageHead title="Count stock" sub="A few items a day, in shelf order, so the books stay true without closing for a full stock-take." />
      <div className="stats">
        <Stat label="Due for counting" value={String(due.length)} sub={never ? `${never} never counted` : due.length ? 'Fast sellers come up most often' : 'Everything is up to date'} tone={due.length ? 'warn' : 'good'} />
        <Stat label="Stock accuracy" value={acc?.pct == null ? '–' : acc.pct + '%'} sub={acc?.counted ? `${acc.matched} of ${acc.counted} counts matched the books (90 days)` : 'Shows after your first count'}
          tone={acc?.pct == null ? undefined : acc.pct >= 95 ? 'good' : acc.pct >= 85 ? 'warn' : 'bad'} meter={acc?.pct == null ? undefined : { value: acc.pct, max: 100 }} />
        {can('see_costs') && <Stat label="Stock lost" value={money(acc?.lossValue ?? 0)} sub="Shortages found in counts, at cost (90 days)" tone={acc?.lossValue ? 'bad' : undefined} />}
        <Stat label="Last count" value={posted[0] ? fmtDate(posted[0].date) : 'Never'} sub={posted[0] ? `${countDone(posted[0])} items · by ${posted[0].by || 'the owner'}` : 'Start with the list below'} />
      </div>

      {open.map(c => (
        <div key={c.id} className="banner info banner-row">
          <span className="grow"><b>{c.name}</b> is in progress: {countDone(c)} of {c.lines.length} counted.</span>
          <button className="btn sm primary" onClick={() => go('count/' + c.id)}>Continue</button>
        </div>
      ))}

      <section className="card restock-group">
        <div className="panel-head">
          <div><h3>{bin ? 'Bin ' + bin : "Today's count"}</h3><span className="muted small">{list.length} {list.length === 1 ? 'item' : 'items'}, in the order you walk the shelves</span></div>
          <div className="row gap wrap">
            <select value={bin} aria-label="Count one bin instead" onChange={e => setBin(e.target.value)}><option value="">Items that are due</option>{bins.map(b => <option key={b} value={b}>Whole bin: {b}</option>)}</select>
            {!bin && <div className="seg sm">{[12, 25, 50].map(k => <button key={k} className={n === k ? 'on' : ''} onClick={() => setN(k)}>{k}</button>)}</div>}
            <button className="btn primary" disabled={busy || !list.length} onClick={start}><Icon name="list" /> Start counting</button>
          </div>
        </div>
        <label className="check pad"><input type="checkbox" checked={blind} onChange={e => setBlind(e.target.checked)} /><span>Blind count<small className="hint"> Hide the quantity the books expect, so the counter cannot copy it.</small></span></label>
        {list.length === 0 ? <p className="muted pad">Nothing is due. Fast sellers come back every {COUNT_EVERY.A} days, steady items every {COUNT_EVERY.B}, slow ones every {COUNT_EVERY.C}.</p> : (
          <div className="table-wrap flat"><table className="list">
            <thead><tr><th className="l">Rack</th><th className="l">Item</th><th className="l hide-sm">Sells</th><th className="l hide-sm">Last counted</th><th className="r">On the books</th></tr></thead>
            <tbody>{list.map(r => (
              <tr key={r.item.id}>
                <td className="l mono">{r.item.rack || '–'}</td>
                <td className="l"><a href={'#/item/' + r.item.id}><b>{r.item.name}</b></a><br /><span className="muted small">{r.item.company}</span></td>
                <td className="l hide-sm"><span className={'tag ' + (r.cls === 'A' ? 'info' : '')}>{CLS_TEXT[r.cls]}</span></td>
                <td className="l hide-sm">{r.daysSince === null ? <span className="warn-t">Never</span> : r.daysSince === 0 ? 'Today' : r.daysSince + ' days ago'}</td>
                <td className="r num">{blind ? <span className="muted">hidden</span> : <>{fq(r.stock)} {r.item.unit}</>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      {posted.length > 0 && <>
        <div className="panel-head spaced"><h3>Past counts</h3></div>
        <div className="table-wrap"><table className="list">
          <thead><tr><th className="l">Count</th><th className="l hide-sm">By</th><th className="r">Counted</th><th className="l">Matched the books</th><th className="l">Adjustment</th></tr></thead>
          <tbody>{posted.slice(0, 20).map(c => {
            const done = countDone(c), off = c.lines.filter(l => variance(l)).length
            return (
              <tr key={c.id} className="click" onClick={() => go('count/' + c.id)}>
                <td className="l"><b>{c.name}</b></td><td className="l hide-sm">{c.by}</td><td className="r num">{done}</td>
                <td className="l td-meter"><span className="num small">{done - off} of {done}</span><Meter value={done - off} max={done || 1} tone={off === 0 ? 'good' : off / done > 0.15 ? 'bad' : 'warn'} /></td>
                <td className="l">{c.adjustId ? <a href={'#/voucher/' + c.adjustId} onClick={e => e.stopPropagation()}>{c.adjustNo}</a> : <span className="muted">None needed</span>}</td>
              </tr>
            )
          })}</tbody>
        </table></div>
      </>}
    </div>
  )
}

/** Entering one count: big buttons, one item at a time down the list. */
export function CountPage({ id }: { id: string }) {
  const rec = useLiveQuery(async () => (await db.counts.get(id)) ?? null, [id])
  const stock = useStockByItem()
  const items = useItems()
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  // Taps come faster than the database answers, so the screen works on its own copy and saves behind it, in order.
  const [draft, setDraft] = useState<Count | null>(null)
  const latest = useRef<Count | null>(null)
  const saving = useRef<Promise<unknown>>(Promise.resolve())
  useEffect(() => {
    if (rec && (latest.current?.id !== rec.id || rec.status !== 'open')) { latest.current = rec; setDraft(rec) }
  }, [rec])
  const c = rec && draft?.id === rec.id ? draft : rec
  const cost = useMemo(() => new Map(items.map(i => [i.id, i.purchaseRate])), [items])
  if (c === undefined) return <div className="loading"><span className="spinner" aria-hidden /> Loading…</div>
  if (!c) return <Missing what="count" />
  const isOpen = c.status === 'open'
  const done = countDone(c)
  const diffs = c.lines.filter(l => variance(l))
  const netValue = diffs.reduce((a, l) => a + variance(l) * (cost.get(l.itemId) ?? 0), 0)

  // the book quantity is read at the moment the shelf is counted, so sales made earlier in the count do not show as a difference
  const set = (itemId: string, patch: Partial<CountLine>) => {
    const cur = latest.current ?? c
    const next = { ...cur, lines: cur.lines.map(l => (l.itemId === itemId ? { ...l, ...patch, ...('counted' in patch ? { expected: stock.get(itemId) ?? l.expected } : {}) } : l)) } as Count
    latest.current = next
    setDraft(next)
    saving.current = saving.current.then(() => saveCount(next)).catch(e => toast((e as Error).message, 'bad'))
  }
  async function post() {
    if (busy) return
    if (diffs.some(l => !l.reason)) return toast('Pick a reason for each difference', 'bad')
    setBusy(true)
    try { await saving.current; const r = await postCount(latest.current ?? c!); toast(r.adjustNo ? `Count posted. Stock corrected on ${r.adjustNo}.` : 'Count posted. Everything matched.'); setReview(false) } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
  }

  if (!isOpen || review) return (
    <div>
      <PageHead back="count" title={c.name} sub={isOpen ? 'Check the differences, then post the count.' : `${c.status === 'posted' ? 'Posted' : 'Cancelled'} · counted by ${c.by || 'the owner'}`} />
      <div className="stats">
        <Stat label="Counted" value={`${done} of ${c.lines.length}`} />
        <Stat label="Matched the books" value={String(done - diffs.length)} tone={diffs.length ? undefined : 'good'} meter={{ value: done - diffs.length, max: done || 1 }} />
        <Stat label="Did not match" value={String(diffs.length)} tone={diffs.length ? 'warn' : 'good'} />
        {can('see_costs') && <Stat label="Net value of differences" value={money(netValue)} sub="At cost" tone={netValue < 0 ? 'bad' : undefined} />}
      </div>
      {done > 0 && diffs.length === 0 && <div className="card allclear"><Icon name="check" /> Every item counted matches the books.</div>}
      {diffs.length > 0 && <div className="table-wrap"><table className="list">
        <thead><tr><th className="l">Item</th><th className="r">On the books</th><th className="r">Counted</th><th className="r">Difference</th>{can('see_costs') && <th className="r hide-sm">Value</th>}<th className="l">Reason</th></tr></thead>
        <tbody>{diffs.map(l => {
          const d = variance(l)
          return (
            <tr key={l.itemId}>
              <td className="l"><a href={'#/item/' + l.itemId}><b>{l.name}</b></a><br /><span className="muted small mono">{l.rack}</span></td>
              <td className="r num">{fq(l.expected)}</td><td className="r num">{fq(l.counted ?? 0)}</td>
              <td className={'r num ' + (d < 0 ? 'bad-t' : 'info-t')}><b>{d > 0 ? '+' : ''}{fq(d)}</b> {l.unit}</td>
              {can('see_costs') && <td className={'r num hide-sm ' + (d < 0 ? 'bad-t' : '')}>{money(d * (cost.get(l.itemId) ?? 0))}</td>}
              <td className="l">{isOpen
                ? <select value={l.reason} aria-label={'Reason for ' + l.name} onChange={e => set(l.itemId, { reason: e.target.value })}><option value="">Choose…</option>{COUNT_REASONS.map(r => <option key={r}>{r}</option>)}</select>
                : l.reason}</td>
            </tr>
          )
        })}</tbody>
      </table></div>}
      {!isOpen && c.adjustId && <p className="mt"><a href={'#/voucher/' + c.adjustId}>Open the stock adjustment {c.adjustNo} →</a></p>}
      {isOpen && <div className="order-foot">
        <span>{diffs.length ? 'Posting corrects the stock for these items.' : 'Posting marks these items as counted today.'}</span>
        <span className="row gap wrap">
          <button className="btn" onClick={() => setReview(false)}>Back to counting</button>
          {can('stock_adjust') ? <button className="btn primary" disabled={busy || !done} onClick={post}><Icon name="check" /> Post count</button> : <span className="hint">Saved. A manager posts the count.</span>}
        </span>
      </div>}
    </div>
  )

  return (
    <div className="receive">
      <PageHead back="count" title={c.name} sub={`${done} of ${c.lines.length} counted${c.blind ? ' · blind count' : ''}`} />
      <Meter value={done} max={c.lines.length} tone="good" label={`${done} of ${c.lines.length} counted`} />
      <div className="order-lines">{c.lines.map(l => {
        const d = variance(l)
        return (
          <div key={l.itemId} className={'iline card ' + (l.counted === null ? '' : d && !c.blind ? 'warn' : 'good')}>
            <div className="iline-main">
              <span className="bin-tag mono">{l.rack || 'No bin'}</span>
              <div className="grow"><b>{l.name}</b>
                <div className="muted small">{c.blind ? 'Count what is on the shelf' : `Books say ${fq(stock.get(l.itemId) ?? l.expected)} ${l.unit}`}</div>
                {!c.blind && l.counted !== null && d !== 0 && <div className={'iline-why ' + (d < 0 ? 'bad-t' : 'info-t')}>{d < 0 ? `${fq(-d)} ${l.unit} short` : `${fq(d)} ${l.unit} extra`}</div>}</div>
              <div className="stepper">
                <button aria-label="Less" onClick={() => set(l.itemId, { counted: Math.max(0, (l.counted ?? stock.get(l.itemId) ?? 0) - 1) })}>−</button>
                <NumInput zero empty value={l.counted} placeholder="Count" aria-label={'Counted quantity of ' + l.name} onChange={n => set(l.itemId, { counted: n })} />
                <button aria-label="More" onClick={() => set(l.itemId, { counted: (l.counted ?? 0) + 1 })}>+</button>
              </div>
              <span className="muted small unit-w">{l.unit}</span>
              {!c.blind && <button className={'chip-btn' + (l.counted !== null && d === 0 ? ' on' : '')} onClick={() => set(l.itemId, { counted: stock.get(l.itemId) ?? l.expected, reason: '' })}>Matches</button>}
            </div>
            {!c.blind && l.counted !== null && d !== 0 && (
              <div className="row gap wrap recv-quick">{COUNT_REASONS.map(r => <button key={r} className={'chip-btn' + (l.reason === r ? ' on' : '')} onClick={() => set(l.itemId, { reason: r })}>{r}</button>)}</div>
            )}
          </div>
        )
      })}</div>
      <div className="order-foot">
        <span><b>{done}</b> of {c.lines.length} counted</span>
        <span className="row gap wrap">
          <button className="btn danger-outline" onClick={async () => { await saving.current; await cancelCount(latest.current ?? c); toast('Count cancelled'); go('count') }}>Cancel count</button>
          <button className="btn primary" disabled={!done} onClick={() => setReview(true)}>Review and post</button>
        </span>
      </div>
    </div>
  )
}
