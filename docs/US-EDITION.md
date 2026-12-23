# Bahi for the United States

Pick **United States** as the country at setup (a browser set to US English starts there) and Bahi becomes a US inventory, invoicing and team-hours tool: dollars, MM/DD/YYYY, US sales tax, resale certificates, Net 30 terms, a time clock with overtime, and plain US wording ("Invoice", "Collections", "Customers & vendors") in place of the Indian terms. The same app, data format and sync server serve India, the UK and Europe; nothing changes for those shops.

Who it is built for:

1. **Wholesalers and distributors** that sell to other businesses on credit: grocery and ethnic food, beverage and snacks, restaurant supply, janitorial and packaging, beauty, building supply, apparel, general merchandise.
2. **Small wholesalers** with one location and a handful of people, who today run on Excel, paper or QuickBooks plus a spreadsheet.
3. **Small businesses that need stock and staff in one place**: restaurants and cafes, salons, repair shops, contractors, small retail.

Try it without typing anything: on the first screen choose **Explore with sample data (United States)**. It loads a fictional Texas grocery wholesaler ("Demo Wholesale Foods LLC (sample data)") in the middle of a working day: a customer's text order waiting to be read, two late payers to chase (one with a broken promise), a delivery that came up short, credits two vendors owe, a cost rise to price in, a shelf count due, plus resale customers, lots and best-by dates, Net 30 invoices and a team with two weeks of timesheets. The sample clock-in PIN for every employee is `1234`. It is sample data, not a secret.

## The daily work it takes over

A stock list and an invoice printer are not a reason to buy. These eight jobs are, because a small distributor does each of them by hand today, on paper, in a spreadsheet or from memory. The home screen is a work queue built from them: orders to invoice, stops to deliver, money to collect, customers on hold, checks to deposit, items to order, late vendor orders, credits vendors owe, costs that went up, counts that are due.

| The job today | What Bahi does instead |
|---|---|
| **Orders arrive as texts, WhatsApp messages and emails**, and someone retypes each one. | **Read a customer's message.** Paste the message (or share it to Bahi from an Android phone) and pick the customer. Bahi builds a draft order: "the usual" starts from their last invoice, "plus 2 cases chickpeas" adds a line, "no ghee this week" removes one, cases are turned into units, the customer's agreed prices are used, and delivery notes are kept. Lines it is unsure of are flagged for a person to fix. It works offline and nothing leaves the device. |
| **Chasing late payers** from an aging report, when someone remembers. | **Collections work list.** Each morning it says who to contact and how: a reminder from 1 day late, a phone call from 10, a firm statement from 30, a credit hold from 60, a final notice from 90. It records every contact and every promise to pay; a broken promise goes back to the top of the list. A customer on hold cannot be invoiced until they pay or the owner releases them. Checks in hand are listed until deposited. Reminders open the owner's own text or mail app. |
| **Checking a delivery against the vendor's invoice** by eye, and forgetting the credit for what was short or damaged. | **Purchase orders and receiving.** Receive against the order line by line: good, damaged, not delivered, with the lot number, best-by date and a photo of the paperwork. Part deliveries stay open. Anything billed but short, damaged or wrong becomes a **credit the vendor owes**, listed with its dollar value until it is credited or dropped, with a message ready to send the vendor. Late orders are flagged. |
| **Vendor costs creep up** and selling prices do not follow. | **Price check.** When the cost on a delivery differs from the last one, Bahi lists the item, what the old price now loses per month, and a new price that keeps the same margin, including customers with an agreed price. Apply it or keep the price, one item at a time. |
| **Drivers come back with a paper slip**, and a short or refused case turns into an argument weeks later. | **Deliveries.** Each wholesale invoice is a stop with directions and a call button. At the door the driver records what was handed over, why anything was short, damaged or refused, the receiver's name and signature, and any payment taken. Bahi makes the credit memo at the invoiced price, writes off damaged goods, and keeps a printable proof of delivery. |
| **Reordering by walking the shelves** or by gut feel. | **Reorder list.** Worked out from the last 45 days of sales, what is already on order and how long each vendor takes; quantities cover about 20 days and round up to whole cases. It is grouped by vendor, so one tap makes the purchase order, and it shows the vendor invoices coming due next to it. |
| **A full stock-take once a year**, with the books wrong in between. | **Count a few items a day.** A short list in shelf order: fast sellers every 30 days, steady ones every 60, slow ones every 120. A blind-count option hides the book quantity. Each difference is saved with a reason and corrects the inventory; the screen shows inventory accuracy and the dollar value lost. |
| **A recall means digging through invoices** to find who got the lot. | **Lot trace.** Type a lot number or an item: where it came from, every customer who received it with phone, email, invoices and quantities, and what is still on the shelf. Download the customer list, copy the email addresses, or open a recall notice per customer. |

## What it does

| Need | What Bahi does |
|---|---|
| **Sales tax** | A default rate for your business (pick your state to start from its average combined rate), a per-customer rate for customers who take delivery elsewhere, and a per-item "charge sales tax" flag. Counter sales are tax-exclusive; invoices show the tax separately and the line amounts before tax. |
| **Resale and exempt customers** | Mark a customer exempt (resale, nonprofit, government, other) with a certificate number, the issuing state and an expiry date. The invoice records the reason and certificate. Certificates are flagged **expiring in 30 days**, **expired** or **missing**, on the home screen, on the invoice form (a red banner) and in the sales-tax report, because selling tax-free without a valid certificate can leave you owing the tax. |
| **Invoices** | US layout on Letter paper: invoice number, customer PO, terms and due date, bill-to and ship-to, lot and best-by columns, per-line tax or "exempt", early-pay discount text (2/10 Net 30), "pay by" line, credit memos. Sent by the owner's own mail app (`mailto:`) or phone (`sms:`). Bahi sends nothing itself. |
| **Customer terms** | Net days per customer, an early-pay discount (the 2 in 2/10 Net 30), credit limits with a warning at billing, a customer balance with ageing, payment reminders. |
| **Inventory** | Items sold by the case or each, UPC barcodes with a check-digit warning, lot numbers and best-by dates with earliest-expiry-first picking, reorder levels and a reorder list, purchase entry, adjustments. **Service or fee** items (delivery, labor, restocking) are billed but never counted as stock. |
| **Reports** | **Sales & tax**: sales before tax, taxable, exempt and non-taxable totals, tax by rate, tax by delivery state, an exempt-customer table with certificate status, and CSV downloads (sales-tax summary, QuickBooks, Xero). Also outstanding ageing, best-by and returns, and profit. |
| **Time clock** | Employees clock in and out with a PIN on a shared tablet or phone, with breaks; a manager can correct punches. A punch still open after 16 hours is flagged on the timesheet as a probable forgotten clock-out, and a manager can correct it. |
| **Timesheets and overtime** | Weekly hours with an overtime estimate: weekly over 40 hours (federal), or the daily-overtime rules of California (over 8 hours, double time over 12), Alaska and Nevada (over 8) and Colorado (over 12). Estimated wages and **labor as a % of sales**. A **payroll hours CSV** for your payroll provider. |
| **Schedule and time off** | A weekly shift schedule by person, with open shifts, copy last week and a printable sheet; time-off requests with approve and decline. |
| **Roles** | The staff-login roles from the India edition apply: owner, manager, accountant, billing, warehouse. Billing staff do not see purchase costs or profit. |
| **Works offline** | It is an installable web app that keeps working without internet and syncs when it is back. |

Starter catalogs and settings (`src/lib/industry-us.ts`) exist for: grocery, beverage and snacks, food-service supply, janitorial and packaging, beauty, building supply, apparel, general wholesale, restaurant, salon, repair shop, retail and contractor.

## What it is not

Be plain about these with customers.

- **Not an accounting system.** It keeps stock, invoices, balances and hours; your bookkeeper keeps the books. Sales go to QuickBooks or Xero as **CSV files**. There is no live sync, and the column names in those files are an example layout: **do one test import into each before you tell a customer it works.**
- **Not payroll.** It records hours and estimates overtime. It does not calculate pay, withhold tax or file anything. Overtime rules differ by state and employer (meal breaks, regular-rate calculations, union agreements, local rules); the estimate is a guide and your payroll provider has the last word.
- **Not a sales-tax engine.** The rate is the default for your business plus an optional rate per customer. Bahi does not look up rates by address, split tax by city or county, track nexus thresholds, or file returns. The state average rates and the starter "taxable or not" flags are examples: which items are taxable differs by state, so check yours.
- **No card or ACH processing.** Bahi records how a customer paid; it does not take the payment. It does not replace a POS.
- **Order reading is for typed messages only.** It reads text that is pasted or shared into it. It does not listen to voicemail, read a photo of a handwritten list or open a PDF, and it does not connect to a phone number or inbox. It matches words to your item names with fixed rules, with no AI service behind it, so unusual wording is flagged for a person. Sharing from Android has not been tested on a real phone yet.
- **Vendor credits are a list, not accounting.** Bahi tracks what each vendor owes you and for what. It does not post the credit to your books or the vendor's.
- **Deliveries have no route planning.** Stops follow the order of your saved sales routes and each has a directions link; Bahi does not optimize the route or track the truck.
- **No EDI**, no multi-warehouse, no recipe costing, no purchase-order approval workflow. The lot trace is a fast way to find who received a lot; it is **not** the same as meeting the FDA food traceability rule (FSMA 204), which has specific records and events and whose enforcement date the FDA has pushed to 20 July 2028.
- **Not for pharmacies.** Prescription, insurance-claim, HIPAA and controlled-substance records are outside what Bahi does.
- **Hosting.** The shop's data lives on its own devices and syncs to your server. Backups, the 1099 and sales-tax obligations of your own business, and data-protection duties are yours to check with a CPA or lawyer. This is not legal or tax advice.

## Research behind it (22 December 2026)

Read as a starting point, not as verified market data. Many pricing pages are vendor-written, some disagree with each other, and several sites could not be fetched. Prices change: confirm any number on the vendor's own page before you quote it.

**Why these eight jobs.** A second round of research looked at what small US wholesale distributors, independent pharmacies and small retailers do by hand each day. Its conclusions, and how far to trust them:

- **Best first customer:** a small wholesale distributor (food, grocery, beverage, janitorial, convenience supply; roughly 2 to 50 people) whose customers order by text, phone and email. Small retailers come second. Independent pharmacies are a poor fit: their main problems are insurance reimbursement and regulated records, and they already run specialist pharmacy systems.
- **The order of the eight jobs** (order entry, collections, receiving and vendor credits, cost changes, delivery records, reordering, counting, lot trace) is a ranking by how often the problem came up and how directly it costs money. It is a hypothesis.
- **Weak evidence.** Most sources were software vendors describing the problem their product solves. Owner forums and review sites could not be read. No source measured hours or dollars lost. **Interview 10 to 15 owners before you rely on this ranking.**
- **What the single-purpose tools cost**, from vendor pages: inventory tools from about $99 to several hundred dollars a month plus onboarding fees, collections tools around $250 a month, route tools around $45 a driver a month, invoice-and-cost tools for restaurants over $300 a location a month. A small business's whole software budget is often little more than $100 a month, which is the case for one tool that does all eight.

- **QuickBooks Online** is what most small US businesses and their bookkeepers already use: roughly $38 / $85 / $140 / $340 a month across its four tiers (1 / 3 / 5 / 25 users). Its inventory handling for wholesalers is the commonly cited weak spot (lots, units of measure, barcodes); the sources saying so are mostly competitors, so treat that as a lead, not a fact.
- **Zoho Inventory:** about $29 / $79 / $129 / $249 a month on annual billing, with a free plan (50 orders a month). **inFlow:** its own pages disagree on pricing (entry tiers around $99 a month, a 5-user tier around $299 to $379, and an onboarding fee). **Acctivate:** a one-time price near $8,000. All of these are stock-focused.
- **Staff scheduling and time clocks are cheap or free**: Homebase has a free plan (one location, up to 10 people) and paid tiers around $24 to $30 a location; When I Work is priced per user (a few dollars). So a time clock alone is a poor reason to buy: Bahi's case is stock, invoicing, customer balances and staff hours in one place.
- **Resale certificates** are state-specific. The Multistate Tax Commission's uniform certificate is accepted by about 36 states and the Streamlined Sales Tax certificate by about 24; some states do not accept another state's certificate (Florida is a commonly cited example), and expiry rules vary. That is why Bahi stores the issuing state and an expiry date per customer and warns before it passes.
- **Sales tax:** five states have no statewide sales tax (Alaska, Delaware, Montana, New Hampshire, Oregon). State base rates in the app come from the Tax Foundation's table dated 1 January 2026; California, Utah and Virginia include mandatory local add-ons. A mid-2026 table exists and was not checked. Local rates vary within a state.
- **Overtime:** the federal rule is over 40 hours a week. California, Alaska, Nevada and Colorado add daily overtime. FLSA record keeping is 3 years for payroll records and 2 years for time cards (state rules can be longer).
- **1099s:** the 1099-NEC/MISC reporting threshold rises to $2,000 from 2026 and the 1099-K threshold went back to $20,000 and 200 transactions. Bahi does not file these; they matter to the bookkeepers you will talk to.
- **Not researched:** what ethnic-grocery distributors actually use today, how common 2/10 Net 30 terms really are, how UPCs map to case and each, and how many small wholesalers exist by size. Ask your first customers.

Sources by name: Tax Foundation (state and local sales-tax rates, 2026); Multistate Tax Commission and Streamlined Sales Tax Governing Board (certificates); US Department of Labor, Fact Sheet #21 (recordkeeping); FDA and Federal Register document 2025-14967 (FSMA 204 enforcement date); the vendors' own pricing pages for QuickBooks, Zoho, inFlow, Acctivate, Homebase, When I Work and MarketMan; SHRM and Harvest for state overtime summaries.

## Selling it in dollars

A shop that signs up from a US setup is billed in dollars: the server stores a currency per shop, and the admin page shows rupee and dollar revenue separately.

1. **Prices.** `PLANS` at the top of `server/server.mjs` holds a rupee price and a dollar price (`usd`) per plan. The dollar figures there ($29, $59, $99) are **placeholders**. Set your own.
2. **Take the payment with Stripe.** Create a **Payment Link** in your own Stripe account for each plan. Add metadata `plan` (starter, business or pro) and `months` to the link so the server knows what was bought.
3. **Tell the server.** In `.env` set `PAY_URL_USD` to the link (Bahi appends `?client_reference_id=<shop id>`), `SUPPORT_EMAIL` to the address shown on the renew banner, and `STRIPE_WEBHOOK_SECRET` to the signing secret (`whsec_...`) of a Stripe webhook that points to `https://your-server/api/pay/stripe` and sends `checkout.session.completed` and `checkout.session.async_payment_succeeded`.
4. **What the server does.** It checks the signature and rejects anything older than 5 minutes, ignores unpaid sessions, counts each Stripe payment once, and extends that shop from the current end date. If `PAY_URL_USD` is empty, a dollar shop's renew button opens an email to `SUPPORT_EMAIL`, and you record the payment by hand on the `/admin` page.
5. **Test with Stripe's test mode first**, using Stripe's own test cards. `node server/saas-test.mjs` covers the webhook logic against a throwaway server; it does not talk to Stripe.

Rupee and dollar shops can live on one server. `PAY_URL` (Razorpay) is only given to rupee shops and `PAY_URL_USD` only to dollar shops.

## Before a real customer relies on it

- Have a CPA check the sales-tax behavior for their state and product mix, and the overtime rules for theirs.
- Do one test import of the QuickBooks or Xero CSV into the system their bookkeeper uses.
- Print one invoice, one purchase order and one proof of delivery on paper and read each end to end: business details, terms, tax lines, exempt wording, signature.
- Put 20 real customer messages through the order reader and note what it gets wrong. Share one from an Android phone.
- Have a driver record one real delivery on a phone, with a signature, outdoors.
- Sit with 10 to 15 owners and ask which of the eight jobs costs them the most. Reorder the pitch to match.
- Replace the placeholder USD prices, and decide how you will back up the server.
- "Bahi" is a common word and the name has not been trademark-searched for US software or billing.
- Email and text reminders open the owner's own mail or phone app. If you do your own outreach, US rules apply (CAN-SPAM for email; no cold texts without consent under the TCPA). That is general information, not legal advice.
