import type { RegionCode } from './region'
// Core data model. Every synced record carries id / updatedAt / deviceId / deleted
// so any device can merge with any other (last-writer-wins per record), while
// stock and money are never stored as mutable counters: they are derived from
// vouchers, which are immutable-by-default facts. That is what makes offline,
// multi-device use safe.

export type Synced = {
  id: string
  updatedAt: number
  deviceId: string
  deleted?: 0 | 1
}

export type Industry =
  | 'pharma' | 'fmcg' | 'beverages' | 'garments' | 'hardware' | 'electronics' | 'general'
  // United States presets (see industry.ts)
  | 'us_grocery' | 'us_beverage' | 'us_foodservice' | 'us_janitorial' | 'us_beauty' | 'us_building' | 'us_apparel' | 'us_general'
  | 'us_restaurant' | 'us_salon' | 'us_repair' | 'us_retail' | 'us_contractor'

export type Features = {
  batches: boolean // batch-wise stock
  expiry: boolean // expiry dates + FEFO picking
  freeQty: boolean // schemes like 10+1
  mrp: boolean
  drugLicence: boolean
}

export type Business = Synced & {
  name: string
  address: string
  city?: string // e-invoice "Loc" / e-way bill "fromPlace"
  pincode?: string
  phone: string
  email: string
  gstin: string // the tax ID: GSTIN in India, VAT number in the UK and EU, EIN in the US
  stateCode: string // 2-digit GST state code (India only)
  region?: RegionCode // country; missing means India
  dlNo: string // drug licence numbers (pharma)
  einvoice?: boolean // AATO above the e-invoice limit: B2B bills need an IRN
  lockMinutes?: number // staff mode: lock the screen after this many idle minutes (0 = never)
  recoveryHash?: string // owner's one-time recovery code (PBKDF2), resets a forgotten owner PIN
  recoverySalt?: string
  visitGps?: boolean // record the salesman's location when a visit is logged
  industry: Industry
  features: Features
  bankDetails: string
  terms: string
  defaultCreditDays: number
  /** US: the sales-tax rate (%) charged when a customer has no rate of their own. Usually state + local. */
  taxRate?: number
  /** US: how overtime is worked out on timesheets. Missing = follow the shop's state. */
  otRule?: OtRule
  /** US: take this many unpaid break minutes off a shift longer than 6 hours when no break was clocked (0 = off). */
  autoBreakMin?: number
}

/** Federal weekly overtime (over 40 h) plus, where it applies, a daily rule. Always check the state's labor department. */
export type OtRule = 'weekly' | 'daily8' | 'daily12' | 'ca'

export type Item = Synced & {
  name: string
  sku: string
  barcode: string
  hsn: string
  gstRate: number
  taxable?: boolean // US: charged sales tax or not. Missing = decided by gstRate > 0, as before
  unit: string
  company: string // manufacturer / brand
  category: string
  mrp: number
  purchaseRate: number
  saleRate: number // retail / B2C price (usually tax inclusive)
  wholesaleRate: number // B2B price (tax exclusive)
  reorderLevel: number
  rack: string
  trackBatch: boolean
  packSize?: number // how many units in a case / carton / dozen (0 or 1 = sold only loose)
  packUnit?: string // what that pack is called: case, carton, dozen
  service?: boolean // a service or fee (delivery, labour, restocking): sold on bills, never counted as stock
}

export type Batch = Synced & {
  itemId: string
  batchNo: string
  expiry: string // YYYY-MM, '' when not tracked
  mrp: number
  purchaseRate: number
}

export type PartyType = 'customer' | 'supplier' | 'both'
export type PriceTier = 'wholesale' | 'retail'

export type Party = Synced & {
  name: string
  type: PartyType
  phone: string
  email: string
  gstin: string
  stateCode: string
  taxExempt?: boolean // resale / tax-exempt customer: no tax is charged on their bills
  taxKind?: 'resale' | 'nonprofit' | 'government' | 'other' // US: why they are exempt
  taxCert?: string // US: resale / exemption certificate number on file
  taxCertState?: string // US: state that issued it
  taxCertExpires?: string // US: YYYY-MM-DD, '' when it does not expire
  taxRate?: number // US: sales-tax rate (%) for where they take delivery; overrides the shop's default
  shipTo?: string // US: delivery address when it differs from the billing address
  earlyPct?: number // US: early-payment discount, e.g. 2 in "2/10 net 30"
  earlyDays?: number // days to take that discount, e.g. 10
  address: string
  city: string
  pincode?: string
  distanceKm?: number // road distance from us, reused on e-way bills
  dlNo: string
  creditDays: number
  creditLimit: number
  priceTier: PriceTier
  openingBalance: number // + they owe us, - we owe them
  notes: string
}

export type VoucherType =
  | 'sale'
  | 'purchase'
  | 'sale_return'
  | 'purchase_return'
  | 'receipt'
  | 'payment'
  | 'expense'
  | 'adjust'

export type PayMode = 'cash' | 'upi' | 'bank' | 'cheque' | 'card' | 'credit'

export type Line = {
  itemId: string
  name: string
  hsn: string
  unit: string
  batchId: string // '' when item not batch tracked
  batchNo: string
  expiry: string
  mrp: number
  qty: number // for 'adjust' may be negative
  svc?: boolean // service / fee line: no stock moves
  listRate?: number // US: the sales-tax rate this line would carry if the customer were not exempt (0 = a non-taxable item)
  free: number
  rate: number
  discPct: number
  gstRate: number
  // computed
  taxable: number
  tax: number
  amount: number
}

export type Totals = {
  gross: number
  discount: number
  taxable: number
  cgst: number
  sgst: number
  igst: number
  roundOff: number
  total: number
}

export type Voucher = Synced & {
  type: VoucherType
  no: string
  date: string // YYYY-MM-DD
  partyId: string // '' for walk-in / expense
  partyName: string // snapshot (also used for walk-in name)
  partyGstin: string
  taxExempt?: boolean // party buys tax-free (resale customer): every line is charged at 0%
  po?: string // US: the customer's purchase-order number, printed on the invoice
  shipTo?: string // US: delivery address shown on the invoice
  exempt?: { kind: string; cert: string; state: string } // US: why no tax was charged (snapshot of the customer's certificate)
  channel: 'b2b' | 'b2c'
  interState: boolean
  placeOfSupply: string
  taxInclusive: boolean
  lines: Line[]
  totals: Totals
  paid: number // amount settled immediately (sales/purchases)
  mode: PayMode
  ref: string // cheque no, UPI ref, supplier bill no...
  chequeDate: string // for post-dated cheques
  category: string // expense category / adjustment reason
  amount: number // receipts, payments, expenses
  notes: string
  status: 'final' | 'cancelled'
  chequeDone?: boolean // cheque receipt/payment: cleared by the bank
  einv?: EInvoice
  ewb?: EWayBill
  // who did it (names are snapshots, so the record reads correctly even after a user is removed)
  createdById?: string
  createdBy?: string
  editedBy?: string
  cancelledBy?: string
}

// ---- field sales: routes (beats), orders and visits ----
/** A beat: the parties a salesman visits, in visiting order, on fixed weekdays. */
export type Route = Synced & {
  name: string
  days: number[] // 0 = Sunday … 6 = Saturday
  partyIds: string[] // visiting order; a party sits on at most one route
  salesmanIds: string[] // empty = anyone who takes orders
  notes: string
}

export type OrderLine = { itemId: string; name: string; unit: string; qty: number; free: number; rate: number; discPct: number; gstRate: number }

/** A sales order: no stock or money moves until the office turns it into an invoice. */
export type Order = Synced & {
  no: string // SO-A/2627/0001
  date: string
  partyId: string
  partyName: string
  routeId: string
  salesmanId: string
  salesmanName: string
  lines: OrderLine[]
  notes: string
  estTotal: number // estimate incl. GST; the invoice is the real figure
  status: 'open' | 'billed' | 'cancelled'
  invoiceId: string
  invoiceNo: string
  shortNote: string // what could not be supplied when billed
}

export type VisitOutcome = 'order' | 'payment' | 'no_order'
export type Visit = Synced & {
  date: string
  at: number
  routeId: string
  partyId: string
  partyName: string
  salesmanId: string
  salesmanName: string
  outcome: VisitOutcome
  reason: string // for no-order visits
  orderId: string
  amount: number // order estimate or payment collected
  geo?: { lat: number; lng: number; acc: number }
}

// ---- staff ----
export type Perm =
  | 'sell' | 'buy' | 'money_in' | 'money_out' | 'stock_adjust' | 'edit_bills' | 'all_bills'
  | 'items' | 'parties' | 'credit_terms' | 'override_credit' | 'see_costs' | 'reports' | 'edocs'
  | 'orders' | 'routes' | 'team'
  | 'data' | 'settings' | 'users'

export type Role = 'owner' | 'manager' | 'accountant' | 'sales' | 'field' | 'store'

export type User = Synced & {
  name: string
  phone: string
  role: Role
  perms: Perm[] // starts from the role's preset, can be adjusted per person
  maxDiscPct: number // highest line discount this person may give; 100 = no limit
  pinHash: string // PBKDF2-SHA256, hex
  pinSalt: string // hex
  active: boolean
}

/** Append-only activity log. Never edited after it is written (the server refuses changes too). */
export type AuditRow = Synced & {
  at: number
  userId: string
  userName: string
  action: string // login, login_failed, bill.create, bill.edit, bill.cancel, user.change, …
  ref: string // bill no., party / user name
  detail: string
}

/** What the IRP (Invoice Registration Portal) returns once it accepts an invoice. */
export type EInvoice = {
  irn: string // 64-char hash
  ackNo: string
  ackDt: string // as given by the IRP, e.g. 2026-12-21 14:05:00
  signedQr: string // signed QR payload (JWT); printed as a QR code
  status: 'active' | 'cancelled'
}

export type TransMode = '1' | '2' | '3' | '4' // road, rail, air, ship

/** Transport details (Part B) plus the e-way bill number once generated. */
export type EWayBill = {
  transMode: TransMode
  distance: number // km
  vehicleNo: string
  vehicleType: 'R' | 'O' // regular / over-dimensional cargo
  transporterId: string // GSTIN or TRANSIN of the transporter
  transporterName: string
  transDocNo: string // LR / RR / AWB no.
  transDocDate: string // YYYY-MM-DD
  no: string // e-way bill number, filled after generation
  date: string // YYYY-MM-DD generated on
  validUpto: string // YYYY-MM-DD
}

// ---- local-only derived tables (rebuilt from vouchers, never synced) ----
export type Move = {
  id: string
  voucherId: string
  type: VoucherType
  date: string
  itemId: string
  batchKey: string // batchId or itemId when not batch tracked
  partyId: string
  qty: number // +in / -out (incl. free)
  rate: number
  cost: number // unit cost at time of posting
}

export type Entry = {
  id: string
  voucherId: string
  partyId: string
  date: string
  amount: number // + increases what party owes us
  kind: string
  no: string
}

export type StockRow = { batchKey: string; itemId: string; qty: number }
export type BalRow = { partyId: string; balance: number }

export type OutboxRow = { key: string; table: SyncTable; id: string; at: number }
export type SyncTable = 'business' | 'items' | 'batches' | 'parties' | 'vouchers' | 'users' | 'audit' | 'routes' | 'orders' | 'visits' | 'employees' | 'shifts' | 'punches' | 'timeoff'
export type Meta = { key: string; value: unknown }

// ---- team: people, time clock, schedule (United States and anywhere hourly staff are paid by the hour) ----
export type Employee = Synced & {
  name: string
  phone: string
  email: string
  position: string // Cashier, Driver, Line cook, Stylist
  payType: 'hourly' | 'salary'
  rate: number // $ per hour; for salaried staff the hourly equivalent is only used for cost estimates
  otExempt?: boolean // salaried and exempt from overtime rules (the owner decides, with their accountant)
  startDate: string
  active: boolean
  pinHash: string // clock-in PIN (PBKDF2), separate from the staff login PIN
  pinSalt: string
  notes: string
}

/** One working period. 'out' is empty while the person is still clocked in. Times are epoch ms. */
export type Punch = Synced & {
  employeeId: string
  employeeName: string // snapshot
  date: string // YYYY-MM-DD the shift started
  in: number
  out: number // 0 = still working
  breakMin: number // unpaid break minutes already taken
  breakStart: number // 0 unless on a break right now
  note: string
  source: 'clock' | 'manual'
  editedBy?: string // set when a manager changed the times by hand
}

export type Shift = Synced & {
  employeeId: string // '' = open shift nobody has taken
  date: string
  start: string // HH:MM
  end: string // HH:MM (may be earlier than start for a night shift: it ends the next day)
  position: string
  note: string
}

export type TimeOff = Synced & {
  employeeId: string
  employeeName: string
  from: string
  to: string
  kind: 'pto' | 'sick' | 'unpaid'
  hours: number // paid hours per day for pto/sick
  status: 'pending' | 'approved' | 'declined'
  note: string
}
