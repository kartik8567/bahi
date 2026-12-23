// Dark or light look. Dark is the default; the choice is kept on this device.
import { useSyncExternalStore } from 'react'

export type Theme = 'dark' | 'light'
const KEY = 'bahi-theme'
const BAR = { dark: '#020817', light: '#ffffff' } // the browser / phone status bar colour

function saved(): Theme {
  try { return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark' } catch { return 'dark' } // private mode: no storage
}

let cur: Theme = saved()
const subs = new Set<() => void>()

/** Put the theme on the page. index.html does the same before the app loads, so there is no flash. */
export function applyTheme(t: Theme = cur) {
  cur = t
  const el = document.documentElement
  if (t === 'light') el.dataset.theme = 'light'
  else delete el.dataset.theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR[t])
}

export function setTheme(t: Theme) {
  try { localStorage.setItem(KEY, t) } catch { /* private mode: lasts until the tab closes */ }
  applyTheme(t)
  subs.forEach(f => f())
}

export const useTheme = (): Theme => useSyncExternalStore(cb => { subs.add(cb); return () => { subs.delete(cb) } }, () => cur)
