import { describe, expect, it } from 'vitest'
import { aliasKey, parseOrder, pieces, words } from '../src/lib/intake'
import type { Item, Line, Voucher } from '../src/lib/types'

const item = (id: string, name: string, unit: string, pack = 0, company = '', extra: Partial<Item> = {}): Item => ({ id, updatedAt: 1, deviceId: 'd', name, sku: '', barcode: '', hsn: '', gstRate: 0, unit, company,
  category: '', mrp: 0, purchaseRate: 1, saleRate: 2, wholesaleRate: 1.5, reorderLevel: 0, rack: '', trackBatch: false, ...(pack ? { packSize: pack, packUnit: 'case' } : {}), ...extra })

const ITEMS = [
  item('rice20', 'Basmati rice 20 lb', 'bag', 0, 'Golden Harvest'), item('rice10', 'Basmati rice 10 lb', 'bag', 4, 'Golden Harvest'),
  item('flour', 'Whole wheat flour 20 lb', 'bag'), item('lentils', 'Red lentils 4 lb', 'bag', 8), item('oil', 'Vegetable oil 35 lb jug', 'each'),
  item('ghee', 'Ghee 32 oz', 'each', 12), item('turmeric', 'Turmeric powder 14 oz', 'each', 12), item('chick', 'Chickpeas canned 15 oz', 'each', 24),
  item('paratha', 'Frozen paratha 5 ct', 'pack', 20), item('paneer', 'Paneer 14 oz', 'each', 12), item('soda', 'Soda 12 pack', 'each', 2),
  item('candy', 'Mango candy 8 oz', 'each', 24), item('trays', 'Foil trays 10 ct', 'pack', 20), item('bleach', 'Bleach 1 gal', 'each', 4),
  item('fee', 'Delivery fee', 'each', 0, '', { service: true }),
]
const line = (itemId: string, qty: number, svc = false): Line => ({ itemId, name: '', hsn: '', unit: '', batchId: '', batchNo: '', expiry: '', mrp: 0, qty, free: 0, rate: 1, discPct: 0, gstRate: 0, taxable: 0, tax: 0, amount: 0, ...(svc ? { svc: true } : {}) })
const bill = (date: string, lines: Line[]): Voucher => ({ id: 'v' + date, updatedAt: 1, deviceId: 'd', type: 'sale', no: 'INV-' + date, date, partyId: 'p', partyName: 'P', partyGstin: '', channel: 'b2b', interState: false, placeOfSupply: '',
  taxInclusive: false, lines, totals: { gross: 0, discount: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, roundOff: 0, total: 0 }, paid: 0, mode: 'credit', ref: '', chequeDate: '', category: '', amount: 0, notes: '', status: 'final' })

const one = (text: string, bills: Voucher[] = [], aliases: Record<string, string> = {}) => parseOrder(text, ITEMS, bills, aliases).lines[0]

describe('reading a text order', () => {
  it('splits words and pieces the way people type', () => {
    expect(words('20lb Basmati-Rice x5')).toEqual(['20', 'lb', 'basmati', 'rice', 'x', '5'])
    expect(pieces('5 cs basmati 10lb and 2 cases chickpeas; salt and pepper chips x 3')).toEqual(['5 cs basmati 10lb', '2 cases chickpeas', 'salt and pepper chips x 3'])
    expect(pieces('1. Rice - 2\n2. Ghee - 4')).toEqual(['Rice - 2', 'Ghee - 4'])
    expect(aliasKey('6 of the Lavender!')).toBe('6 lavender')
  })

  it('tells a quantity from a size', () => {
    expect(one('5 cs basmati 10lb')).toMatchObject({ itemId: 'rice10', qty: 20, packs: 5, confidence: 'sure' })
    expect(one('basmati 20 lb x 3')).toMatchObject({ itemId: 'rice20', qty: 3, confidence: 'sure' })
    expect(one('3 x 20lb basmati')).toMatchObject({ itemId: 'rice20', qty: 3 })
    expect(one('soda 12 pack - 6')).toMatchObject({ itemId: 'soda', qty: 6 })
    expect(one('12 packs paratha')).toMatchObject({ itemId: 'paratha', qty: 12, packs: 0 })
    expect(one('2 gal bleach')).toMatchObject({ itemId: 'bleach', qty: 2 })
    expect(one('20 lb flour')).toMatchObject({ itemId: 'flour', qty: 1 })
  })

  it('understands cases, dozens and number words', () => {
    expect(one('2 cases chickpeas')).toMatchObject({ itemId: 'chick', qty: 48, packs: 2 })
    expect(one('ghee x2 cases')).toMatchObject({ itemId: 'ghee', qty: 24, packs: 2 })
    expect(one('a case of turmeric')).toMatchObject({ itemId: 'turmeric', qty: 12, packs: 1 })
    expect(one('half dozen paneer')).toMatchObject({ itemId: 'paneer', qty: 6 })
    expect(one('two dozen mango candy')).toMatchObject({ itemId: 'candy', qty: 24 })
    expect(one('three cans of chickpeas')).toMatchObject({ itemId: 'chick', qty: 3, packs: 0 })
  })

  it('survives typos and flags what a person should check', () => {
    expect(one('basmti rice 20lb 4')).toMatchObject({ itemId: 'rice20', qty: 4, confidence: 'sure' })
    expect(one('chikpeas 3 cs')).toMatchObject({ itemId: 'chick', qty: 72 })
    expect(one('tumeric 2')).toMatchObject({ itemId: 'turmeric', qty: 2 })
    const vague = one('4 rice')
    expect(vague.confidence).toBe('check')
    expect(['rice20', 'rice10']).toContain(vague.itemId)
    expect(vague.alts.length).toBeGreaterThan(0)
    expect(one('5 saffron')).toMatchObject({ itemId: '', qty: 5, confidence: 'none' })
  })

  it("uses the customer's own history to settle doubt", () => {
    const bills = [bill('2026-12-01', [line('rice20', 10), line('ghee', 24), line('fee', 1, true)]), bill('2026-12-10', [line('rice20', 15), line('ghee', 24), line('lentils', 16)])]
    // they only ever buy the 20 lb bag
    expect(one('4 rice', bills)).toMatchObject({ itemId: 'rice20', qty: 4, confidence: 'sure' })
    // no unit said: "2 ghee" is read as 2 cases because they always take 24
    const g = one('2 ghee', bills)
    expect(g).toMatchObject({ itemId: 'ghee', qty: 24, packs: 2, confidence: 'check' })
    expect(g.why).toMatch(/2 cases/)
    // no quantity at all: last time's quantity, flagged
    expect(one('lentils', bills)).toMatchObject({ itemId: 'lentils', qty: 16, confidence: 'check' })
  })

  it('expands "the usual", adds extras and drops what they do not want', () => {
    const bills = [bill('2026-12-01', [line('rice20', 10), line('ghee', 24)]), bill('2026-12-10', [line('rice20', 15), line('ghee', 12), line('lentils', 16), line('fee', 1, true)])]
    const r = parseOrder('Hi! The usual plus 6 paneer, no ghee. Deliver before 10am tomorrow, thanks', ITEMS, bills)
    expect(r.usual).toBe(true)
    expect(r.lines.map(l => [l.itemId, l.qty])).toEqual([['rice20', 15], ['lentils', 16], ['paneer', 6]])
    expect(r.dropped).toEqual(['Ghee 32 oz'])
    expect(r.notes.join(' ')).toMatch(/before 10am tomorrow/i)
    // an extra of something already in the usual is added on top
    expect(parseOrder('same as last time and 5 more rice 20lb', ITEMS, bills).lines.find(l => l.itemId === 'rice20')?.qty).toBe(20)
    expect(parseOrder('the usual', ITEMS, []).notes[0]).toMatch(/no earlier invoice/)
  })

  it("learns a customer's own names for things", () => {
    expect(one('6 of the lavender').itemId).toBe('')
    expect(one('6 of the lavender', [], { lavender: 'candy' })).toMatchObject({ itemId: 'candy', qty: 6, confidence: 'sure', phrase: 'lavender' })
  })

  it('reads a whole message with a greeting, a list and a note', () => {
    const r = parseOrder('Good morning, can I get\n1. Basmati rice 20 lb – 20 bag\n2. Ghee 32 oz – 24 each\n3. foil trays 2 cs\nThanks so much', ITEMS)
    expect(r.lines.map(l => [l.itemId, l.qty])).toEqual([['rice20', 20], ['ghee', 24], ['trays', 40]])
    expect(r.notes).toEqual([])
    expect(parseOrder('', ITEMS).lines).toEqual([])
    // a fee is never matched from a message
    expect(parseOrder('1 delivery fee', ITEMS).lines[0]?.itemId ?? '').toBe('')
  })
})
