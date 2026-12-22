// Imports spreadsheets shaped like the ones wholesalers really keep (title lines, odd headers, totals, percentages as fractions),
// then checks the numbers that matter: what was picked up, stock on hand, what each customer owes.
import 'fake-indexeddb/auto'
import * as XLSX from 'xlsx'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../src/lib/db'
import { defaultBusiness, starterItems, INDUSTRIES } from '../src/lib/industry'
import { importWorkbook, sheetRows } from '../src/lib/io'
import { packText } from '../src/lib/format'
import { saveRecord } from '../src/lib/db'
import type { Industry } from '../src/lib/types'

const file = (name: string, sheets: Record<string, unknown[][]>) => {
  const wb = XLSX.utils.book_new()
  for (const [n, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), n)
  return new File([XLSX.write(wb, { type: 'array', bookType: 'xlsx' })], name)
}
async function reset(industry: Industry) {
  await Promise.all(db.tables.map(t => t.clear()))
  await saveRecord('business', { ...defaultBusiness(industry), name: 'Test Traders', stateCode: '05' })
}
const stockOf = async (name: string) => {
  const it = (await db.items.toArray()).find(i => i.name === name)!
  return (await db.stock.where('itemId').equals(it.id).toArray()).reduce((a, s) => a + s.qty, 0)
}

beforeEach(() => reset('pharma'))

describe('importing a pharma stock report the way it comes out of the old software', () => {
  const sheet = [
    ['SHREE GANESH MEDICAL AGENCIES'], ['Stock Report as on 20-12-2026'], [],
    ['Item Code', 'Product Name', 'Mfg', 'Pack', 'Batch', 'Exp', 'M.R.P.', 'Pur Rate', 'Closing Stock', 'GST%', 'HSN'],
    ['P001', 'Paracetamol 650 Tab', 'Sunrise Labs', '15s', 'PCM2401', '03/28', 33.5, 19.2, 200, 0.05, 30049099],
    ['P002', 'Azithromycin 500 Tab', 'Medivia', '3s', 'AZ5012', '2027-11', '₹119.50', '68', '150', '5%', '30042019'],
    ['P003', 'Cough Syrup 100ml', 'Kavach', '', '', '', 118, 61, 0, 5, 30049011],
    [], ['Total', '', '', '', '', '', '', '', 350],
  ]
  it('finds the header row, ignores the title lines and the Total row', () => {
    const rows = sheetRows(sheet)
    expect(rows).toHaveLength(3)
    expect(Object.keys(rows[0])[1]).toBe('Product Name')
  })
  it('imports names (not the item code), GST as a whole percent, HSN as text, and opening stock', async () => {
    const r = await importWorkbook(file('stock.xlsx', { Stock: sheet }))
    expect(r).toEqual({ items: 3, updated: 0, parties: 0, skipped: 0 })
    const items = await db.items.toArray()
    expect(items.map(i => i.name).sort()).toEqual(['Azithromycin 500 Tab', 'Cough Syrup 100ml', 'Paracetamol 650 Tab'])
    const para = items.find(i => i.name.startsWith('Paracetamol'))!
    expect(para.gstRate).toBe(5) // Excel stored 5% as 0.05
    expect(items.find(i => i.name.startsWith('Azithro'))!.gstRate).toBe(5) // typed "5%"
    expect(para.hsn).toBe('30049099')
    expect(para.packSize || 0).toBe(0) // the "Pack" column says 15s (tablets in a strip), not units in a case
    expect(para.mrp).toBe(33.5)
    expect(items.find(i => i.name.startsWith('Azithro'))!.mrp).toBe(119.5) // "₹119.50" as text
    expect(await stockOf('Paracetamol 650 Tab')).toBe(200)
    expect(await stockOf('Azithromycin 500 Tab')).toBe(150)
    expect(await stockOf('Cough Syrup 100ml')).toBe(0)
    const b = (await db.batches.toArray()).find(x => x.batchNo === 'PCM2401')!
    expect(b.expiry).toBe('2028-03') // "03/28"
  })
  it('importing the same sheet twice does not double anything', async () => {
    await importWorkbook(file('stock.xlsx', { Stock: sheet }))
    const again = await importWorkbook(file('stock.xlsx', { Stock: sheet }))
    expect(again.items).toBe(0)
    expect(again.updated).toBe(3)
    expect(await stockOf('Paracetamol 650 Tab')).toBe(200) // opening stock is not added a second time
    expect(await db.items.count()).toBe(3)
  })
})

describe('the starter list and then your own sheet', () => {
  it('refreshes the starter items from the sheet, adds their stock once, and clean-up removes only the unused ones', async () => {
    await reset('beverages')
    for (const it of starterItems('beverages', INDUSTRIES.beverages.features)) await saveRecord('items', it)
    const before = await db.items.count()
    const r = await importWorkbook(file('stock.xlsx', { Stock: [
      ['Item Description', 'Company', 'HSN Code', 'GST', 'M.R.P.', 'Pur. Rate', 'Pcs in Case', 'Closing Stock'],
      ['Thums Up 750 ml', 'Coca-Cola', 22021010, 0.4, 42, 28.1, 12, 336], // already in the starter list, but this shop's own price and stock
      ['Local Lemon Soda 200 ml', 'Local', 22021090, 0.4, 15, 9, 24, 48],
    ] }))
    expect(r.items).toBe(1); expect(r.updated).toBe(1)
    expect(await db.items.count()).toBe(before + 1)
    const tu = (await db.items.toArray()).find(i => i.name === 'Thums Up 750 ml')!
    expect(tu.mrp).toBe(42); expect(tu.purchaseRate).toBe(28.1); expect(tu.packSize).toBe(12)
    expect(await stockOf('Thums Up 750 ml')).toBe(336)
    expect(await stockOf('Local Lemon Soda 200 ml')).toBe(48)
    const lem = (await db.items.toArray()).find(i => i.name === 'Local Lemon Soda 200 ml')!
    expect(lem.wholesaleRate).toBe(9.54) // 6% over the 9.00 buying rate, not the MRP
    expect(lem.packUnit).toBe('case') // the beverage shop's word for a pack
    const value = (await db.stock.toArray()).length
    expect(value).toBeGreaterThan(0)
    const { removeUnusedItems } = await import('../src/lib/io')
    const n = await removeUnusedItems(true)
    expect(n).toBe(before - 1) // everything except the one that now has stock
    expect(await removeUnusedItems()).toBe(n)
    const left = (await db.items.toArray()).filter(i => !i.deleted)
    expect(left.map(i => i.name).sort()).toEqual(['Local Lemon Soda 200 ml', 'Thums Up 750 ml'])
  })
})

describe('customers with outstanding balances', () => {
  it('imports phone, GSTIN-derived state and what they owe', async () => {
    const r = await importWorkbook(file('customers.xlsx', {
      Customers: [
        ['Outstanding Report'], ['Party Name', 'Mobile No.', 'GSTIN', 'City', 'Credit Days', 'Outstanding'],
        ['City Care Pharmacy', 9837011111, '05AAKFC1234M1ZJ', 'Dehradun', 30, 18450],
        ['Shiv Shakti Medical', '9837044444', '09CCQPS9012L1ZS', 'Saharanpur', 15, '₹ 6,200.50'],
        ['Cash Customer', '', '', '', '', 0],
        ['Grand Total', '', '', '', '', 24650.5],
      ],
    }))
    expect(r.parties).toBe(3)
    const ps = await db.parties.toArray()
    expect(ps.find(p => p.name.startsWith('Shiv'))!.stateCode).toBe('09') // from the GSTIN, not the shop's own state
    expect(ps.find(p => p.name.startsWith('Shiv'))!.creditDays).toBe(15)
    const bal = new Map((await db.balances.toArray()).map(b => [b.partyId, b.balance]))
    const owed = ps.reduce((a, p) => a + (bal.get(p.id) ?? 0), 0)
    expect(Math.round(owed * 100) / 100).toBe(24650.5) // the sheet's own grand total
  })
})

describe('a cold-drink wholesaler: cases and loose bottles', () => {
  it('imports the pack size and shows stock as cases + loose', async () => {
    await reset('beverages')
    await importWorkbook(file('cold.xlsx', {
      Stock: [['Item Name', 'Brand', 'MRP', 'GST', 'Units per case', 'Stock (bottles)'], ['Thums Up 750 ml', 'Coca-Cola', 40, 0.4, 12, 100], ['Bisleri 1 ltr', 'Bisleri', 20, 18, 12, 24]],
    }))
    const tu = (await db.items.toArray()).find(i => i.name === 'Thums Up 750 ml')!
    expect(tu.packSize).toBe(12)
    expect(tu.gstRate).toBe(40) // 0.4 = 40%
    expect(await stockOf('Thums Up 750 ml')).toBe(100)
    expect(tu.unit).toBe('pcs') // "Units per case" is not the unit of measure
    expect(packText(100, { ...tu, unit: 'bottle' })).toBe('8 case 4 bottle')
    expect(packText(24, { ...tu, packUnit: 'case' })).toBe('2 case')
    expect(packText(5, tu)).toBe('') // less than one case: show plain bottles
  })
})

describe('garments: size and colour in the name, design numbers in the first column', () => {
  it('uses the description, not the design number', async () => {
    await reset('garments')
    await importWorkbook(file('garments.xlsx', { Sheet1: [['Design No', 'Description', 'Size', 'Qty', 'Rate'], ['D-101', 'Men Cotton Shirt Blue - M', 'M', 40, 420], ['D-102', 'Men Cotton Shirt Blue - L', 'L', 36, 420]] }))
    const names = (await db.items.toArray()).map(i => i.name).sort()
    expect(names).toEqual(['Men Cotton Shirt Blue - L', 'Men Cotton Shirt Blue - M'])
  })
})

describe('starter catalogs', () => {
  for (const k of (Object.keys(INDUSTRIES) as Industry[]).filter(k => !INDUSTRIES[k].us)) {
    it(`${k}: every starter item is sane (rates, GST slab, pack, unique names)`, () => {
      const items = starterItems(k, INDUSTRIES[k].features)
      expect(items.length).toBe(INDUSTRIES[k].catalog.length)
      expect(new Set(items.map(i => i.name)).size).toBe(items.length)
      for (const i of items) {
        expect([0, 5, 12, 18, 28, 40]).toContain(i.gstRate)
        expect(i.mrp).toBeGreaterThan(0)
        expect(i.purchaseRate).toBeGreaterThan(0)
        expect(i.purchaseRate).toBeLessThan(i.mrp / (1 + i.gstRate / 100)) // buying below the net selling price
        expect(i.wholesaleRate).toBeGreaterThan(i.purchaseRate)
        expect(i.hsn).toMatch(/^\d{6,8}$/)
        expect(INDUSTRIES[k].categories).toContain(i.category)
        expect(i.trackBatch).toBe(INDUSTRIES[k].features.batches)
      }
    })
  }
  for (const k of (Object.keys(INDUSTRIES) as Industry[]).filter(k => INDUSTRIES[k].us)) {
    it(`${k}: every US starter item is sane (taxable flag, price, cost, services have no stock)`, () => {
      const items = starterItems(k, INDUSTRIES[k].features, 8.25)
      expect(items.length).toBe(INDUSTRIES[k].catalog.length)
      // us_general and us_retail start empty on purpose; everything else ships a handful of examples
      if (INDUSTRIES[k].catalog.length) expect(items.length).toBeGreaterThanOrEqual(5)
      expect(new Set(items.map(i => i.name)).size).toBe(items.length)
      for (const i of items) {
        expect(i.saleRate).toBeGreaterThan(0)
        expect(i.gstRate).toBe(i.taxable ? 8.25 : 0)
        expect(i.hsn).toBe('')
        expect(INDUSTRIES[k].categories).toContain(i.category)
        if (i.service) { expect(i.purchaseRate).toBe(0); expect(i.trackBatch).toBe(false); expect(i.reorderLevel).toBe(0) }
        else { expect(i.purchaseRate).toBeGreaterThan(0); expect(i.purchaseRate).toBeLessThanOrEqual(i.saleRate); expect(i.trackBatch).toBe(INDUSTRIES[k].features.batches) }
      }
    })
  }
})
