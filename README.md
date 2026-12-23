# Bahi: stock, billing and khata for wholesalers

Offline-first inventory, GST billing and payment tracking for small and mid-size wholesalers and distributors.
It starts with pharma, and an industry switch covers FMCG, hardware, garments and general trade.

It replaces the "one Excel file for everything" setup: B2B and B2C bills, credit (udhaar), collections, batch and expiry stock, returns and GST, all in one app.
It runs as an installable app on Windows, Mac, Android and iPhone.
It works with no internet at all, and it syncs several counters and phones when you're online.

## Run it

```bash
npm install
npm start            # builds, then serves app + sync server on http://localhost:8787
# or, while developing:
npm run dev          # app on http://localhost:5173 (sync server: npm run server)
```

Open the URL in Chrome or Edge, then use **Install app** from the address bar.
On Android, use Chrome → menu → **Add to Home screen**.
After the first load, the app opens and works with the network unplugged.

On first launch, choose **Explore with sample data** to see a filled-in pharma wholesaler.

## What it does

| Area | Features |
|---|---|
| Billing | Wholesale (B2B) and counter (B2C) bills in one screen, keyboard-first (Alt+N, Ctrl+S, Ctrl+P), barcode search, last rate charged to that party, discount %, free qty schemes (10+1), tax-inclusive or exclusive rates, CGST/SGST vs IGST by place of supply, round-off, A4 GST invoice with HSN summary, drug licence numbers, batch/expiry/MRP, amount in words, WhatsApp share, on-screen preview |
| Stock | Batch-wise stock, First-Expiry-First-Out batch picking, stock and expiry warnings while billing, reorder levels, purchase entry creates batches and costs (free goods included), stock adjustments (opening, damage, expiry write-off), item movement history |
| Khata / money | Party ledger with running balance, bill-wise outstanding (payments settle the oldest bill first), credit days and credit-limit warnings at billing, payment in/out by cash/UPI/bank/cheque (post-dated cheque date), expenses, WhatsApp payment reminders |
| Returns | Sale returns (credit notes) and purchase returns (debit notes); the expiry report groups near-expiry batches by the supplier they came from, with a one-click "make expiry return" |
| Reports | Sales register, tax by rate, approximate net GST, **GSTR-1 workbook** (b2b, b2cl, b2cs, cdnr, hsn, docs), outstanding ageing (not due / 1–30 / 31–60 / 61–90 / 90+), expiry value at risk, gross and net profit with item-wise margin |
| E-invoice & e-way bill | Per bill and in bulk (Reports → E-invoice & e-way): checks the required fields, then downloads IRP e-invoice JSON (schema v1.1, INV and CRN, with batch/expiry and optional transport details so the IRP also makes the e-way bill) and e-way bill bulk-generation JSON (sales, sale and purchase returns). The portal's result file (JSON or Excel) is imported back to attach IRN, Ack no., signed QR and EWB no. by bill number, or they can be typed in. The printed invoice carries the IRN, QR code and EWB number. Bills with an IRN are locked against editing; cancelling warns about the 24-hour IRP/EWB cancellation window. E-way bill validity is worked out at 200 km a day |
| Staff & roles | Optional: until the owner turns staff logins on, Bahi is single-user as before. Each person gets a name, a 4-8 digit PIN and a role (Owner, Manager, Accountant, Billing/sales, Godown/store) whose 17 permissions can be adjusted per person. Billing staff don't see purchase rates, stock value, margins or profit, and have a discount cap (default 5%). Credit-limit overrides need permission and are logged. Without "see everyone's bills", staff see only their own in the day book. Logins work offline (PINs stored as salted PBKDF2 hashes); the screen auto-locks after idle time; 5 wrong PINs trigger growing pauses; a one-time owner recovery code resets a forgotten PIN. Every bill records who made, edited and cancelled it, and an append-only activity log covers logins, wrong PINs, bill edits with old → new amounts, cancellations, credit-term and rate changes, staff changes and data export or restore |
| Field sales & routes | Routes (beats): parties in visiting order, the days they run and the salesmen assigned. **My route** shows today's stops with dues, overdue amount and a Call button; each stop leads to a phone-first order form (usual items for that party, last rate, stock, steppers for qty/free, discount capped by the person's limit). A stop with no order records a reason (shop closed, stock enough, payment pending…); collecting a payment from a stop counts as a visit. Orders don't move stock or money. The office sees open orders, prints a combined **pick list** for the godown (with stock and shortfall), and turns an order into an invoice in one click: batches are picked earliest-expiry first, quantities are capped at stock and the shortfall is noted on the order. A daily **visits report** shows per salesman: planned, visited, productive %, order value and money collected. Optional: record the phone's location at the moment a visit is logged. New role **Field salesman** (take orders, collect payments) opens straight to My route |
| Data | Excel/CSV import of items (with opening stock, batch, expiry) and parties (with opening balances), with loose column matching; template download; full Excel export; JSON backup and restore; "recalculate" rebuilds all stock and balances from documents |

## Architecture (why it is offline-safe and scales)

```
 Device (browser / installed PWA)                         Sync server (server/server.mjs)
 ┌──────────────────────────────────────┐                ┌───────────────────────────────┐
 │ React UI                             │                │ Node, built-in node:sqlite,   │
 │   │ writes                           │   push outbox  │ zero dependencies             │
 │   ▼                                  │ ─────────────▶ │                               │
 │ IndexedDB (Dexie)                    │                │ shops(id, key_hash)           │
 │   source records: business, items,   │ ◀───────────── │ changes(seq, shop, table, id, │
 │   batches, parties, vouchers         │ pull since seq │         updatedAt, device,    │
 │   derived caches: moves, entries,    │                │         json)                 │
 │   stock, balances (rebuildable)      │                │ last-writer-wins per record   │
 │   outbox (what to push)              │                └───────────────────────────────┘
 └──────────────────────────────────────┘
```

- **Local first.** Every write goes to IndexedDB on the device, so billing never waits on the network.
  The service worker precaches the app, and the app asks the browser for persistent storage.
- **Facts, not counters.** Stock and balances are never stored as editable numbers.
  They are derived from vouchers: stock moves and ledger entries.
  Two counters billing offline at the same time each add their own documents, and merging is a union, so there is no conflict and no lost sale.
  Edits to the *same* record (a party's phone, say) resolve last-writer-wins by `(updatedAt, deviceId)`.
- **GST-safe numbering offline.** Each device has its own series letter.
  Numbers look like `INV-A/2627/0001`: 16 characters or fewer, and they restart each financial year.
- **Deterministic batch ids** (`item|BATCHNO`). Two devices entering the same batch offline converge on one record.
- **Multi-tenant server.** Each shop has an id and a secret key; only the key's SHA-256 hash is stored.
  The protocol is two endpoints (`POST /api/shops`, `POST /api/sync`).
  The same tables map directly onto Postgres partitioned by `shop_id` when one SQLite file is no longer enough.
- **Second-device test.** `node server/device-sim.mjs <url> <shopId> <key>` pulls a shop as "device B" and pushes a payment, to check sync end to end.

## Deploying the sync server

The server is one file with no npm dependencies (Node 22.5 or newer).
Run `npm run build`, then `node server/server.mjs` on any VPS or container.
Put it behind HTTPS (Caddy or nginx), set `PORT` / `DB` as needed, and back up the `.db` file.

## Selling Bahi as a subscription service

One server hosts many shops. Each shop has a plan and a "valid until" date; you manage them at **`/admin`** (a page served by the same server), so nobody has to run anything by hand.

- **Sign-up:** a new shop that ticks "Back up online" in the setup wizard gets a free trial (14 days) automatically. Sign-ups are limited to 10 per hour per address.
- **Plans:** `PLANS` at the top of `server/server.mjs` (name, price, staff logins). The prices there are placeholders for the revenue figures in the admin page. Set your own.
- **Admin page** (`/admin`): customers, plan, status, last used, record count; record a payment (extends from the current end date), edit plan or date, suspend, issue a new key, add a customer yourself, **delete** a customer (meant for test shops: you type its name to confirm, and a customer with recorded payments needs a second yes because their payments go too); payments list; monthly revenue estimate.
- **When a plan ends:** a few days of grace (`GRACE_DAYS`, default 3), then the server stops accepting new records. The shop can still open the app, view and export everything. The app shows a banner and refuses new bills until the date is extended, and unlocks by itself at the next sync.
- **Offline:** the app never stops working because of the network. A device that has not reached the server for 10 days after the plan's end date asks to connect once.
- **Dollar shops:** a shop that signs up from the US setup is billed in dollars (`usd` prices in `PLANS`). `PAY_URL_USD` (a Stripe Payment Link), `SUPPORT_EMAIL` and `STRIPE_WEBHOOK_SECRET` turn on `POST /api/pay/stripe`; rupee shops keep using `PAY_URL` and Razorpay. Details in [docs/US-EDITION.md](docs/US-EDITION.md).
- **Money:** `RAZORPAY_WEBHOOK_SECRET` turns on `POST /api/pay/webhook` (signature checked, each payment counted once). A captured payment whose notes contain `shop` (the shop ID), `plan` and `months` extends that shop. `PAY_URL` is the renewal link shown in the app (the shop ID is appended as `?shop=`). Until you have wired a payment link that sends those notes, use **Record payment** in the admin page.
- **Admin key:** set `ADMIN_KEY`, or one is created on first start and printed once. `node server/server.mjs --show-admin-key` prints it again.
- Other settings: `SUPPORT_PHONE` (WhatsApp number shown on the renew banner), `TRIAL_DAYS`.
- **Limit to know:** the lock in the app can be bypassed by someone technical on their own device. The server-side stop (no sync, no backup, no second device) is the part that cannot.

## One app, several countries

The setup wizard asks for a country: **India** (GST, e-invoice, e-way bill, GSTR-1), the **United States**, the **United Kingdom**, **Ireland**, **Germany**, **France**, the **Netherlands**, **Spain** and **Italy**. The country sets the currency, number and date formats, tax name and rates, the tax-ID label and the invoice layout, and hides the features that exist only in India. Outside India there is one tax (VAT or sales tax), and the Reports tab has Xero and QuickBooks CSV exports instead of GSTR-1. The country is fixed once billing starts.

**The United States edition goes much further** (resale certificates, per-customer sales tax, Net 30 and 2/10 terms, a PIN time clock, overtime timesheets, schedules, US wording): see [docs/US-EDITION.md](docs/US-EDITION.md) for what it does, what it deliberately does not do, and how to bill US shops in dollars with Stripe.

The tax rates, taxability flags, starter item lists and CSV column names for every country other than India are examples written from general knowledge. Check them with an accountant before real use.

## One app, many kinds of wholesaler

The setup wizard offers pharma, grocery/FMCG, cold drinks and water, clothes, hardware, mobiles/electronics, and "other". Each sets the right features (batch and expiry, free-quantity schemes, MRP, drug licence), units and categories, and can start the shop with a list of typical items (HSN, GST, pack sizes filled in; `src/lib/industry.ts`). Items can be sold by the case or loose: set "units in one case" on the item and the bill gets a **+ case** button, with stock shown as "8 case 4 bottle". The Excel import copes with real-world sheets (title lines above the headers, "Closing Stock", "Pcs in Case", GST typed as 5% or stored as 0.05, total rows) and refreshes items that already exist instead of duplicating them. The starter GST rates and prices are examples: confirm HSN and GST with your CA.

## Tests

```
npm test            # bill maths, GSTIN, expiry, validation, e-invoice, insights, Hindi; real-world Excel imports; a 4,000-bill shop (about 1 minute)
npm run test:saas   # subscriptions: trial, plans, expiry lock, payments, webhook, admin, tenant isolation (starts its own throwaway server)
npm run test:sync   # sync server: access, all tables, conflicts, append-only audit, bad input, paging (needs the server running)
```

`npm test` also covers the US daily-work features on the US sample business (`tests/intake.test.ts`, `tests/ops.test.ts`): reading a customer's message into an order, the collections ladder and credit hold, receiving against a purchase order and vendor credits, cost-change pricing, deliveries and their credit memos, shelf counts, and lot trace. See [docs/US-EDITION.md](docs/US-EDITION.md).

The bill-maths test runs 5,000 random bills and checks that CGST/SGST on the bill, in the HSN table and in the e-invoice file agree to the paisa.

## Safeguards worth knowing

- A bill can't be saved with a negative quantity or rate, or a discount over 100%. An expired batch can't be sold, and selling more than the stock needs a second press of Save.
- A purchase of an expiry-tracked item needs an expiry (typed as MM/YY), so the stock always shows in expiry alerts.
- GSTINs are checked with their check digit, so a mistyped character is caught on the spot.
- A bad link or a deleted record shows a plain "can't find that" page, and a crash in one screen shows a recovery screen instead of a blank app.
- The sync server skips a malformed change instead of rejecting the whole batch, so one bad record can never stop a shop from syncing.

## Known limits / next steps

- **E-invoice / e-way bill are file-based.** Bahi makes the upload files and reads the results; it does not call the IRP or EWB APIs directly, because that needs a GSP/ERP API licence and the taxpayer's API credentials. A GSP connector on the sync server is the next step. The JSON layouts follow the published v1.1 e-invoice schema and common e-way bill bulk samples, and have not yet been accepted by the live portals: test a few with the IRP/EWB sandbox before relying on them. State-specific intra-state e-way bill limits are not modelled (₹50,000 is used everywhere).
- **Staff logins are enforced on the device, not the server.** Screens and the core save and cancel functions check permissions, but the sync server still trusts the shared shop key. Someone with developer tools on an unlocked device could read local data or bypass the checks. A short PIN's hash can also be brute-forced by anyone who copies the database. What the server does guarantee: activity-log rows can't be changed once synced, so tampering after the fact is visible from any other device. Next step: per-user server tokens, so the server itself rejects changes a role isn't allowed to make.
- **Not built yet:** post-dated-cheque reminders, and route maps or optimisation (route order is set by hand; location is a single point per visit, not tracking).
- **Accountant handoff:** there is no Tally XML export yet; the Excel and GSTR-1 exports are what the accountant works from. Outside India the exports are Xero and QuickBooks CSV files, with no live sync, and their column layout should be test-imported once.
- **United States:** not payroll (hours and an overtime estimate only), not a sales-tax engine (no address lookup, no city or county split, no returns), no card or ACH processing, no EDI, one stock location per business. See [docs/US-EDITION.md](docs/US-EDITION.md).
- **Server security:** `/api/shops` creates shops without sign-up. Add proper accounts, rate limiting and HTTPS before exposing it publicly.
- **Browser storage:** this can still be cleared by the user. Keep the weekly backup habit, or wrap the app in Capacitor or Tauri (real SQLite) for a native build.
- **Compliance:** confirm GST thresholds and the pharma invoice fields with a CA before using this for real filing (see `docs/RESEARCH.md`).

## Working smarter (less typing)

- **Needs your attention** on Home: overdue money, cheques due, items to order, batches expiring, orders waiting to be billed. One tap opens each.
- **Collect money**: everyone who owes you, oldest and biggest first, with a one-tap WhatsApp reminder (Hindi or English, whichever you are using), "Send next reminder", Call and "Got payment". Cheques (including post-dated) are tracked until you mark them cleared.
- **What to order**: worked out from the last 45 days of sales (speed, days of stock left), grouped by the supplier you usually buy from. Send the list on WhatsApp or turn it into a purchase entry with quantities and rates filled in.
- **Billing**: "Repeat last bill", "usually buys" chips for the chosen party, last rate per party, warning when a rate is below cost (only for people who may see costs).
- **Charts** (Reports): sales by month, busy weekdays, how money came in, best customers and items, sales by company, and a stock-age histogram with a list of slow-moving stock.
- **Day summary** to WhatsApp, and a nudge if no backup was taken for a week.

## Hindi / English

The globe button (sidebar, or top bar on a phone) switches the whole app between English and हिन्दी; the choice is remembered. Text is swapped on screen by `src/i18n.ts` using the dictionaries in `src/i18n-words.ts`, `src/i18n-extra.ts` and the number patterns in `src/i18n-patterns.ts`. Anything without a Hindi entry stays in English. To add one, put the exact English text as the key. Printed bills stay in English.
