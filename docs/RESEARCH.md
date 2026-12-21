# Research notes behind Bahi (20 Dec 2026)

Desk research only: review sites, vendor pages, trade press, GST/CBIC sources and academic papers.

Reddit, Quora, Play Store reviews and YouTube comments could not be read programmatically.
They are the **next research step**, together with 10–15 interviews with real wholesalers.
Vendor pages are marketing, so their claims are marked as such.

## 1. What hurts wholesalers today

| Pain | Evidence | How Bahi answers it |
|---|---|---|
| Credit given informally, slow collection, supply cut off over late payments | Trade press on pharma payment delays: The Week (Jul 2025), YourStory (Jul 2025). The Week's author runs a credit fintech, so there is some bias. | Bill-wise outstanding, credit days and limits, over-limit warning while billing, an overdue list on the home screen, one-tap WhatsApp reminders |
| Expiry and dead-stock losses | Vendor blogs (Logic ERP, GoFrugal) | Batch-wise stock, FEFO auto-pick, expiry warnings on the bill, an "expiring soon" panel, expiry returns grouped by supplier |
| Data loss and entries that stop matching | Vyapar reviews on Capterra and Software Advice | Append-only documents, derived balances with a one-click rebuild, sync to your own server, JSON backup |
| Mobile and desktop out of sync | Vyapar reviews (G2) | Outbox and cursor sync, per-device bill series, conflict-free merging of documents |
| Locked to one Windows PC; multi-user costs more | Tally Silver is single-user (Accountune is a competitor source); a G2 reviewer says "Tally prime is not mobile" | Runs on any device; unlimited devices per shop |
| Hard to learn; weak support and training | Marg reviews on G2, Capterra and SoftwareSuggest: "very complex for beginners", weeks-long support delays | One billing screen for B2B and B2C, plain-language labels, sample data to explore |
| Renewal and price surprises | Marg on Trustpilot (a single review) | Not addressed yet. This is a pricing and business-model decision |
| Excel is the real incumbent | People sell ready-made "wholesale manager" Excel workbooks | Excel import with loose column matching, a template, and Excel export |
| No WhatsApp invoicing | Accountune on Tally (competitor source); myBillBook and Khatabook are praised for reminders | WhatsApp share for bills and payment reminders (wa.me, no API cost) |

## 2. Competitors (prices are approximate and unverified; confirm with dealers)

- **Marg ERP 9+**
  - Price: about ₹5.5k–25k plus AMC.
  - Model: Windows, offline.
  - Strength: strongest in pharma.
  - Weaknesses: complex, weak support.
- **Busy**
  - Price: about ₹5k–22k.
  - Model: Windows-first, with a separate cloud tier.
  - Strengths: good for wholesale accounts.
  - Weaknesses: dated UI.
- **Tally Prime**
  - Price: about ₹22.5k for Silver.
  - Model: Windows.
  - Strengths: the standard among accountants.
  - Weaknesses: not inventory-first; multi-user costs extra.
- **Vyapar / myBillBook**
  - Price: cheap.
  - Model: mobile-friendly.
  - Weaknesses: shallow on batch, expiry and credit control; sync and data-loss complaints (Vyapar).
- **Khatabook**
  - Price: free.
  - What it is: a credit ledger, not inventory.
- **Zoho Inventory / GoFrugal**
  - Model: cloud-first.
  - Weaknesses: needs internet; Zoho isn't built for Indian pharma.

**The gap:** no tool is simple, works fully offline *and* syncs across devices, and also has a pharma-grade core (batch, expiry and khata) that other trades can reuse.

## 3. GST rules used in the app (verify with a CA before filing)

- **Tax type.** CGST + SGST within the state; IGST across states, decided by place of supply (the party's state code, or the GSTIN prefix).
- **Invoice numbers.** Unique per financial year, at most 16 characters, using letters, digits, `-` and `/`.
- **B2C Large.** Inter-state supply to an unregistered buyer above **₹1 lakh**. The threshold dropped from ₹2.5 lakh on 1 Aug 2024 (Tally help page).
- **HSN.** GSTR-1 Table 12 needs at least 4 digits up to ₹5 cr turnover and 6 digits above. It is split into B2B and B2C (ClearTax). Table 13 (documents issued) is mandatory.
- **E-invoice.** Threshold reported at ₹5 cr aggregate turnover as of Jan 2026. **Re-check this before launch.**
- **E-way bill.** ₹50,000 for inter-state movement; intra-state limits vary by state.
- **Pharma.** Drugs & Cosmetics Rules 1945, Rule 65(5): wholesale memos carry the seller's and buyer's names, addresses and licence numbers. Batch, expiry and MRP are standard practice, printed by every pharma tool.

## 4. Architecture research

- **Local-first software.** Kleppmann et al., Onward! 2019, Ink & Switch.
  Ideals used here: no spinners, network optional, data not trapped on one device, and the user owns the data.
- **Merge strategy.** Last-writer-wins loses concurrent edits, so it is used only for low-stakes master data.
  Ledgers and stock are append-only facts, so merging is a set union and never conflicts.
- **Numbering.** Gap-free GST numbering clashes with offline creation. A per-device series is the standard workaround.
- **Browser storage.**
  - Safari evicts script storage after 7 days of non-use unless the PWA is added to the home screen.
  - The app calls `navigator.storage.persist()`.
  - For a shop's primary data, a native shell (Capacitor or Tauri with SQLite) is the safer long-term packaging.
- **Inventory record accuracy.** DeHoratius & Raman (2008), *Management Science* 54(4), found **65%** of 369,567 retail inventory records inaccurate.
  Accuracy improved with audits and fell with complexity.
  This is why Bahi derives stock from documents, logs every adjustment with a reason, and makes physical-count corrections a first-class entry.
- **SME adoption barriers.** PayNearby industry surveys report cost (18%), poor internet (29%) and resistance to new tech (36%).
  These are industry-sponsored, so use them with caution.

## Sources

- https://inkandswitch.com/essay/local-first/
- https://econpapers.repec.org/RePEc:inm:ormnsc:v:54:y:2008:i:4:p:627-641
- https://help.tallysolutions.com/tally-prime/gstr-1/b2c-large-invoices-5a-5b/
- https://cleartax.in/s/mandatory-hsn-code-reporting-gstr1-1a
- https://tallysolutions.com/gst/e-invoicing-limit-india/
- https://www.taxguru.in/goods-and-service-tax/gst-invoice.html
- https://cdsco.gov.in/opencms/resources/UploadCDSCOWeb/2022/drug_rules/Drugs%20Rules,%201945.pdf
- https://www.g2.com/products/marg-erp/reviews
- https://www.capterra.com/p/180579/Vyapar/reviews/
- https://www.softwaresuggest.com/marg-pharmacy/reviews
- https://www.accountune.com/tally-prime-limitations (competitor source)
- https://www.theweek.in/news/health/2025/07/22/india-s-pharma-paradox-why-the-medicine-supply-chain-is-crumbling-under-payment-delays.html
- https://gofrugal.com/distribution/wholesale-pharma-software.html (vendor)
- https://developer.apple.com/forums/thread/710157
- https://sqlite.org/wasm/doc/trunk/persistence.md
