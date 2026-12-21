import { describe, expect, it } from 'vitest'
import { chequeList, monthlySales, topBy, weekdaySales } from '../src/lib/insights'
import { translate } from '../src/i18n'
import { addDays, today } from '../src/lib/format'
import type { Voucher } from '../src/lib/types'

const v = (p: Partial<Voucher>): Voucher => ({ id: Math.random().toString(36), type: 'sale', date: today(), status: 'final', totals: { total: 100 }, mode: 'cash', amount: 0, chequeDate: '', ...p }) as Voucher

describe('plan and pack text in Hindi', () => {
  it('translates the renew banner and day counts with their numbers', () => {
    expect(translate('Your free trial ends in 3 days.', 'hi')).toBe('आपका मुफ़्त ट्रायल 3 दिन में ख़त्म हो रहा है।')
    expect(translate('14 days left', 'hi')).toBe('14 दिन बाकी')
    expect(translate('Your subscription has ended. You can still view and export everything. Renew to make new bills.', 'hi')).toContain('सदस्यता ख़त्म')
  })
})

describe('insights', () => {
  it('monthly sales: 12 buckets, returns net out, this month last', () => {
    const rows = monthlySales([v({ totals: { total: 500 } as never }), v({ type: 'sale_return', totals: { total: 200 } as never }), v({ date: addDays(today(), -400) })], 12)
    expect(rows).toHaveLength(12)
    expect(rows[11].key).toBe(today().slice(0, 7))
    expect(rows[11].value).toBe(300)
    expect(rows.reduce((a, r) => a + r.value, 0)).toBe(300) // the 400-day-old bill is outside the window
  })
  it('weekday sales puts Monday first', () => {
    const mon = '2026-12-21' // a Monday
    expect(weekdaySales([v({ date: mon, totals: { total: 70 } as never })])).toEqual([70, 0, 0, 0, 0, 0, 0])
  })
  it('topBy merges, drops zero and ranks', () => {
    const r = topBy([{ key: 'a', label: 'A', value: 5 }, { key: 'b', label: 'B', value: 9 }, { key: 'a', label: 'A', value: 6 }, { key: 'c', label: 'C', value: 0 }], 5)
    expect(r.map(x => [x.key, x.value])).toEqual([['a', 11], ['b', 9]])
  })
  it('cheque list: only open cheques, grouped by date', () => {
    const t = today()
    const rows = chequeList([
      v({ type: 'receipt', mode: 'cheque', chequeDate: addDays(t, -3), amount: 10 }),
      v({ type: 'receipt', mode: 'cheque', chequeDate: t, amount: 20 }),
      v({ type: 'payment', mode: 'cheque', chequeDate: addDays(t, 5), amount: 30 }),
      v({ type: 'receipt', mode: 'cheque', chequeDate: addDays(t, 30), amount: 40 }),
      v({ type: 'receipt', mode: 'cheque', chequeDate: t, chequeDone: true }),
      v({ type: 'receipt', mode: 'cash' }),
      v({ type: 'receipt', mode: 'cheque', chequeDate: t, status: 'cancelled' }),
    ])
    expect(rows.map(r => r.group)).toEqual(['overdue', 'today', 'soon', 'later'])
  })
})

describe('hindi', () => {
  it('translates exact text, keeps surrounding spaces, leaves unknown text alone', () => {
    expect(translate('  Save  ')).toBe('  सहेजें  ')
    expect(translate('Some brand new sentence')).toBe('Some brand new sentence')
  })
  it('fills numbers into patterns', () => {
    expect(translate('3 customers are late')).toBe('3 ग्राहक लेट हैं')
    expect(translate('Last sold 12 days ago')).toBe('12 दिन पहले बिका था')
  })
  it('does not rewrite names that merely start with a UI word', () => {
    expect(translate('New Life Chemist')).toBe('New Life Chemist')
  })
})
