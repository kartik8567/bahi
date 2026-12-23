import { useState } from 'react'
import { region } from './lib/region'
import { money, sym } from './lib/format'

type Tone = 'good' | 'warn' | 'bad' | 'info'

/** A thin progress bar that fills in when it appears. */
export function Meter({ value, max, tone, label }: { value: number; max: number; tone?: Tone; label?: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0
  return (
    <div className={'meter' + (tone ? ' ' + tone : '')} role="img" aria-label={label ?? `${Math.round(pct * 100)}%`}>
      <span style={{ ['--w' as string]: `${pct * 100}%` }} />
    </div>
  )
}

export type Day = { label: string; sales: number; collected: number; today?: boolean }

/** The top of a chart's scale: the largest value rounded up to a tidy step (1, 1.5, 2, 2.5, 3, 4, 5, 6, 8 or 10 times a power of ten). */
export function niceMax(n: number) {
  if (!(n > 0)) return 1
  const p = 10 ** Math.floor(Math.log10(n))
  const f = n / p
  return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(x => f <= x) ?? 10) * p
}

/** Sales and money collected, side by side for each day. Point at a day, or tab to it, for the exact figures. */
export function WeekChart({ days }: { days: Day[] }) {
  const [hot, setHot] = useState(-1)
  const top = niceMax(Math.max(...days.map(d => Math.max(d.sales, d.collected))))
  const h = (v: number) => (v > 0 ? `max(2px, ${(v / top) * 100}%)` : '0')
  return (
    <div className="wk">
      <div className="wk-plot" style={{ ['--n' as string]: days.length }} onMouseLeave={() => setHot(-1)}>
        <div className="wk-grid" aria-hidden>
          {[1, 0.5, 0].map(g => <i key={g} style={{ bottom: `${g * 100}%` }}><span>{g ? sym() + compact(top * g) : '0'}</span></i>)}
        </div>
        {days.map((d, i) => (
          <div key={i} className={'wk-day' + (d.today ? ' today' : '') + (hot === i ? ' hot' : '')} style={{ ['--i' as string]: i }} tabIndex={0} role="group"
            aria-label={`${d.label}: sales ${money(d.sales)}, collected ${money(d.collected)}`}
            onMouseEnter={() => setHot(i)} onFocus={() => setHot(i)} onBlur={() => setHot(-1)}>
            <div className="wk-bars">
              <span className="wk-bar s1" style={{ ['--h' as string]: h(d.sales) }} />
              <span className="wk-bar s2" style={{ ['--h' as string]: h(d.collected) }} />
            </div>
            <div className="wk-lbl">{d.label}</div>
            {hot === i && (
              <div className={'wk-tip' + (i < 2 ? ' at-left' : i > days.length - 3 ? ' at-right' : '')} role="tooltip">
                <b>{d.label}</b>
                <span><i className="sw h-blue" />Sales <b className="num">{money(d.sales)}</b></span>
                <span><i className="sw h-aqua" />Collected <b className="num">{money(d.collected)}</b></span>
              </div>
            )}
          </div>
        ))}
      </div>
      <table className="sr-only">
        <caption>Sales and money collected by day</caption>
        <thead><tr><th>Day</th><th>Sales</th><th>Collected</th></tr></thead>
        <tbody>{days.map((d, i) => <tr key={i}><td>{d.label}</td><td>{money(d.sales)}</td><td>{money(d.collected)}</td></tr>)}</tbody>
      </table>
    </div>
  )
}

export type Slice = { label: string; value: number; tone: Tone | 'mute' | 'serious' }

/** One stacked bar splitting a total into labelled parts, with a legend. `fmt` formats each part (money unless told otherwise). */
export function SplitBar({ parts, fmt = money }: { parts: Slice[]; fmt?: (n: number) => string }) {
  const total = parts.reduce((a, p) => a + p.value, 0)
  if (!total) return null
  return (
    <div className="splitbar-wrap">
      <div className="splitbar" role="img" aria-label={parts.map(p => `${p.label} ${fmt(p.value)}`).join(', ')}>
        {parts.filter(p => p.value > 0).map((p, i) => <span key={p.label} className={'seg-' + p.tone} style={{ flexGrow: p.value, ['--i' as string]: i }} title={`${p.label}: ${fmt(p.value)}`} />)}
      </div>
      <div className="legend">{parts.map(p => <span key={p.label} className={p.value ? '' : 'dim'}><i className={'dot seg-' + p.tone} />{p.label} <b>{fmt(p.value)}</b></span>)}</div>
    </div>
  )
}

/** ₹12,400 → 12.4k; ₹1,25,000 → 1.25L, to fit above a narrow bar. */
export function compact(n: number) {
  const a = Math.abs(n)
  if (!region().indiaDocs) { // million / billion style outside India
    if (a >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B'
    if (a >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M'
    if (a >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
    return String(Math.round(n))
  }
  if (a >= 10000000) return (n / 10000000).toFixed(1).replace(/\.0$/, '') + 'Cr'
  if (a >= 100000) return (n / 100000).toFixed(1).replace(/\.0$/, '') + 'L'
  if (a >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
  return String(Math.round(n))
}

export type Col = { label: string; value: number; sub?: string; tone?: Tone | 'mute'; hot?: boolean }

/** A column chart / histogram: one bar per bucket (months, weekdays, age bands). `fmt` formats the number above a bar. */
export function Columns({ cols, fmt = compact, height = 150, ariaLabel }: { cols: Col[]; fmt?: (n: number) => string; height?: number; ariaLabel: string }) {
  const max = Math.max(1, ...cols.map(c => c.value))
  return (
    <div className="cols" role="img" aria-label={ariaLabel + ': ' + cols.map(c => `${c.label} ${fmt(c.value)}`).join(', ')}
      style={{ ['--n' as string]: cols.length, height }}>
      {cols.map((c, i) => (
        <div key={i} className={'col' + (c.hot ? ' hot' : '')} style={{ ['--i' as string]: i }} title={`${c.label}: ${fmt(c.value)}${c.sub ? ' · ' + c.sub : ''}`}>
          <div className="col-val">{c.value ? fmt(c.value) : ''}</div>
          <div className="col-track"><span className={'col-fill' + (c.tone ? ' seg-' + c.tone : '')} style={{ ['--h' as string]: `${(c.value / max) * 100}%`, minHeight: c.value > 0 ? 3 : 0 }} /></div>
          <div className="col-lbl">{c.label}</div>
          {c.sub && <div className="col-sub">{c.sub}</div>}
        </div>
      ))}
    </div>
  )
}

export type HRow = { key: string; label: string; value: number; sub?: string; onClick?: () => void }

/** Ranked horizontal bars (top customers, top items). */
export function HBars({ rows, fmt = money, ariaLabel, tone }: { rows: HRow[]; fmt?: (n: number) => string; ariaLabel: string; tone?: Tone }) {
  const max = Math.max(1, ...rows.map(r => r.value))
  return (
    <ol className="hbars" aria-label={ariaLabel}>
      {rows.map((r, i) => (
        <li key={r.key} style={{ ['--i' as string]: i }} onClick={r.onClick} className={r.onClick ? 'click' : ''}>
          <span className="hb-top"><span className="hb-name">{r.label}</span><b className="hb-val">{fmt(r.value)}</b></span>
          <span className={'hb-track' + (tone ? ' ' + tone : '')}><span style={{ ['--w' as string]: `${(r.value / max) * 100}%` }} /></span>
          {r.sub && <span className="hb-sub">{r.sub}</span>}
        </li>
      ))}
    </ol>
  )
}
