import { region } from './lib/region'
import { money } from './lib/format'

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

/** Last-N-days sales as bars, with money collected as a marker on each bar. */
export function DayBars({ days }: { days: Day[] }) {
  const max = Math.max(1, ...days.map(d => Math.max(d.sales, d.collected)))
  return (
    <div className="daybars" role="img" aria-label={'Sales and collections for the last ' + days.length + ' days'}>
      {days.map((d, i) => (
        <div key={i} className={'daybar' + (d.today ? ' today' : '')} style={{ ['--i' as string]: i }} title={`${d.label}: sales ${money(d.sales)}, collected ${money(d.collected)}`}>
          <div className="daybar-val">{d.sales ? compact(d.sales) : ''}</div>
          <div className="daybar-track">
            <span className="daybar-fill" style={{ ['--h' as string]: `${(d.sales / max) * 100}%` }} />
            {d.collected > 0 && <span className="daybar-mark" style={{ bottom: `${(d.collected / max) * 100}%` }} />}
          </div>
          <div className="daybar-day">{d.label}</div>
        </div>
      ))}
    </div>
  )
}

export type Slice = { label: string; value: number; tone: Tone | 'mute' }

/** One stacked bar splitting a total into labelled parts, with a legend. */
export function SplitBar({ parts }: { parts: Slice[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0)
  if (!total) return null
  return (
    <div className="splitbar-wrap">
      <div className="splitbar" role="img" aria-label={parts.map(p => `${p.label} ${money(p.value)}`).join(', ')}>
        {parts.filter(p => p.value > 0).map((p, i) => <span key={p.label} className={'seg-' + p.tone} style={{ flexGrow: p.value, ['--i' as string]: i }} title={`${p.label}: ${money(p.value)}`} />)}
      </div>
      <div className="legend">{parts.map(p => <span key={p.label} className={p.value ? '' : 'dim'}><i className={'dot seg-' + p.tone} />{p.label} <b>{money(p.value)}</b></span>)}</div>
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
