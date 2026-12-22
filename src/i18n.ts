// English / हिन्दी. The screens are written in English; this module swaps their text for Hindi
// as it appears on screen (and back), so every screen follows the language switch without
// each one needing its own wiring. Anything without a Hindi entry simply stays in English.
import { useSyncExternalStore } from 'react'
import { HI, HI_PATTERNS } from './i18n-hi'
import { UI_TEXT, usWording } from './i18n-us'
import { region } from './lib/region'

export type Lang = 'en' | 'hi'

const KEY = 'bahi.lang'
function initial(): Lang {
  try {
    const s = localStorage.getItem(KEY)
    if (s === 'en' || s === 'hi') return s
  } catch { /* private mode */ }
  return typeof navigator !== 'undefined' && /^hi\b/i.test(navigator.language) ? 'hi' : 'en'
}

let lang: Lang = initial()
const subs = new Set<() => void>()

export const getLang = () => lang
export const useLang = () => useSyncExternalStore(cb => { subs.add(cb); return () => { subs.delete(cb) } }, () => lang)

export function setLang(l: Lang) {
  if (l === lang) return
  lang = l
  try { localStorage.setItem(KEY, l) } catch { /* ignore */ }
  document.documentElement.lang = l === 'hi' ? 'hi' : 'en'
  retranslateAll()
  subs.forEach(f => f())
}

/** Pick the English or Hindi version of a message built in code (WhatsApp texts and so on). */
export const L = (en: string, hi: string) => (lang === 'hi' ? hi : en)

/** US wording is on while the shop is in the United States and the screen is in English (party -> customer, cheque -> check…). */
let us = false
export function setWording(on: boolean) {
  if (on === us) return
  us = on
  retranslateAll()
}
const active = () => lang === 'hi' || us

/** Date in the chosen language, and in the shop's country when it is English. */
export const locale = () => (lang === 'hi' ? 'hi-IN' : region().locale)

// ---------- translation ----------
const cache = new Map<string, string>()

function lookup(s: string): string | undefined {
  const hit = HI[s]
  if (hit !== undefined) return hit
  for (const [re, f] of HI_PATTERNS) {
    const m = re.exec(s)
    if (m) return f(m, translate)
  }
  return undefined
}

/** What a piece of UI text should read as right now: Hindi, US wording, or unchanged. */
function convert(raw: string, el: Element | null): string {
  if (lang === 'hi') return translate(raw)
  return us ? usWording(raw, !!el?.closest(UI_TEXT)) : raw
}

/** Hindi for a piece of English UI text; the same text back if there is none. Keeps surrounding spaces. */
export function translate(raw: string): string {
  const core = raw.trim()
  if (!core) return raw
  let out = cache.get(core)
  if (out === undefined) {
    out = lookup(core)
    if (out === undefined && core.includes(' · ')) {
      const parts = core.split(' · ').map(translate)
      out = parts.join(' · ')
    }
    if (out === undefined) out = core
    if (cache.size > 4000) cache.clear()
    cache.set(core, out)
  }
  if (out === core) return raw
  const lead = raw.slice(0, raw.indexOf(core))
  const trail = raw.slice(raw.indexOf(core) + core.length)
  return lead + out + trail
}

// ---------- DOM translator ----------
type Rec = { en: string; out: string }
const texts = new WeakMap<Text, Rec>()
const attrs = new WeakMap<Element, Record<string, Rec>>()
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt']
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'SELECT', 'CODE', 'PRE'])

const skipped = (el: Element | null) => !!el?.closest('[data-notranslate],.notranslate') || (!!el && SKIP.has(el.tagName))

function fixText(n: Text) {
  const rec = texts.get(n)
  const cur = n.data
  const en = rec && cur === rec.out ? rec.en : cur // React rewrote it: treat as new English
  if (!active()) {
    if (rec && cur === rec.out) n.data = rec.en
    texts.delete(n)
    return
  }
  if (skipped(n.parentElement)) return
  const out = convert(en, n.parentElement)
  if (out !== en) { texts.set(n, { en, out }); if (n.data !== out) n.data = out }
  else texts.delete(n)
}

function fixAttrs(el: Element) {
  if (skipped(el) && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') return
  if (el.closest('[data-notranslate],.notranslate')) return
  let rec = attrs.get(el)
  for (const a of ATTRS) {
    const cur = el.getAttribute(a)
    if (cur === null) { if (rec) delete rec[a]; continue }
    const r = rec?.[a]
    const en = r && cur === r.out ? r.en : cur
    if (!active()) {
      if (r && cur === r.out) el.setAttribute(a, r.en)
      if (rec) delete rec[a]
      continue
    }
    const out = a === 'placeholder' || a === 'title' || a === 'aria-label' ? convert(en, el.closest(UI_TEXT) ?? el.parentElement ?? el) : en
    if (out !== en) { (rec ??= {})[a] = { en, out }; attrs.set(el, rec); if (cur !== out) el.setAttribute(a, out) }
    else if (rec) delete rec[a]
  }
}

function walk(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) { fixText(root as Text); return }
  if (root.nodeType !== Node.ELEMENT_NODE) return
  const el = root as Element
  if (el.closest('[data-notranslate],.notranslate')) return
  fixAttrs(el)
  const w = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  let n: Node | null = w.nextNode()
  while (n) {
    if (n.nodeType === Node.TEXT_NODE) fixText(n as Text)
    else fixAttrs(n as Element)
    n = w.nextNode()
  }
}

let observer: MutationObserver | null = null
let root: HTMLElement | null = null

function retranslateAll() { if (root) walk(root) }

/** Start translating everything under `el` (call once at startup). */
export function startTranslator(el: HTMLElement) {
  root = el
  document.documentElement.lang = lang === 'hi' ? 'hi' : 'en'
  observer?.disconnect()
  observer = new MutationObserver(muts => {
    if (!active()) {
      // plain English is what React renders; only our own earlier edits need undoing, which setLang already did
      return
    }
    const seen = new Set<Node>()
    for (const m of muts) {
      if (m.type === 'characterData') { if (!seen.has(m.target)) { seen.add(m.target); fixText(m.target as Text) } }
      else if (m.type === 'attributes') { if (!seen.has(m.target)) { seen.add(m.target); fixAttrs(m.target as Element) } }
      else m.addedNodes.forEach(n => { if (!seen.has(n)) { seen.add(n); walk(n) } })
    }
  })
  observer.observe(el, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS })
  walk(el)
}
