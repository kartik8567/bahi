// US wording. The screens are written with Indian trade words (party, cheque, day book, godown…); for a shop in the
// United States the same text is swapped on screen for what an American wholesaler or small business says.
// Whole labels are matched exactly (safe for anything). Word-level swaps run only inside headings, labels, buttons and
// hints, never in table cells or names, so a customer called "Party Supplies Inc" is left alone.

/** Whole label -> US wording. */
export const US_EXACT: Record<string, string> = {
  'Parties': 'Customers & vendors', 'Party': 'Customer', 'New party': 'New customer or vendor', 'Add party': 'Add customer or vendor',
  'Collect money': 'Collections', 'Day book': 'Transactions', 'Daybook': 'Transactions',
  'Sale return': 'Credit memo', 'Purchase return': 'Vendor credit', 'Sale returns': 'Credit memos',
  'Payment in': 'Payment received', 'Payment out': 'Payment made', 'Stock adjustment': 'Inventory adjustment',
  'Stock': 'Inventory', 'What to order': 'Reorder list', 'Reports & charts': 'Reports',
  'Sell': 'Invoice', 'Buy': 'Purchase', 'My route': 'Sales route', 'Orders': 'Sales orders',
  'Buying': 'Purchasing', 'Count stock': 'Count inventory', 'Stock accuracy': 'Inventory accuracy', 'Stock lost': 'Inventory lost', 'Supplier credits': 'Vendor credits', 'Purchase entry': 'Vendor invoice',
  'Company': 'Brand', 'Godown': 'Warehouse', 'Rack': 'Bin', 'Expiry': 'Best-by', 'Expiry date': 'Best-by date', 'Batch': 'Lot', 'Batch no.': 'Lot no.', 'Batches': 'Lots',
  'Wholesale (B2B)': 'Wholesale', 'Counter (B2C)': 'Counter sale',
  'Books': 'Inventory & books',
  'Pincode': 'ZIP code', 'PIN code': 'ZIP code', 'Mobile': 'Phone',
  'Supplier': 'Vendor', 'Suppliers': 'Vendors', 'Supplier bill no.': 'Vendor invoice no.',
  'Company / brand': 'Brand', 'Rack / location': 'Bin / location',
  'Cheque': 'Check', 'Cheques': 'Checks', 'Cheque no.': 'Check no.', 'Cheque date': 'Check date',
}

/** Word-level swaps for sentences, in the order they run. */
const SUBS: [RegExp, string][] = [
  [/\bday ?book\b/gi, 'transactions'], [/\bsale returns\b/gi, 'credit memos'], [/\bsale return\b/gi, 'credit memo'], [/\bpurchase returns?\b/gi, 'vendor credit'],
  [/\bparties\b/gi, 'customers & vendors'], [/\bparty\b/gi, 'customer'], [/\bsuppliers\b/gi, 'vendors'], [/\bsupplier\b/gi, 'vendor'],
  [/\bcheques\b/gi, 'checks'], [/\bcheque\b/gi, 'check'], [/\bgodown\b/gi, 'warehouse'], [/\bbills\b/gi, 'invoices'], [/\bbill\b/gi, 'invoice'],
  [/\bbatches\b/gi, 'lots'], [/\bbatch\b/gi, 'lot'], [/\bexpiry\b/gi, 'best-by'],
  [/\bpin ?code\b/gi, 'ZIP code'], [/\bkhata\b/gi, 'account'],
]
const matchCase = (m: string, to: string) => (m[0] === m[0].toUpperCase() && m[0] !== m[0].toLowerCase() ? to[0].toUpperCase() + to.slice(1) : to)

/** Where word-level swaps are allowed: interface text, not records. */
export const UI_TEXT = 'h1,h2,h3,h4,th,button,label,.lbl,.hint,.sub,.empty,.banner,.toast,legend,summary,.seg,.tabs,.chip,.hint-line,.kbd,.setup-opts,.choice,.ux,.panel-foot'

export function usWording(raw: string, wordLevel: boolean): string {
  const core = raw.trim()
  if (!core) return raw
  const hit = US_EXACT[core]
  let out: string | undefined = hit
  if (out === undefined && wordLevel && core.length < 220) {
    out = core
    for (const [re, to] of SUBS) out = out.replace(re, m => matchCase(m, to))
    if (out === core) out = undefined
  }
  if (out === undefined || out === core) return raw
  const at = raw.indexOf(core)
  return raw.slice(0, at) + out + raw.slice(at + core.length)
}
