// United States starter presets: three kinds of customer.
//   wholesalers and distributors (us_grocery ... us_general)
//   small businesses that run on inventory and staff (us_restaurant, us_salon, us_repair, us_retail, us_contractor)
// The starter lists are EXAMPLES to edit, not price lists. The 'taxable' flag in them (the 4th number: 1 taxable, 0 not) is a guess:
// what is taxable differs by state (groceries are exempt in many states, but candy, soda and prepared food often are not).
import type { Features, Industry } from './types'
import type { Preset } from './industry'

const F = (o: Partial<Features> = {}): Features => ({ batches: false, expiry: false, freeQty: false, mrp: false, drugLicence: false, ...o })
const food = F({ batches: true, expiry: true, freeQty: true })
const WHOLESALE_UNITS = ['each', 'case', 'lb', 'box', 'pack', 'bag', 'gal', 'dozen']
const STARTER_NOTE = 'row: name, brand, (unused), taxable 1/0, unit, price, pack size, pack name, category, service?'
void STARTER_NOTE

type US = Extract<Industry, `us_${string}`>

export const US_PRESETS: Record<US, Preset> = {
  us_grocery: {
    us: true, kind: 'wholesale', label: 'Grocery & specialty food', icon: '🛒',
    hint: 'Lots and best-by dates, UPC scanning, cases and each, delivery routes. Many foods are non-taxable.',
    features: food, units: WHOLESALE_UNITS, categories: ['Rice & grains', 'Flour & lentils', 'Oil & ghee', 'Spices', 'Canned & jarred', 'Snacks', 'Frozen', 'Beverages', 'Dairy', 'Produce'],
    margin: 18, packUnit: 'case',
    catalog: [
      ['Basmati rice 20 lb', '', '', 0, 'bag', 29.99, 1, '', 'Rice & grains'], ['Basmati rice 10 lb', '', '', 0, 'bag', 17.99, 4, 'case', 'Rice & grains'],
      ['Whole wheat flour 20 lb', '', '', 0, 'bag', 16.99, 1, '', 'Flour & lentils'], ['Red lentils 4 lb', '', '', 0, 'bag', 7.49, 8, 'case', 'Flour & lentils'],
      ['Vegetable oil 35 lb jug', '', '', 0, 'each', 39.99, 1, '', 'Oil & ghee'], ['Ghee 32 oz', '', '', 0, 'each', 14.99, 12, 'case', 'Oil & ghee'],
      ['Turmeric powder 14 oz', '', '', 0, 'each', 4.99, 12, 'case', 'Spices'], ['Chickpeas canned 15 oz', '', '', 0, 'each', 1.29, 24, 'case', 'Canned & jarred'],
      ['Tortilla chips 13 oz', '', '', 1, 'each', 3.99, 12, 'case', 'Snacks'], ['Soda 12 pack', '', '', 1, 'each', 7.99, 2, 'case', 'Beverages'],
      ['Frozen paratha 5 ct', '', '', 0, 'pack', 3.99, 20, 'case', 'Frozen'], ['Paneer 14 oz', '', '', 0, 'each', 5.49, 12, 'case', 'Dairy'],
    ],
  },
  us_beverage: {
    us: true, kind: 'wholesale', label: 'Beverages & snacks', icon: '🥤',
    hint: 'Cases and loose units, best-by dates, bottle deposits and delivery fees as add-on items.',
    features: food, units: ['each', 'case', 'pack', 'keg', 'gal', 'bag', 'box'], categories: ['Water', 'Soda', 'Juice', 'Energy', 'Tea & coffee', 'Snacks', 'Candy', 'Deposits & fees'],
    margin: 15, packUnit: 'case',
    catalog: [
      ['Bottled water 16.9 oz 24 pack', '', '', 1, 'case', 5.99, 1, '', 'Water'], ['Cola 12 oz can', '', '', 1, 'each', 0.99, 24, 'case', 'Soda'],
      ['Orange juice 12 oz', '', '', 1, 'each', 1.79, 24, 'case', 'Juice'], ['Energy drink 16 oz', '', '', 1, 'each', 2.49, 24, 'case', 'Energy'],
      ['Iced tea 16 oz', '', '', 1, 'each', 1.49, 24, 'case', 'Tea & coffee'], ['Potato chips 1.5 oz', '', '', 1, 'each', 1.29, 64, 'case', 'Snacks'],
      ['Chocolate bar 1.5 oz', '', '', 1, 'each', 1.49, 36, 'case', 'Candy'], ['Container deposit (per container)', '', '', 0, 'each', 0.05, 1, '', 'Deposits & fees', 1],
      ['Delivery fee', '', '', 0, 'each', 15, 1, '', 'Deposits & fees', 1],
    ],
  },
  us_foodservice: {
    us: true, kind: 'wholesale', label: 'Restaurant & food-service supply', icon: '🍽️',
    hint: 'Disposables, packaging, kitchen supplies and ingredients sold to restaurants on Net terms.',
    features: food, units: ['each', 'case', 'box', 'sleeve', 'roll', 'lb', 'gal', 'pack'], categories: ['Disposables', 'Packaging', 'Gloves & safety', 'Kitchenware', 'Cleaning', 'Ingredients'],
    margin: 20, packUnit: 'case',
    catalog: [
      ['Foam clamshell 9 in', '', '', 1, 'each', 0.22, 200, 'case', 'Packaging'], ['Paper cup 12 oz', '', '', 1, 'each', 0.09, 1000, 'case', 'Disposables'],
      ['Plastic fork', '', '', 1, 'each', 0.02, 1000, 'case', 'Disposables'], ['Nitrile gloves large 100 ct', '', '', 1, 'box', 9.99, 10, 'case', 'Gloves & safety'],
      ['Aluminum foil 18 in x 500 ft', '', '', 1, 'roll', 29.99, 1, '', 'Packaging'], ['Sanitizer 1 gal', '', '', 1, 'gal', 12.99, 4, 'case', 'Cleaning'],
      ['Fryer oil 35 lb', '', '', 0, 'each', 42.99, 1, '', 'Ingredients'], ['Flour 50 lb', '', '', 0, 'bag', 24.99, 1, '', 'Ingredients'],
    ],
  },
  us_janitorial: {
    us: true, kind: 'wholesale', label: 'Janitorial & packaging', icon: '🧴',
    hint: 'Cleaning chemicals, paper goods and packaging sold by the case to businesses.',
    features: F({ freeQty: true }), units: ['each', 'case', 'gal', 'roll', 'box', 'pack', 'bag'], categories: ['Chemicals', 'Paper goods', 'Trash bags', 'Packaging', 'Safety'],
    margin: 22, packUnit: 'case',
    catalog: [
      ['All-purpose cleaner 1 gal', '', '', 1, 'gal', 9.99, 4, 'case', 'Chemicals'], ['Floor cleaner 1 gal', '', '', 1, 'gal', 11.99, 4, 'case', 'Chemicals'],
      ['Toilet paper 96 roll', '', '', 1, 'case', 54.99, 1, '', 'Paper goods'], ['Paper towel roll', '', '', 1, 'roll', 2.49, 30, 'case', 'Paper goods'],
      ['Trash bags 55 gal 100 ct', '', '', 1, 'box', 24.99, 1, '', 'Trash bags'], ['Stretch wrap 18 in', '', '', 1, 'roll', 14.99, 4, 'case', 'Packaging'],
      ['Corrugated box 12x12x12', '', '', 1, 'each', 1.19, 25, 'bundle', 'Packaging'],
    ],
  },
  us_beauty: {
    us: true, kind: 'wholesale', label: 'Beauty & personal care', icon: '💄',
    hint: 'Hair, skin and nail products for salons and shops. Lots and expiry optional.',
    features: F({ batches: true, expiry: true, freeQty: true }), units: ['each', 'case', 'pack', 'oz', 'box'], categories: ['Hair care', 'Skin care', 'Nails', 'Tools', 'Fragrance'],
    margin: 30, packUnit: 'case',
    catalog: [
      ['Shampoo 16 oz', '', '', 1, 'each', 9.99, 12, 'case', 'Hair care'], ['Conditioner 16 oz', '', '', 1, 'each', 9.99, 12, 'case', 'Hair care'],
      ['Hair color 3 oz', '', '', 1, 'each', 7.49, 12, 'case', 'Hair care'], ['Moisturizer 8 oz', '', '', 1, 'each', 12.99, 12, 'case', 'Skin care'],
      ['Nail polish 0.5 oz', '', '', 1, 'each', 4.99, 24, 'case', 'Nails'], ['Hair dryer', '', '', 1, 'each', 34.99, 6, 'case', 'Tools'],
    ],
  },
  us_building: {
    us: true, kind: 'wholesale', label: 'Hardware, building & HVAC supply', icon: '🔧',
    hint: 'Fasteners, plumbing, electrical and tools. Bins, case packs, contractor pricing.',
    features: F({ freeQty: true }), units: ['each', 'box', 'case', 'ft', 'lb', 'pack', 'roll'], categories: ['Fasteners', 'Plumbing', 'Electrical', 'Paint', 'Tools', 'HVAC'],
    margin: 25, packUnit: 'box',
    catalog: [
      ['Deck screws 3 in 1 lb', '', '', 1, 'box', 9.99, 12, 'case', 'Fasteners'], ['PVC pipe 1/2 in x 10 ft', '', '', 1, 'each', 3.99, 25, 'bundle', 'Plumbing'],
      ['Copper elbow 3/4 in', '', '', 1, 'each', 2.49, 50, 'box', 'Plumbing'], ['Romex wire 12/2 250 ft', '', '', 1, 'roll', 129, 1, '', 'Electrical'],
      ['Outlet 15 A', '', '', 1, 'each', 1.49, 10, 'box', 'Electrical'], ['Interior paint 1 gal', '', '', 1, 'each', 28.99, 4, 'case', 'Paint'],
      ['Furnace filter 16x25x1', '', '', 1, 'each', 6.99, 12, 'case', 'HVAC'],
    ],
  },
  us_apparel: {
    us: true, kind: 'wholesale', label: 'Apparel & gifts', icon: '👕',
    hint: 'Garments, accessories and gift items. Put size and colour in the item name; sell by the dozen or case.',
    features: F({ freeQty: true }), units: ['each', 'dozen', 'case', 'pack', 'set'], categories: ['T-shirts', 'Outerwear', 'Accessories', 'Gifts', 'Home'],
    margin: 40, packUnit: 'dozen',
    catalog: [
      ['T-shirt black M', '', '', 1, 'each', 14.99, 12, 'dozen', 'T-shirts'], ['T-shirt black L', '', '', 1, 'each', 14.99, 12, 'dozen', 'T-shirts'],
      ['Hoodie grey L', '', '', 1, 'each', 34.99, 6, 'case', 'Outerwear'], ['Tote bag', '', '', 1, 'each', 6.99, 24, 'case', 'Accessories'],
      ['Scented candle', '', '', 1, 'each', 11.99, 12, 'case', 'Gifts'],
    ],
  },
  us_general: {
    us: true, kind: 'wholesale', label: 'Other wholesale', icon: '📦',
    hint: 'Plain stock, invoices and customer balances. Turn lots, expiry and promos on any time.',
    features: F({ freeQty: true }), units: ['each', 'case', 'box', 'pack', 'lb', 'gal', 'dozen', 'set'], categories: [],
    margin: 20, packUnit: 'case', catalog: [],
  },
  us_restaurant: {
    us: true, kind: 'business', label: 'Restaurant, café or bakery', icon: '🍕',
    hint: 'Ingredients and supplies with best-by dates, reorder alerts, plus staff clock-in and weekly schedule.',
    features: F({ batches: true, expiry: true }), units: ['lb', 'oz', 'each', 'case', 'gal', 'dozen', 'bag', 'box'], categories: ['Produce', 'Dairy', 'Meat & fish', 'Dry goods', 'Beverages', 'Packaging', 'Cleaning'],
    margin: 0, packUnit: 'case',
    catalog: [
      ['Flour 50 lb', '', '', 0, 'bag', 24.99, 1, '', 'Dry goods'], ['Mozzarella 5 lb', '', '', 0, 'each', 18.99, 6, 'case', 'Dairy'], ['Chicken breast', '', '', 0, 'lb', 3.49, 40, 'case', 'Meat & fish'],
      ['Tomatoes', '', '', 0, 'lb', 1.29, 25, 'case', 'Produce'], ['Eggs large', '', '', 0, 'dozen', 3.99, 15, 'case', 'Dairy'], ['Takeout box 9 in', '', '', 1, 'each', 0.22, 200, 'case', 'Packaging'],
      ['Sanitizer 1 gal', '', '', 1, 'gal', 12.99, 4, 'case', 'Cleaning'],
    ],
  },
  us_salon: {
    us: true, kind: 'business', label: 'Salon, spa or barber', icon: '💈',
    hint: 'Retail products and back-bar supplies, plus services on the bill, staff clock-in and chair schedule.',
    features: F({ batches: true, expiry: true }), units: ['each', 'oz', 'bottle', 'box', 'service'], categories: ['Retail products', 'Back-bar', 'Services', 'Supplies'],
    margin: 40, packUnit: 'case',
    catalog: [
      ['Haircut', '', '', 0, 'service', 35, 1, '', 'Services', 1], ['Color treatment', '', '', 0, 'service', 95, 1, '', 'Services', 1], ['Manicure', '', '', 0, 'service', 30, 1, '', 'Services', 1],
      ['Shampoo 16 oz (retail)', '', '', 1, 'bottle', 24, 1, '', 'Retail products'], ['Hair color tube 3 oz', '', '', 0, 'each', 9.5, 12, 'box', 'Back-bar'], ['Towels pack', '', '', 1, 'pack', 22, 1, '', 'Supplies'],
    ],
  },
  us_repair: {
    us: true, kind: 'business', label: 'Auto or repair shop', icon: '🛠️',
    hint: 'Parts on the shelf, labor as a service line, technicians clocked in and scheduled.',
    features: F(), units: ['each', 'hour', 'qt', 'gal', 'set', 'box'], categories: ['Parts', 'Fluids', 'Labor', 'Supplies'],
    margin: 35, packUnit: 'box',
    catalog: [
      ['Labor (shop rate)', '', '', 0, 'hour', 110, 1, '', 'Labor', 1], ['Diagnostic fee', '', '', 0, 'each', 90, 1, '', 'Labor', 1], ['Oil filter', '', '', 1, 'each', 9.99, 12, 'box', 'Parts'],
      ['Brake pads (front set)', '', '', 1, 'set', 64.99, 1, '', 'Parts'], ['Motor oil 5W-30', '', '', 1, 'qt', 7.49, 12, 'case', 'Fluids'], ['Shop towels', '', '', 1, 'box', 19.99, 1, '', 'Supplies'],
    ],
  },
  us_retail: {
    us: true, kind: 'business', label: 'Retail store', icon: '🏪',
    hint: 'Counter sales with UPC scanning, low-stock alerts, supplier orders, plus staff clock-in and schedule.',
    features: F(), units: ['each', 'pack', 'box', 'lb', 'case'], categories: [],
    margin: 35, packUnit: 'case', catalog: [],
  },
  us_contractor: {
    us: true, kind: 'business', label: 'Contractor or field service', icon: '🏗️',
    hint: 'Materials in the truck and shop, labor and trip fees as service lines, crews clocked in and scheduled.',
    features: F(), units: ['each', 'hour', 'ft', 'box', 'roll', 'bag'], categories: ['Materials', 'Labor', 'Fees'],
    margin: 30, packUnit: 'box',
    catalog: [
      ['Labor (per hour)', '', '', 0, 'hour', 85, 1, '', 'Labor', 1], ['Trip / service call fee', '', '', 0, 'each', 75, 1, '', 'Fees', 1], ['Drywall sheet 4x8', '', '', 1, 'each', 14.99, 1, '', 'Materials'],
      ['Joint compound 4.5 gal', '', '', 1, 'each', 18.99, 1, '', 'Materials'], ['Romex wire 12/2 250 ft', '', '', 1, 'roll', 129, 1, '', 'Materials'],
    ],
  },
}
