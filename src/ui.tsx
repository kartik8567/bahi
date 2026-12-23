import { useEffect, useLayoutEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Meter } from './charts'
import { fmtExpiry, parseExpiry } from './lib/format'
import { fileToJpeg } from './lib/photo'
import { region } from './lib/region'

// ---------- tiny hash router ----------
export function useRoute(): string[] {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const on = () => setHash(location.hash)
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean)
}
export const go = (path: string) => { location.hash = '#/' + path.replace(/^\//, '') }
export const query = (k: string) => new URLSearchParams(location.hash.split('?')[1] ?? '').get(k) ?? ''

// ---------- icons (stroke, 20px) ----------
const P: Record<string, string> = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  bill: 'M6 2h12v20l-3-2-3 2-3-2-3 2zM9 7h6M9 11h6M9 15h4',
  cart: 'M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20 8H6.2M9 20.5h.01M17 20.5h.01',
  box: 'M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  wallet: 'M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l12-4v4M16.5 13.5h.01',
  book: 'M4 4h11a3 3 0 0 1 3 3v14H7a3 3 0 0 1-3-3zM18 17H7a3 3 0 0 0-3 3',
  chart: 'M3 3v18h18M8 16v-5M13 16V8M18 16v-9',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1',
  plus: 'M12 5v14M5 12h14',
  x: 'M18 6 6 18M6 6l12 12',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16M21 21l-4.3-4.3',
  print: 'M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z',
  share: 'M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13',
  trash: 'M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  cloud: 'M17.5 19a4.5 4.5 0 1 0-1.4-8.8A6 6 0 1 0 6 18.9h11.5',
  cloudOff: 'M2 2l20 20M5.8 5.8A6 6 0 0 0 6 18.9h11.5c.6 0 1.1-.1 1.6-.3M21.4 15.8A4.5 4.5 0 0 0 16.1 10.2 6 6 0 0 0 9.6 6.3',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M12 6v6l4 2',
  back: 'M19 12H5M12 19l-7-7 7-7',
  route: 'M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4M18 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4M6 15V9a3 3 0 0 1 3-3h4M18 9v6a3 3 0 0 1-3 3h-4',
  clip: 'M9 3h6v3H9zM8 4.5H6a1 1 0 0 0-1 1V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V5.5a1 1 0 0 0-1-1h-2M9 11h6M9 15h4',
  lock: 'M5 11h14a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1M8 11V7a4 4 0 0 1 8 0v4',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  returns: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  phone: 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2',
  globe: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10',
  refill: 'M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5',
  check: 'M20 6 9 17l-5-5',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10M12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  panel: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2M9 3v18',
  bank: 'M3 21h18M5 21V10M9 21V10M15 21V10M19 21V10M2 10l10-7 10 7',
  more: 'M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2M19 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2M5 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2',
  camera: 'M4 7h3l2-3h6l2 3h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  truck: 'M1 5h13v11H1zM14 9h4l4 4v3h-8zM5.5 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4M18.5 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
  tag: 'M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8M7 7h.01',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  msg: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  trace: 'M12 3v4M12 17v4M5 12H3M21 12h-2M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M12 7a5 5 0 0 1 5 5M7 12a5 5 0 0 0 5 5',
}
export function Icon({ name, size = 18 }: { name: keyof typeof P | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name] ?? ''} />
    </svg>
  )
}

// ---------- layout bits ----------
export function PageHead({ title, sub, actions, back }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; back?: string }) {
  return (
    <header className="page-head">
      <div className="ph-left">
        {back && <button className="btn ghost icon" onClick={() => go(back)} aria-label="Back"><Icon name="back" /></button>}
        <div><h1>{title}</h1>{sub && <p className="sub">{sub}</p>}</div>
      </div>
      {actions && <div className="ph-actions">{actions}</div>}
    </header>
  )
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head"><h2>{title}</h2><button className="btn ghost icon" onClick={onClose} aria-label="Close"><Icon name="x" /></button></div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  )
}

export function Field({ label, children, hint, span }: { label: string; children: ReactNode; hint?: ReactNode; span?: 1 | 2 | 3 | 4 }) {
  return (
    <label className={'field' + (span ? ' span' + span : '')}>
      <span className="lbl">{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><p className="empty-title">{title}</p>{children}</div>
}

/** Expiry as people write it on the box: MM/YY. Stores 'YYYY-MM'. */
export function ExpiryInput({ value, onChange, className }: { value: string; onChange: (v: string) => void; className?: string }) {
  const [text, setText] = useState(fmtExpiry(value))
  const [bad, setBad] = useState(false)
  useEffect(() => { setText(fmtExpiry(value)); setBad(false) }, [value])
  const commit = () => {
    if (!text.trim()) { setBad(false); return onChange('') }
    const p = parseExpiry(text)
    if (p) { setBad(false); setText(fmtExpiry(p)); onChange(p) } else setBad(true)
  }
  return <input className={className} inputMode="numeric" placeholder="MM/YY" aria-label="Expiry (month/year)" aria-invalid={bad} title={bad ? 'Type month and year, like 02/28' : undefined}
    value={text} maxLength={9} onChange={e => { setText(e.target.value); setBad(false); const p = parseExpiry(e.target.value); if (p && e.target.value.replace(/\D/g, '').length >= 4) onChange(p) }}
    onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') commit() }} />
}

/** Shown when a link points at a bill, party or item that is not there (deleted, or an old bookmark). */
export function Missing({ what }: { what: string }) {
  return <div className="empty"><p className="empty-title">We can't find that {what}</p><p>It may have been removed, or the link is old. <a href="#/">Go to home</a>.</p></div>
}

export function Stat({ label, value, tone, sub, onClick, meter }: { label: string; value: ReactNode; tone?: 'good' | 'warn' | 'bad'; sub?: ReactNode; onClick?: () => void; meter?: { value: number; max: number } }) {
  return (
    <button className={'stat' + (tone ? ' ' + tone : '') + (onClick ? ' clickable' : '')} onClick={onClick} disabled={!onClick}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {meter && <Meter value={meter.value} max={meter.max} tone={tone} />}
      {sub && <span className="stat-sub">{sub}</span>}
    </button>
  )
}

// ---------- toast ----------
type ToastMsg = { id: number; text: string; tone?: 'bad' }
let pushToast: (t: ToastMsg) => void = () => {}
export const toast = (text: string, tone?: 'bad') => pushToast({ id: Date.now() + Math.random(), text, tone })
export function Toasts() {
  const [list, setList] = useState<ToastMsg[]>([])
  useEffect(() => {
    pushToast = t => {
      setList(l => [...l, t])
      setTimeout(() => setList(l => l.filter(x => x.id !== t.id)), 3200)
    }
  }, [])
  return <div className="toasts" role="status" aria-live="polite">{list.map(t => <div key={t.id} className={'toast ' + (t.tone ?? '')}><span className="toast-ico" aria-hidden>{t.tone === 'bad' ? '!' : '✓'}</span>{t.text}</div>)}</div>
}

// ---------- search picker (keyboard friendly) ----------
export function Picker<T extends { id: string }>({ items, label, placeholder, render, onPick, onCreate, autoFocus, inputRef, filter }: {
  items: T[]; label: (t: T) => string; placeholder: string; render?: (t: T) => ReactNode
  onPick: (t: T) => void; onCreate?: (text: string) => void; autoFocus?: boolean
  inputRef?: React.RefObject<HTMLInputElement | null>; filter?: (t: T, q: string) => boolean
}) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const own = useRef<HTMLInputElement>(null)
  const ref = inputRef ?? own
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true }, [])
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (q
    ? items.filter(t => filter ? filter(t, q.toLowerCase()) : words.every(w => label(t).toLowerCase().includes(w)))
    : items).slice(0, 40)
  const choose = (t: T) => { onPick(t); setQ(''); setOpen(false); setHi(0) }
  const box = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const [pos, setPos] = useState<{ left: number; width: number; top?: number; bottom?: number; max: number } | null>(null)
  const showList = open && (matches.length > 0 || !!(onCreate && q))
  // Place the list from the input's position on screen (it lives in a portal, so no scroll box can clip it).
  useLayoutEffect(() => {
    if (!showList) return
    const place = () => {
      const r = box.current?.getBoundingClientRect(); if (!r) return
      const below = window.innerHeight - r.bottom - 12, above = r.top - 12
      const up = below < 220 && above > below
      setPos(up ? { left: r.left, width: r.width, bottom: window.innerHeight - r.top + 4, max: Math.min(340, above) }
                : { left: r.left, width: r.width, top: r.bottom + 4, max: Math.min(340, Math.max(below, 160)) })
    }
    place()
    window.addEventListener('scroll', place, true); window.addEventListener('resize', place)
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  }, [showList, matches.length])
  // Keep the highlighted row in view while using the arrow keys.
  useEffect(() => { listRef.current?.querySelector('li.hi')?.scrollIntoView({ block: 'nearest' }) }, [hi, showList])
  return (
    <div className="picker" ref={box}>
      <div className="picker-input"><Icon name="search" size={16} />
        <input ref={ref} value={q} placeholder={placeholder} autoFocus={autoFocus}
          onChange={e => { setQ(e.target.value); setOpen(true); setHi(0) }}
          onFocus={() => { if (mounted.current) setOpen(true) }} onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, matches.length - (onCreate && q ? 0 : 1))) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)) }
            if (e.key === 'Enter') {
              e.preventDefault()
              if (matches[hi]) choose(matches[hi])
              else if (onCreate && q) { onCreate(q); setQ(''); setOpen(false) }
            }
            if (e.key === 'Escape') setOpen(false)
          }} />
      </div>
      {showList && pos && createPortal(
        <ul className="picker-list" role="listbox" ref={listRef} style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.max }}>
          {matches.map((t, i) => (
            <li key={t.id} role="option" aria-selected={i === hi} className={i === hi ? 'hi' : ''}
              onMouseDown={e => { e.preventDefault(); choose(t) }} onMouseEnter={() => setHi(i)}>
              {render ? render(t) : label(t)}
            </li>
          ))}
          {onCreate && q && (
            <li className={'create' + (hi === matches.length ? ' hi' : '')} onMouseDown={e => { e.preventDefault(); onCreate(q); setQ(''); setOpen(false) }}>
              <Icon name="plus" size={14} /> Add “{q}”
            </li>
          )}
        </ul>, document.body)}
    </div>
  )
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: [T, string][] }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}
    </div>
  )
}

/** Take a photo with the phone (or pick a picture); it is shrunk before it is kept. */
export function PhotoInput({ value, onChange, label = 'Add a photo' }: { value: string; onChange: (v: string) => void; label?: string }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div className="photo-in">
      {value
        ? <><img src={value} alt="Attached" /><button type="button" className="btn sm ghost" onClick={() => onChange('')}>Remove photo</button></>
        : <button type="button" className="btn sm" onClick={() => ref.current?.click()}><Icon name="camera" size={15} /> {label}</button>}
      <input ref={ref} type="file" accept="image/*" capture="environment" hidden
        onChange={async e => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { onChange(await fileToJpeg(f)) } catch (err) { toast((err as Error).message, 'bad') } }} />
    </div>
  )
}

export const numIn = (v: string) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0 }

/**
 * A typed number that shows exactly what was typed while the field has focus. Without this, "12." or "0.5" lose the
 * decimal point as they are typed, and a value that is saved before it is shown again can drop a digit.
 * zero: show 0 instead of an empty field. empty: report an empty field as null instead of 0.
 */
export function NumInput({ value, onChange, zero, empty, ...rest }: { value: number | null; onChange: (n: number | null) => void; zero?: boolean; empty?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [text, setText] = useState<string | null>(null)
  const shown = text ?? (value === null || (value === 0 && !zero) ? '' : String(value))
  return <input inputMode="decimal" {...rest} value={shown}
    onFocus={e => { setText(shown); e.target.select() }}
    onChange={e => { const t = e.target.value.replace(/[^0-9.]/g, ''); setText(t); onChange(t === '' ? (empty ? null : 0) : numIn(t)) }}
    onBlur={() => setText(null)} />
}

/** Tax rate picker: the country's usual rates, or a free number where rates vary by place (US sales tax). */
export function TaxRate({ value, onChange, className }: { value: number; onChange: (n: number) => void; className?: string }) {
  const r = region()
  if (r.freeRate) return <input className={className ?? 'w-sm'} type="number" step="any" min={0} value={value || ''} placeholder="0" onChange={e => onChange(numIn(e.target.value))} />
  const opts = r.rates.includes(value) ? r.rates : [...r.rates, value].sort((a, b) => b - a)
  return <select className={className} value={value} onChange={e => onChange(numIn(e.target.value))}>{opts.map(g => <option key={g} value={g}>{g}</option>)}</select>
}
