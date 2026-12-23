// Reading a customer's order from the message they sent.
//
// Customers of a small distributor do not use portals: they text "the usual plus 6 of the lavender" or
// "5 cs basmati 10lb, 2 chickpeas". Someone then retypes that into an order. This file does the retyping:
// it splits the message into lines, works out the quantity and the item for each, and says how sure it is.
// A person always approves the result before it becomes an order. Nothing here needs the internet.
import type { Item, Party, Voucher } from './types'

export type Usual = { itemId: string; times: number; lastQty: number; medianQty: number }
export type Confidence = 'sure' | 'check' | 'none'
export type ParsedLine = {
  raw: string // the piece of the message this line came from
  phrase: string // the words that named the item; learned as this customer's name for it
  itemId: string // '' when nothing matched
  qty: number // in the item's own unit
  packs: number // cases ordered, 0 when ordered loose
  confidence: Confidence
  why: string // what a person should check
  alts: string[] // other item ids that could fit
}
export type ParsedOrder = { lines: ParsedLine[]; notes: string[]; usual: boolean; dropped: string[] }

// ---------- words ----------
const STOP = new Set(['of', 'the', 'a', 'an', 'and', 'pls', 'please', 'plz', 'need', 'needs', 'want', 'send', 'get', 'give', 'me', 'us', 'for', 'some', 'more', 'also', 'add', 'order', 'thanks', 'thank', 'thx', 'you',
  'hi', 'hello', 'hey', 'can', 'i', 'we', 'could', 'would', 'like', 'to', 'have', 'in', 'my', 'our', 'is', 'this', 'that', 'with', 'plus', 'x', 'qty', 'quantity', 'morning', 'good', 'again', 'time', 'week',
  'so', 'much', 'very', 'lot', 'all', 'it', 'be', 'will', 'ok', 'okay', 'great', 'best', 'regards', 'sir', 'team', 'from', 'at', 'on', 'by', 'if', 'possible', 'when', 'as', 'soon', 'there', 'just', 'here', 'do', 'are'])
const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, couple: 2, pair: 2 }
const PACK_WORDS = new Set(['case', 'cs', 'ctn', 'carton', 'box', 'bx', 'crate', 'cse'])
const DOZEN_WORDS = new Set(['dozen', 'dz', 'doz'])
const EACH_WORDS = new Set(['ea', 'each', 'pc', 'pcs', 'piece', 'unit', 'single', 'bag', 'bottle', 'btl', 'jug', 'can', 'jar', 'pack', 'pk', 'pkt', 'packet', 'tub', 'roll', 'sack', 'pail', 'tray'])
/** Words that describe a size ("20 lb", "32 oz"), so the number in front of them is not a quantity. */
const SIZE_WORDS = new Set(['lb', 'oz', 'kg', 'g', 'gm', 'ml', 'l', 'ltr', 'liter', 'litre', 'gal', 'gallon', 'ct', 'inch', 'in', 'ft', 'mm', 'cm', 'qt', 'pt', 'floz'])
const SAME: Record<string, string> = { lbs: 'lb', pound: 'lb', pounds: 'lb', ounce: 'oz', ounces: 'oz', count: 'ct', cases: 'case', packs: 'pack', pk: 'pack', pks: 'pack', gms: 'g', gram: 'g', grams: 'g', kgs: 'kg', liters: 'l', litres: 'l', gallons: 'gal', boxes: 'box', dozens: 'dozen' }
const NOTE_WORDS = /\b(deliver|delivery|tomorrow|today|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|asap|urgent|before|after|am|pm|noon|call|invoice|check|cheque|pay|payment|po|door|dock)\b/

const clean = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[’'`]/g, '').replace(/&/g, ' and ')
const isNum = (t: string) => /^\d+(\.\d+)?$/.test(t)
const stem = (t: string) => SAME[t] ?? (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t)

/** "20lb Basmati-Rice x5" -> ['20', 'lb', 'basmati', 'rice', 'x', '5'] */
export function words(s: string): string[] {
  return clean(s).replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, '$1 $2').split(/[^a-z0-9.]+/).map(t => t.replace(/^\.+|\.+$/g, '')).filter(Boolean).map(stem)
}
/** What a customer's phrase is stored under when it is learned. */
export const aliasKey = (phrase: string) => words(phrase).filter(w => !STOP.has(w)).join(' ')

// ---------- matching words to an item ----------
type Indexed = { item: Item; name: string[]; extra: string[]; nums: Set<string> }
export type Catalog = { rows: Indexed[]; byId: Map<string, Item> }

export function catalog(items: Item[]): Catalog {
  const rows = items.filter(i => !i.deleted).map(item => {
    const name = words(item.name)
    return { item, name, extra: [...words(item.company), ...words(item.category), ...words(item.sku)], nums: new Set(name.filter(isNum)) }
  })
  return { rows, byId: new Map(items.map(i => [i.id, i])) }
}

function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      best = Math.min(best, cur[j])
    }
    if (best > max) return max + 1
    prev = cur
  }
  return prev[b.length]
}
/** How alike two words are, 0 to 1. Numbers only match themselves. */
function alike(q: string, t: string): number {
  if (q === t) return 1
  if (isNum(q) || isNum(t)) return 0
  if (q.length >= 3 && (t.startsWith(q) || q.startsWith(t)) && Math.min(q.length, t.length) >= 3) return 0.85
  if (q.length >= 4 && editDistance(q, t, 1) <= 1) return 0.75
  if (q.length >= 7 && editDistance(q, t, 2) <= 2) return 0.6
  return 0
}
const weight = (w: string) => (isNum(w) ? 0.7 : SIZE_WORDS.has(w) || EACH_WORDS.has(w) || PACK_WORDS.has(w) ? 0.3 : 1)

/** How well the customer's words fit one item, 0 to 1. */
export function fit(query: string[], row: Indexed, usual: boolean): number {
  if (!query.length) return 0
  let got = 0, total = 0, clash = 0
  const hit = new Set<number>()
  for (const q of query) {
    const w = weight(q)
    total += w
    let best = 0, at = -1
    row.name.forEach((t, i) => { const s = alike(q, t); if (s > best) { best = s; at = i } })
    if (best < 0.6) for (const t of row.extra) best = Math.max(best, alike(q, t) * 0.7)
    if (at >= 0 && best >= 0.6) hit.add(at)
    // "10 lb" asked for, but this is the 20 lb bag
    if (isNum(q) && best === 0 && row.nums.size > 0) clash += 0.35
    got += w * best
  }
  const said = total ? got / total : 0
  const named = row.name.filter(t => weight(t) === 1)
  const covered = named.length ? named.filter(t => [...hit].some(i => row.name[i] === t)).length / named.length : 0
  return Math.max(0, Math.min(1, 0.8 * said + 0.2 * covered + (usual ? 0.1 : 0) - clash))
}

export type Match = { itemId: string; score: number }
export function matchItems(phrase: string[], cat: Catalog, usual: Map<string, Usual>): Match[] {
  const q = phrase.filter(w => !STOP.has(w))
  if (!q.length) return []
  return cat.rows.map(r => ({ itemId: r.item.id, score: fit(q, r, usual.has(r.item.id)) })).filter(m => m.score >= 0.3).sort((a, b) => b.score - a.score).slice(0, 5)
}

// ---------- the customer's habits ----------
/** What this customer buys and in what quantity, from their past invoices (newest first). */
export function usualFrom(bills: Voucher[]): Map<string, Usual> {
  const qtys = new Map<string, number[]>()
  for (const b of [...bills].sort((x, y) => y.date.localeCompare(x.date) || y.updatedAt - x.updatedAt)) {
    const perItem = new Map<string, number>()
    for (const l of b.lines) if (!l.svc) perItem.set(l.itemId, (perItem.get(l.itemId) ?? 0) + l.qty)
    for (const [id, q] of perItem) qtys.set(id, [...(qtys.get(id) ?? []), q])
  }
  const out = new Map<string, Usual>()
  for (const [itemId, list] of qtys) {
    const sorted = [...list].sort((a, b) => a - b)
    out.set(itemId, { itemId, times: list.length, lastQty: list[0], medianQty: sorted[Math.floor(sorted.length / 2)] })
  }
  return out
}
/** The lines of their most recent invoice, without fees. This is what "the usual" means. */
export function lastOrderLines(bills: Voucher[]): { itemId: string; qty: number }[] {
  const last = [...bills].sort((x, y) => y.date.localeCompare(x.date) || y.updatedAt - x.updatedAt)[0]
  if (!last) return []
  const m = new Map<string, number>()
  for (const l of last.lines) if (!l.svc && l.qty > 0) m.set(l.itemId, (m.get(l.itemId) ?? 0) + l.qty)
  return [...m].map(([itemId, qty]) => ({ itemId, qty }))
}

// ---------- reading the message ----------
const USUAL_RE = /\b(the\s+)?(usual|regular)(\s+order)?\b|\bsame\s+(order\s+)?as\s+(last|before|usual|always)(\s+(time|week|order))?\b|\brepeat(\s+(the|my|our))?(\s+(last|previous))?\s+order\b|\bsame\s+order\b|\bsame\s+as\s+last\b/
const DROP_RE = /^\s*(no|not|without|skip|minus|except|hold|leave out|drop|remove)\b/

/** Break a message into the pieces that each name one thing. */
export function pieces(text: string): string[] {
  const t = text.replace(/\r/g, '').replace(/[•·▪●■]/g, '\n').replace(/[–—]/g, '-')
  // a new line, a semicolon or the end of a sentence starts a new piece ("no ghee. Deliver Friday")
  const lines = t.split(/\n|;|(?<=[a-zA-Z!?])[.!?]+\s+/).map(s => s.trim()).filter(Boolean)
  // a numbered list (1. 2. 3.) is a list, not three quantities: the numbers must run 1, 2, 3 down the message
  const marks = lines.map(l => /^(\d+)[.)]\s+\S/.exec(l)?.[1]).filter(Boolean)
  const numbered = marks.length > 1 && marks.every((m, i) => Number(m) === i + 1)
  const out: string[] = []
  for (const line of lines) {
    const body = numbered ? line.replace(/^\d+[.)]\s+/, '') : line
    // commas between things, but not inside 1,000; "and" / "plus" / "+" only when a quantity follows
    for (const part of body.split(/,(?!\d{3}\b)|\s+(?:and|plus|\+|&)\s+(?=(?:\d|one\b|two\b|three\b|four\b|five\b|six\b|seven\b|eight\b|nine\b|ten\b|a\s+(?:case|box|dozen)|half\b|no\b|skip\b|without\b))/i)) {
      const p = part.trim().replace(/^[-*]\s*/, '')
      if (p) out.push(p)
    }
  }
  return out
}

type Try = { n: number; unit: 'pack' | 'dozen' | 'each' | ''; phrase: string[]; given: boolean; edge: boolean; size?: boolean }
/** Every sensible way to read "how many of what" from one piece. */
function readings(piece: string): Try[] {
  const w = words(piece)
  const out: Try[] = []
  const rest = (skip: Set<number>) => w.filter((_, i) => !skip.has(i))
  for (let i = 0; i < w.length; i++) {
    let n: number | null = null
    const skip = new Set<number>([i])
    if (isNum(w[i])) n = Number(w[i])
    else if (NUM_WORDS[w[i]] !== undefined) n = NUM_WORDS[w[i]]
    else if (w[i] === 'half' && DOZEN_WORDS.has(w[i + 1] ?? '')) { n = 6; skip.add(i + 1) }
    else if ((w[i] === 'a' || w[i] === 'an') && (PACK_WORDS.has(w[i + 1] ?? '') || DOZEN_WORDS.has(w[i + 1] ?? ''))) n = 1
    if (n === null || n <= 0 || n > 100000) continue
    const next = w[i + 1] ?? '', prev = w[i - 1] ?? ''
    // "20 lb" is nearly always a size, not a quantity; kept as a weak reading for "2 gal bleach"
    if (isNum(w[i]) && SIZE_WORDS.has(next)) { out.push({ n, unit: '', phrase: rest(skip), given: true, edge: false, size: true }); continue }
    let unit: Try['unit'] = ''
    if (n === 6 && skip.has(i + 1)) unit = 'each'
    else if (PACK_WORDS.has(next)) { unit = 'pack'; skip.add(i + 1) }
    else if (DOZEN_WORDS.has(next)) { unit = 'dozen'; skip.add(i + 1) }
    else if (EACH_WORDS.has(next)) { unit = 'each'; skip.add(i + 1) }
    else if (PACK_WORDS.has(prev) && i === w.length - 1) { unit = 'pack'; skip.add(i - 1) } // "basmati cases 5"
    if (prev === 'x') skip.add(i - 1)
    if (next === 'x' && !skip.has(i + 1)) skip.add(i + 1)
    out.push({ n, unit, phrase: rest(skip), given: true, edge: Math.min(...skip) === 0 || Math.max(...skip) === w.length - 1 })
  }
  out.push({ n: 1, unit: '', phrase: w, given: false, edge: true })
  return out
}

function quantity(t: Try, item: Item, usual: Usual | undefined): { qty: number; packs: number; why: string } {
  const pack = item.packSize && item.packSize > 1 ? item.packSize : 0
  if (!t.given) return usual ? { qty: usual.lastQty, packs: 0, why: 'No quantity in the message: used what they took last time' } : { qty: 1, packs: 0, why: 'No quantity in the message' }
  if (t.unit === 'dozen') return { qty: t.n * 12, packs: 0, why: '' }
  if (t.unit === 'pack') return pack ? { qty: t.n * pack, packs: t.n, why: '' } : { qty: t.n, packs: 0, why: PACK_WORDS.has(stem(item.unit.toLowerCase())) ? '' : `No case size is set for this item: counted as ${t.n} ${item.unit}` }
  if (t.unit === 'each' || !pack || !usual) return { qty: t.n, packs: 0, why: '' }
  // no unit said, and the item comes in cases: go with whichever is nearer to what they normally take
  const far = (q: number) => Math.abs(Math.log(q / Math.max(usual.medianQty, 0.01)))
  return far(t.n * pack) < far(t.n) ? { qty: t.n * pack, packs: t.n, why: `Read as ${t.n} ${item.packUnit || 'case'}${t.n === 1 ? '' : 's'}, like their past orders` } : { qty: t.n, packs: 0, why: '' }
}

function readPiece(piece: string, cat: Catalog, usual: Map<string, Usual>, aliases: Record<string, string>): ParsedLine | null {
  type Cand = { t: Try; matches: Match[]; score: number }
  let best: Cand | null = null
  const all: Cand[] = []
  for (const t of readings(piece)) {
    const key = t.phrase.filter(x => !STOP.has(x)).join(' ')
    if (!key) continue
    const known = aliases[key]
    const matches = known && cat.byId.has(known) ? [{ itemId: known, score: 1 }] : matchItems(t.phrase, cat, usual)
    // a reading with a stated quantity at the start or end beats one that treats every number as part of the name
    const score = (matches[0]?.score ?? 0) + (t.size ? -0.05 : t.given ? (t.edge ? 0.06 : 0.02) : 0) + (t.unit ? 0.04 : 0) + (known ? 1 : 0)
    all.push({ t, matches, score })
    if (!best || score > best.score) best = { t, matches, score }
  }
  if (!best) return null
  // nothing fits any item: keep the quantity they wrote, so the person only has to pick the item
  if ((best.matches[0]?.score ?? 0) < 0.45) best = all.find(c => c.t.given && c.t.edge) ?? all.find(c => c.t.given && !c.t.size) ?? best
  const { t, matches } = best
  const phrase = t.phrase.filter(x => !STOP.has(x)).join(' ')
  const top = matches[0]
  if (!top || top.score < 0.45) return { raw: piece, phrase, itemId: '', qty: t.given ? t.n : 1, packs: 0, confidence: 'none', why: 'No item with that name', alts: matches.map(m => m.itemId) }
  const item = cat.byId.get(top.itemId)!
  const q = quantity(t, item, usual.get(item.id))
  const close = matches[1] && top.score - matches[1].score < 0.075
  const sure = top.score >= 0.68 && !close
  const why = q.why || (close ? `Could also be ${cat.byId.get(matches[1].itemId)?.name}` : sure ? '' : 'Loose match: check the item')
  return { raw: piece, phrase, itemId: item.id, qty: q.qty, packs: q.packs, confidence: sure && !q.why ? 'sure' : 'check', why, alts: matches.slice(1).map(m => m.itemId) }
}

/** Read a whole message. `bills` are this customer's past invoices; `aliases` the words they have used before. */
export function parseOrder(text: string, items: Item[], bills: Voucher[] = [], aliases: Party['aliases'] = {}): ParsedOrder {
  const cat = catalog(items.filter(i => !i.service))
  const usual = usualFrom(bills)
  const out: ParsedOrder = { lines: [], notes: [], usual: false, dropped: [] }
  let body = text
  if (USUAL_RE.test(clean(text))) {
    out.usual = true
    for (const l of lastOrderLines(bills)) {
      const it = cat.byId.get(l.itemId)
      if (it) out.lines.push({ raw: 'the usual', phrase: '', itemId: it.id, qty: l.qty, packs: it.packSize && it.packSize > 1 && l.qty % it.packSize === 0 ? l.qty / it.packSize : 0, confidence: 'sure', why: '', alts: [] })
    }
    body = clean(text).replace(new RegExp(USUAL_RE, 'g'), '\n')
    if (!out.lines.length) out.notes.push('They asked for the usual, but there is no earlier invoice to copy.')
  }
  for (const piece of pieces(body)) {
    const plain = clean(piece)
    if (DROP_RE.test(plain)) {
      const line = readPiece(plain.replace(DROP_RE, ''), cat, usual, aliases ?? {})
      const at = line?.itemId ? out.lines.findIndex(l => l.itemId === line.itemId) : -1
      if (at >= 0) { out.dropped.push(cat.byId.get(line!.itemId)!.name); out.lines.splice(at, 1) } else out.notes.push(piece)
      continue
    }
    const meaningful = words(piece).filter(w => !STOP.has(w))
    if (!meaningful.length) continue // "hi", "thanks"
    const line = readPiece(piece, cat, usual, aliases ?? {})
    if (!line) continue
    if (!line.itemId && (NOTE_WORDS.test(plain) || !meaningful.some(isNum))) { if (NOTE_WORDS.test(plain) || meaningful.length > 2) out.notes.push(piece); continue }
    // the same item twice (once in "the usual", once named): the named quantity is added on top
    const same = line.itemId ? out.lines.find(l => l.itemId === line.itemId) : undefined
    if (same) { same.qty += line.qty; same.packs = same.packs && line.packs ? same.packs + line.packs : 0; same.raw += ' + ' + line.raw; if (line.confidence !== 'sure') { same.confidence = 'check'; same.why = line.why } }
    else out.lines.push(line)
  }
  return out
}
