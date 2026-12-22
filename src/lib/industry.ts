import type { Business, Features, Industry, Item } from './types'
import { uid } from './db'
import { US_PRESETS } from './industry-us'
import type { RegionCode } from './region'

/** One starter row: name, brand, HSN, GST % (US: 1 = taxable, 0 = not), unit, MRP, pack size, pack name, category, and 1 for a service line */
export type Starter = [string, string, string, number, string, number, number, string, string, (0 | 1)?]

export type Preset = {
  /** United States preset */
  us?: boolean
  /** wholesale = sells to other businesses; business = runs on its own inventory and staff */
  kind?: 'wholesale' | 'business'
  label: string; hint: string; icon: string; features: Features; units: string[]; categories: string[]
  /** margin (%) a wholesaler typically works on: used to fill buying and wholesale rates for the starter list */
  margin: number
  packUnit: string
  catalog: Starter[]
}

// Starter lists are examples to edit, not a price list. Rates are indicative: confirm HSN and GST with your CA.
const INDIA_AND_GENERAL: Record<Exclude<Industry, `us_${string}`>, Preset> = {
  pharma: {
    label: 'Pharma / medical', hint: 'Batch, expiry (FEFO), MRP, schemes like 10+1, drug licence on bills', icon: '💊',
    features: { batches: true, expiry: true, freeQty: true, mrp: true, drugLicence: true },
    units: ['strip', 'box', 'bottle', 'tube', 'vial', 'sachet', 'pcs', 'pair'], categories: ['Tablets', 'Syrups', 'Injections', 'Ointments', 'Surgical', 'Baby care', 'Supplements'],
    margin: 14, packUnit: 'box',
    catalog: [
      ['Paracetamol 500 mg Tablet (10s)', 'Generic', '30049099', 5, 'strip', 15, 10, 'box', 'Tablets'],
      ['Paracetamol 650 mg Tablet (15s)', 'Generic', '30049099', 5, 'strip', 33.5, 10, 'box', 'Tablets'],
      ['Azithromycin 500 mg Tablet (3s)', 'Generic', '30042019', 5, 'strip', 119.5, 10, 'box', 'Tablets'],
      ['Pantoprazole 40 mg Tablet (15s)', 'Generic', '30049099', 5, 'strip', 155, 10, 'box', 'Tablets'],
      ['Cetirizine 10 mg Tablet (10s)', 'Generic', '30049099', 5, 'strip', 22, 10, 'box', 'Tablets'],
      ['Metformin 500 mg Tablet (20s)', 'Generic', '30049099', 5, 'strip', 42, 10, 'box', 'Tablets'],
      ['Amlodipine 5 mg Tablet (15s)', 'Generic', '30049099', 5, 'strip', 38, 10, 'box', 'Tablets'],
      ['Amoxicillin + Clavulanate 625 mg (10s)', 'Generic', '30041030', 5, 'strip', 204, 10, 'box', 'Tablets'],
      ['Cough Syrup 100 ml', 'Generic', '30049011', 5, 'bottle', 118, 12, 'box', 'Syrups'],
      ['ORS Orange Sachet 21.8 g', 'Generic', '30049099', 5, 'sachet', 21, 50, 'box', 'Supplements'],
      ['Vitamin D3 60000 IU Capsule (4s)', 'Generic', '30045090', 5, 'strip', 138, 10, 'box', 'Supplements'],
      ['Povidone Iodine Ointment 15 g', 'Generic', '30049099', 5, 'tube', 62, 10, 'box', 'Ointments'],
      ['Surgical Gloves (pair)', 'Generic', '40151900', 18, 'pair', 18, 100, 'box', 'Surgical'],
      ['Digital Thermometer', 'Generic', '90251100', 18, 'pcs', 180, 10, 'box', 'Surgical'],
    ],
  },
  fmcg: {
    label: 'Grocery / FMCG distribution', hint: 'Cartons and loose packs, batch + expiry, MRP, free-goods schemes', icon: '🛒',
    features: { batches: true, expiry: true, freeQty: true, mrp: true, drugLicence: false },
    units: ['pcs', 'pkt', 'box', 'kg', 'g', 'ltr', 'dozen'], categories: ['Biscuits & snacks', 'Staples', 'Oil & ghee', 'Tea & coffee', 'Personal care', 'Home care', 'Packaged food'],
    margin: 9, packUnit: 'carton',
    catalog: [
      ['Parle-G Biscuit 56 g', 'Parle', '19053100', 5, 'pkt', 5, 144, 'carton', 'Biscuits & snacks'],
      ['Good Day Butter Cookies 75 g', 'Britannia', '19053100', 5, 'pkt', 10, 96, 'carton', 'Biscuits & snacks'],
      ['Maggi 2-Minute Noodles 70 g', 'Nestle', '19023090', 5, 'pkt', 14, 96, 'carton', 'Packaged food'],
      ['Lays Classic Salted 52 g', 'PepsiCo', '20052000', 12, 'pkt', 20, 48, 'carton', 'Biscuits & snacks'],
      ['Aashirvaad Atta 5 kg', 'ITC', '11010000', 5, 'pkt', 285, 4, 'carton', 'Staples'],
      ['Tata Salt 1 kg', 'Tata', '25010010', 0, 'pkt', 28, 25, 'carton', 'Staples'],
      ['Sugar 1 kg', 'Local', '17019990', 5, 'kg', 50, 30, 'bag', 'Staples'],
      ['Fortune Sunflower Oil 1 ltr', 'Adani Wilmar', '15121910', 5, 'pkt', 135, 12, 'carton', 'Oil & ghee'],
      ['Amul Ghee 1 ltr', 'Amul', '04059020', 12, 'pkt', 640, 12, 'carton', 'Oil & ghee'],
      ['Tata Tea Gold 250 g', 'Tata', '09023010', 5, 'pkt', 150, 24, 'carton', 'Tea & coffee'],
      ['Nescafe Classic 50 g', 'Nestle', '21011110', 18, 'pcs', 190, 24, 'carton', 'Tea & coffee'],
      ['Lux Soap 100 g', 'HUL', '34011110', 18, 'pcs', 38, 72, 'carton', 'Personal care'],
      ['Colgate Strong Teeth 100 g', 'Colgate', '33061020', 18, 'pcs', 62, 72, 'carton', 'Personal care'],
      ['Surf Excel Easy Wash 1 kg', 'HUL', '34022090', 18, 'pkt', 130, 20, 'carton', 'Home care'],
      ['Vim Dishwash Bar 200 g', 'HUL', '34011190', 18, 'pcs', 20, 96, 'carton', 'Home care'],
    ],
  },
  beverages: {
    label: 'Cold drinks / water / juice', hint: 'Crates and cases, bottles loose, MRP, schemes, expiry', icon: '🥤',
    features: { batches: true, expiry: true, freeQty: true, mrp: true, drugLicence: false },
    units: ['bottle', 'can', 'pcs', 'jar', 'ltr'], categories: ['Cold drinks', 'Packaged water', 'Juice', 'Energy & soda', 'Dairy drinks'],
    margin: 8, packUnit: 'case',
    catalog: [
      ['Thums Up 250 ml', 'Coca-Cola', '22021010', 40, 'bottle', 20, 24, 'case', 'Cold drinks'],
      ['Thums Up 750 ml', 'Coca-Cola', '22021010', 40, 'bottle', 40, 12, 'case', 'Cold drinks'],
      ['Thums Up 2.25 ltr', 'Coca-Cola', '22021010', 40, 'bottle', 100, 6, 'case', 'Cold drinks'],
      ['Coca-Cola 750 ml', 'Coca-Cola', '22021010', 40, 'bottle', 40, 12, 'case', 'Cold drinks'],
      ['Sprite 750 ml', 'Coca-Cola', '22021010', 40, 'bottle', 40, 12, 'case', 'Cold drinks'],
      ['Limca 600 ml', 'Coca-Cola', '22021010', 40, 'bottle', 40, 12, 'case', 'Cold drinks'],
      ['Pepsi 750 ml', 'PepsiCo', '22021010', 40, 'bottle', 40, 12, 'case', 'Cold drinks'],
      ['Mountain Dew 600 ml', 'PepsiCo', '22021010', 40, 'bottle', 40, 12, 'case', 'Cold drinks'],
      ['Maaza Mango 600 ml', 'Coca-Cola', '22029990', 5, 'bottle', 40, 12, 'case', 'Juice'],
      ['Frooti 600 ml', 'Parle Agro', '22029990', 5, 'bottle', 40, 12, 'case', 'Juice'],
      ['Real Fruit Juice Mixed 1 ltr', 'Dabur', '20098990', 5, 'pcs', 115, 12, 'case', 'Juice'],
      ['Bisleri Water 500 ml', 'Bisleri', '22011010', 18, 'bottle', 10, 24, 'case', 'Packaged water'],
      ['Bisleri Water 1 ltr', 'Bisleri', '22011010', 18, 'bottle', 20, 12, 'case', 'Packaged water'],
      ['Bisleri Water 20 ltr Jar', 'Bisleri', '22011010', 5, 'jar', 90, 1, 'jar', 'Packaged water'],
      ['Red Bull Energy Drink 250 ml', 'Red Bull', '22029990', 40, 'can', 125, 24, 'case', 'Energy & soda'],
      ['Schweppes Club Soda 750 ml', 'Coca-Cola', '22021090', 40, 'bottle', 30, 12, 'case', 'Energy & soda'],
    ],
  },
  garments: {
    label: 'Clothes / garments', hint: 'Size and colour as separate items, dozens and bales, no expiry', icon: '👕',
    features: { batches: false, expiry: false, freeQty: false, mrp: true, drugLicence: false },
    units: ['pcs', 'dozen', 'set', 'pair', 'mtr', 'bale'], categories: ['Shirts', 'T-shirts', 'Trousers & jeans', 'Kurtas & ethnic', 'Innerwear & hosiery', 'Kids', 'Fabric'],
    margin: 22, packUnit: 'dozen',
    catalog: [
      ['Men Cotton Shirt Formal - M', 'Generic', '62052000', 5, 'pcs', 899, 6, 'bundle', 'Shirts'],
      ['Men Cotton Shirt Formal - L', 'Generic', '62052000', 5, 'pcs', 899, 6, 'bundle', 'Shirts'],
      ['Men Round Neck T-Shirt - M', 'Generic', '61091000', 5, 'pcs', 399, 12, 'dozen', 'T-shirts'],
      ['Men Round Neck T-Shirt - L', 'Generic', '61091000', 5, 'pcs', 399, 12, 'dozen', 'T-shirts'],
      ['Men Jeans Slim Fit 32', 'Generic', '62034200', 5, 'pcs', 1299, 6, 'bundle', 'Trousers & jeans'],
      ['Men Jeans Slim Fit 34', 'Generic', '62034200', 5, 'pcs', 1299, 6, 'bundle', 'Trousers & jeans'],
      ['Women Cotton Kurti - M', 'Generic', '62044200', 5, 'pcs', 749, 6, 'bundle', 'Kurtas & ethnic'],
      ['Women Cotton Kurti - L', 'Generic', '62044200', 5, 'pcs', 749, 6, 'bundle', 'Kurtas & ethnic'],
      ['Men Vest (White) 90 cm', 'Generic', '61071100', 5, 'pcs', 120, 12, 'dozen', 'Innerwear & hosiery'],
      ['Men Brief 85 cm', 'Generic', '61071100', 5, 'pcs', 110, 12, 'dozen', 'Innerwear & hosiery'],
      ['Cotton Socks (Free size)', 'Generic', '61159500', 5, 'pair', 80, 12, 'dozen', 'Innerwear & hosiery'],
      ['Kids Frock 4-5 yrs', 'Generic', '61046200', 5, 'pcs', 499, 12, 'dozen', 'Kids'],
      ['Cotton Fabric (per metre)', 'Generic', '52081200', 5, 'mtr', 140, 50, 'bale', 'Fabric'],
    ],
  },
  hardware: {
    label: 'Hardware / electrical / paint', hint: 'Simple stock, boxes and coils, no expiry, MRP optional', icon: '🔧',
    features: { batches: false, expiry: false, freeQty: false, mrp: true, drugLicence: false },
    units: ['pcs', 'box', 'mtr', 'kg', 'set', 'roll', 'coil', 'ltr'], categories: ['Electrical', 'Plumbing', 'Paint', 'Fasteners', 'Tools', 'Cement & building'],
    margin: 15, packUnit: 'box',
    catalog: [
      ['Havells 1.5 sq mm Wire 90 m (Red)', 'Havells', '85444999', 18, 'coil', 1850, 1, 'coil', 'Electrical'],
      ['Modular Switch 6A', 'Anchor', '85365090', 18, 'pcs', 45, 20, 'box', 'Electrical'],
      ['MCB 32A Single Pole', 'Havells', '85362010', 18, 'pcs', 210, 12, 'box', 'Electrical'],
      ['LED Bulb 9W', 'Philips', '85395000', 18, 'pcs', 99, 50, 'box', 'Electrical'],
      ['PVC Pipe 1 inch (3 m)', 'Supreme', '39172390', 18, 'pcs', 285, 10, 'bundle', 'Plumbing'],
      ['CP Tap 1/2 inch', 'Generic', '84818030', 18, 'pcs', 220, 20, 'box', 'Plumbing'],
      ['Asian Paints Tractor Emulsion 10 ltr', 'Asian Paints', '32091010', 18, 'pcs', 3150, 1, 'pcs', 'Paint'],
      ['Paint Brush 4 inch', 'Generic', '96034010', 18, 'pcs', 85, 12, 'dozen', 'Paint'],
      ['Wood Screw 1.5 inch (100 pc pack)', 'Generic', '73181500', 18, 'pkt', 60, 50, 'box', 'Fasteners'],
      ['Claw Hammer 500 g', 'Taparia', '82052000', 18, 'pcs', 320, 12, 'box', 'Tools'],
      ['Cement OPC 53 (50 kg bag)', 'UltraTech', '25232930', 18, 'bag', 410, 1, 'bag', 'Cement & building'],
    ],
  },
  electronics: {
    label: 'Mobiles / electronics', hint: 'Serial-heavy items, accessories in boxes, warranty notes, MRP', icon: '📱',
    features: { batches: false, expiry: false, freeQty: false, mrp: true, drugLicence: false },
    units: ['pcs', 'box', 'set', 'pair'], categories: ['Mobiles', 'Chargers & cables', 'Audio', 'Power banks', 'Accessories', 'Appliances'],
    margin: 7, packUnit: 'box',
    catalog: [
      ['Fast Charger 25W Type-C', 'Generic', '85044030', 18, 'pcs', 799, 20, 'box', 'Chargers & cables'],
      ['USB Type-C Cable 1 m', 'Generic', '85444299', 18, 'pcs', 249, 50, 'box', 'Chargers & cables'],
      ['Wired Earphones with Mic', 'Generic', '85183000', 18, 'pcs', 349, 50, 'box', 'Audio'],
      ['Bluetooth Neckband', 'Generic', '85183000', 18, 'pcs', 1299, 20, 'box', 'Audio'],
      ['Power Bank 10000 mAh', 'Generic', '85076000', 18, 'pcs', 1199, 20, 'box', 'Power banks'],
      ['Tempered Glass (Universal)', 'Generic', '70071900', 18, 'pcs', 199, 100, 'box', 'Accessories'],
      ['Mobile Back Cover (Assorted)', 'Generic', '39269099', 18, 'pcs', 299, 100, 'box', 'Accessories'],
      ['Memory Card 64 GB', 'Generic', '85235100', 18, 'pcs', 599, 50, 'box', 'Accessories'],
      ['Table Fan 400 mm', 'Generic', '84145190', 18, 'pcs', 1850, 2, 'box', 'Appliances'],
    ],
  },
  general: {
    label: 'Other wholesale', hint: 'Plain stock + billing + khata. Turn features on any time.', icon: '📦',
    features: { batches: false, expiry: false, freeQty: true, mrp: false, drugLicence: false },
    units: ['pcs', 'box', 'kg', 'ltr', 'mtr', 'bag', 'set', 'case'], categories: [],
    margin: 12, packUnit: 'box', catalog: [],
  },
}

export const INDUSTRIES: Record<Industry, Preset> = { ...INDIA_AND_GENERAL, ...US_PRESETS }

/** The industries to offer a shop in this country: the US ones in the US, the rest elsewhere. */
export function industriesFor(code: RegionCode | undefined): Industry[] {
  const us = code === 'US'
  return (Object.keys(INDUSTRIES) as Industry[]).filter(k => !!INDUSTRIES[k].us === us)
}

/** Item records for the starter list of an industry. Buying rate = MRP less GST less the usual trade margin. */
export function starterItems(industry: Industry, features: Features, taxRate = 0): Item[] {
  const p = INDUSTRIES[industry]
  if (p.us) {
    // price is what the shop sells it for; the buying price is that less the usual margin. A service has no buying price and no stock.
    return p.catalog.map(([name, company, , taxable, unit, price, pack, packName, category, svc]) => ({
      id: uid('i'), updatedAt: 0, deviceId: '', name, sku: '', barcode: '', hsn: '', gstRate: taxable ? taxRate : 0, taxable: !!taxable, unit, company, category,
      mrp: 0, purchaseRate: svc ? 0 : Math.round(price * (1 - p.margin / 100) * 100) / 100, saleRate: price, wholesaleRate: price,
      reorderLevel: svc ? 0 : pack > 1 ? pack * 2 : 10, rack: '', trackBatch: !svc && features.batches,
      ...(pack > 1 ? { packSize: pack, packUnit: packName } : {}), ...(svc ? { service: true } : {}),
    }))
  }
  return p.catalog.map(([name, company, hsn, gst, unit, mrp, pack, packName, category]) => {
    const net = mrp / (1 + gst / 100)
    const purchase = Math.round(net * (1 - p.margin / 100) * 100) / 100
    const wholesale = Math.round(purchase * 1.06 * 100) / 100
    return {
      id: uid('i'), updatedAt: 0, deviceId: '', name, sku: '', barcode: '', hsn, gstRate: gst, unit, company, category,
      mrp, purchaseRate: purchase, saleRate: mrp, wholesaleRate: wholesale, reorderLevel: pack > 1 ? pack * 2 : 10, rack: '',
      trackBatch: features.batches, ...(pack > 1 ? { packSize: pack, packUnit: packName } : {}),
    }
  })
}

export function defaultBusiness(industry: Industry = 'general'): Business {
  return {
    id: 'biz', updatedAt: 0, deviceId: '', name: '', address: '', phone: '', email: '', gstin: '', stateCode: '05', dlNo: '',
    industry, features: { ...INDUSTRIES[industry].features }, bankDetails: '',
    terms: 'Goods once sold will not be taken back without prior approval. Subject to local jurisdiction.',
    defaultCreditDays: 30,
  }
}
