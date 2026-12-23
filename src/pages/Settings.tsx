import { useEffect, useRef, useState } from 'react'
import { db, getMeta, requestPersistence, saveRecord, setMeta } from '../lib/db'
import { STATES, validGstin } from '../lib/format'
import { REGIONS, REGION_LIST, region, setRegion, type RegionCode } from '../lib/region'
import { INDUSTRIES, defaultBusiness, industriesFor, starterItems } from '../lib/industry'
import { OT_RULES, US_STATES, fmtPhoneUS, otRuleFor, startingRate, usState, validZip } from '../lib/us'
import { loadUsDemo } from '../lib/seed-us'
import { useBusiness } from '../lib/hooks'
import { backupJson, downloadTemplate, exportEverything, importWorkbook, lastBackupAt, removeUnusedItems, restoreJson } from '../lib/io'
import { rebuildAll } from '../lib/post'
import { loadDemo } from '../lib/seed'
import { getConfig, onSync, registerShop, setConfig, syncNow, type SyncConfig, type SyncState } from '../lib/sync'
import type { Business, Features, Industry } from '../lib/types'
import { Field, Icon, PageHead, toast } from '../ui'
import { audit, can, useSession } from '../lib/auth'
import { StaffSection } from './Staff'
import { SubscriptionCard } from './Plan'

export type SetupChoices = { starter: boolean; cloud: boolean }
const HOSTED = /^https?:$/.test(location.protocol) && !/^5\d{3}$/.test(location.port) // served by a Bahi server, not the Vite dev server

export function BusinessForm({ initial, onSaved, compact }: { initial: Business; onSaved?: (c: SetupChoices) => void; compact?: boolean }) {
  const [b, setB] = useState<Business>(initial)
  const rg = REGIONS[b.region ?? 'IN']
  const IN = rg.indiaDocs
  setRegion(rg.code) // labels and number formats follow the country picked here, even before it is saved
  const [starter, setStarter] = useState(true)
  const [cloud, setCloud] = useState(HOSTED)
  const set = (p: Partial<Business>) => setB(x => ({ ...x, ...p }))
  const US = rg.code === 'US'
  const setIndustry = (i: Industry) => set({ industry: i, features: { ...INDUSTRIES[i].features } })
  /** New country: offer that country's kinds of business, and forget details that only made sense in the old one. */
  function setCountry(c: RegionCode) {
    const ind: Industry = c === 'US' ? 'us_general' : 'general'
    set({ region: c, stateCode: c === 'IN' ? '05' : '', gstin: '', industry: ind, features: { ...INDUSTRIES[ind].features }, taxRate: undefined, otRule: undefined })
  }
  function setUsState(code: string) {
    const was = startingRate(b.stateCode)
    set({ stateCode: code, taxRate: b.taxRate === undefined || b.taxRate === was ? startingRate(code) : b.taxRate, otRule: otRuleFor(code) })
  }
  const toggle = (k: keyof Features) => set({ features: { ...b.features, [k]: !b.features[k] } })
  async function save() {
    if (!b.name.trim()) { document.querySelector<HTMLInputElement>('input[data-biz-name]')?.focus(); return toast('Business name is required', 'bad') }
    if (IN && !validGstin(b.gstin)) return toast('GSTIN looks wrong', 'bad')
    if (IN && b.pincode && !/^[1-9]\d{5}$/.test(b.pincode)) return toast('PIN code must be 6 digits', 'bad')
    if (IN && b.einvoice && !b.gstin) return toast('E-invoicing needs your GSTIN', 'bad')
    if (US && !validZip(b.pincode ?? '')) return toast('ZIP code should be 5 digits (or 5+4)', 'bad')
    if (US && b.taxRate !== undefined && !(b.taxRate >= 0 && b.taxRate <= 20)) return toast('Sales tax rate should be between 0 and 20%', 'bad')
    await saveRecord('business', { ...b, gstin: b.gstin.trim().toUpperCase() })
    if (initial.updatedAt) await audit('settings.change', 'Business details', '')
    toast('Business details saved')
    onSaved?.({ starter: starter && (IN || US) && !initial.updatedAt, cloud })
  }
  return (
    <div>
      <div className="form-grid">
        <Field label="Country" span={2} hint={initial.updatedAt ? 'The country is fixed once you start billing, because it sets the currency and tax.' : rg.note || undefined}>
          <select disabled={!!initial.updatedAt} value={rg.code} onChange={e => setCountry(e.target.value as RegionCode)}>
            {REGION_LIST.map(r => <option key={r.code} value={r.code}>{r.name} · {r.symbol} · {r.taxName}</option>)}
          </select>
        </Field>
      </div>
      <h3 className="sec tight">{US ? 'What kind of business is it?' : 'What do you sell?'}</h3>
      <div className="industry-grid">
        {industriesFor(rg.code).map(k => (
          <button key={k} className={'industry' + (b.industry === k ? ' on' : '')} onClick={() => setIndustry(k)}>
            <span className="ind-ico" aria-hidden>{INDUSTRIES[k].icon}</span><b>{INDUSTRIES[k].label}</b><span>{INDUSTRIES[k].hint}</span>
          </button>
        ))}
      </div>
      {!compact && (
        <div className="feature-row">
          {([['batches', US ? 'Lot numbers' : 'Batch-wise stock'], ['expiry', US ? 'Best-by / expiry dates' : 'Expiry dates'], ['freeQty', US ? 'Free goods / promos' : 'Free qty / schemes'], ['mrp', US ? 'MSRP / list price' : 'MRP'], ['drugLicence', 'Drug licence on bills']] as [keyof Features, string][]).filter(([k]) => !(US && k === 'drugLicence')).map(([k, l]) => (
            <label key={k} className="check"><input type="checkbox" checked={b.features[k]} onChange={() => toggle(k)} /> {l}</label>
          ))}
        </div>
      )}
      <div className="form-grid">
        <Field label="Business name" span={2}><input data-biz-name aria-invalid={false} value={b.name} onChange={e => set({ name: e.target.value })} placeholder="As printed on your bills" /></Field>
        <Field label="Phone"><input value={b.phone} onChange={e => set({ phone: e.target.value })} onBlur={() => US && set({ phone: fmtPhoneUS(b.phone) })} /></Field>
        {US && <Field label="State" hint={usState(b.stateCode) ? `State rate ${usState(b.stateCode)!.rate}% · local add-on averages ${usState(b.stateCode)!.avgLocal}%` : 'Pick the state you ship from'}>
          <select value={b.stateCode} onChange={e => setUsState(e.target.value)}><option value="">Select state…</option>{US_STATES.map(s => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select>
        </Field>}
        {US && <Field label="Sales tax rate (%)" hint="Your usual combined rate (state + city / county). Customers can have their own.">
          <input type="number" step="any" min={0} max={20} value={b.taxRate ?? ''} placeholder="0" onChange={e => set({ taxRate: e.target.value === '' ? undefined : Number(e.target.value) })} />
        </Field>}
        {IN && <Field label="State">
          <select value={b.stateCode} onChange={e => set({ stateCode: e.target.value })}>{STATES.map(([c, n]) => <option key={c} value={c}>{c} · {n}</option>)}</select>
        </Field>}
        <Field label={rg.taxIdLabel} hint={!IN || validGstin(b.gstin) ? rg.taxIdHint : <span className="bad-t">Not a valid GSTIN: check every character (15 in total)</span>}><input aria-invalid={IN && !validGstin(b.gstin)} value={b.gstin} onChange={e => { const g = e.target.value.toUpperCase(); set({ gstin: g, ...(IN && validGstin(g) && g && STATES.some(([c]) => c === g.slice(0, 2)) ? { stateCode: g.slice(0, 2) } : {}) }) }} /></Field>
        {b.features.drugLicence && <Field label="Drug licence nos." span={2}><input value={b.dlNo} onChange={e => set({ dlNo: e.target.value })} placeholder="20B: … , 21B: …" /></Field>}
        <Field label={US ? 'Default payment terms (net days)' : 'Default credit days'} hint={US ? '30 = Net 30, 0 = due on receipt' : undefined}><input type="number" value={b.defaultCreditDays} onChange={e => set({ defaultCreditDays: Number(e.target.value) || 0 })} /></Field>
        <Field label="Address" span={2}><input value={b.address} onChange={e => set({ address: e.target.value })} /></Field>
        <Field label="City / town"><input value={b.city ?? ''} onChange={e => set({ city: e.target.value })} /></Field>
        <Field label={rg.postcodeLabel}><input inputMode={IN ? 'numeric' : 'text'} maxLength={IN ? 6 : 10} value={b.pincode ?? ''} onChange={e => set({ pincode: IN ? e.target.value.replace(/\D/g, '') : e.target.value })} /></Field>
        {!compact && <>
          {IN && <div className="span4">
            <label className="check"><input type="checkbox" checked={!!b.einvoice} onChange={() => set({ einvoice: !b.einvoice })} /> E-invoicing applies to me</label>
            <div className="hint">Turn on if your turnover crossed ₹5 crore in any year since 2017-18. B2B bills and credit notes then need an IRN; Bahi prepares the upload file and prints the IRN and QR.</div>
          </div>}
          <Field label="Email" span={2}><input value={b.email} onChange={e => set({ email: e.target.value })} /></Field>
          {US && <Field label="Overtime rule" span={2} hint={OT_RULES[b.otRule ?? otRuleFor(b.stateCode)].hint + '. An estimate for timesheets: your payroll provider decides.'}>
            <select value={b.otRule ?? otRuleFor(b.stateCode)} onChange={e => set({ otRule: e.target.value as Business['otRule'] })}>{(Object.keys(OT_RULES) as (keyof typeof OT_RULES)[]).map(k => <option key={k} value={k}>{OT_RULES[k].label}</option>)}</select>
          </Field>}
          {US && <Field label="Automatic unpaid meal break (minutes)" hint="Taken off shifts over 6 hours when no break was clocked. 0 = off."><input type="number" min={0} max={90} value={b.autoBreakMin ?? 0} onChange={e => set({ autoBreakMin: Number(e.target.value) || 0 })} /></Field>}
          <Field label={IN ? 'Bank / UPI details (printed on bills)' : 'Bank details (printed on bills)'} span={2}><input value={b.bankDetails} onChange={e => set({ bankDetails: e.target.value })} /></Field>
          <Field label="Terms printed on bills" span={4}><input value={b.terms} onChange={e => set({ terms: e.target.value })} /></Field>
        </>}
      </div>
      {compact && (
        <div className="setup-opts">
          {(IN || US) && INDUSTRIES[b.industry].catalog.length > 0 && (
            <label className="check"><input type="checkbox" checked={starter} onChange={e => setStarter(e.target.checked)} />
              <span>Start with {INDUSTRIES[b.industry].catalog.length} typical {INDUSTRIES[b.industry].label.toLowerCase()} items<small className="muted">{US ? 'Example items and prices to edit or delete. Whether each is taxable differs by state: check yours.' : 'With HSN, GST and pack sizes filled in. Edit or delete any of them. Check GST rates with your CA.'}</small></span></label>
          )}
          {HOSTED && <label className="check"><input type="checkbox" checked={cloud} onChange={e => setCloud(e.target.checked)} />
            <span>Back up online and use on more devices<small className="muted">Free trial, no card needed. Bahi still works with no internet.</small></span></label>}
        </div>
      )}
      <div className="row end gap"><button className="btn primary" onClick={save}>{compact ? 'Start using Bahi' : 'Save business details'}</button></div>
    </div>
  )
}

/** A fresh business: the country follows the browser's language (en-US starts in the United States), and can be changed on the form. */
function startBusiness(): Business {
  const lang = typeof navigator !== 'undefined' ? navigator.language : ''
  const us = /^en-US$/i.test(lang)
  const biz = defaultBusiness(us ? 'us_general' : 'general')
  if (us) { biz.region = 'US'; biz.stateCode = ''; biz.terms = 'Payment due per the terms above. Late balances may be subject to a service charge. Returns need prior approval.' }
  return biz
}

export function Onboarding({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<'choose' | 'fresh' | 'join'>('choose')
  const [busy, setBusy] = useState(false)
  async function finishSetup(c: SetupChoices) {
    const biz = await db.business.get('biz')
    if (c.starter && biz) for (const it of starterItems(biz.industry, biz.features, biz.taxRate ?? 0)) await saveRecord('items', it)
    if (c.cloud && biz) {
      try {
        const cfg = await registerShop(location.origin, biz.name)
        await setConfig(cfg); void syncNow()
      } catch { toast('Could not reach the server. You can switch on online backup later in Settings.', 'bad') }
    }
    await setMeta('onboarded', true)
    onDone()
  }
  const usFirst = typeof navigator !== 'undefined' && /^en-US$/i.test(navigator.language) // a US browser sees the US edition first
  async function demo(us: boolean) {
    setBusy(true)
    try { await (us ? loadUsDemo() : loadDemo()); toast(us ? 'Sample US wholesaler loaded' : 'Sample pharma wholesaler loaded'); onDone() } finally { setBusy(false) }
  }
  return (
    <div className="onboard">
      <div className="onboard-card">
        <div className="brand-big"><span className="logo">ब</span><div><h1>Bahi</h1><p className="muted">{usFirst ? 'Inventory, invoicing and team hours for wholesalers and small businesses. Works without internet.' : 'Stock, billing and khata for wholesalers. Works without internet.'}</p></div></div>
        {mode === 'choose' && (
          <div className="choices">
            <button className="choice" onClick={() => setMode('fresh')}><b>Set up my business</b><span>Two minutes. Import your Excel sheets after.</span></button>
            {usFirst ? <><button className="choice" disabled={busy} onClick={() => demo(true)}><b>{busy ? 'Loading sample…' : 'Explore with sample data (United States)'}</b><span>A grocery wholesaler in Texas with a day's work waiting: a text order to read, late payers to chase, a delivery that came up short, credits vendors owe, and a team on the clock.</span></button><button className="choice" disabled={busy} onClick={() => demo(false)}><b>{busy ? 'Loading sample…' : 'Explore with sample data (India)'}</b><span>A pharma wholesaler with stock, GST bills, dues and expiring batches.</span></button></> : <><button className="choice" disabled={busy} onClick={() => demo(false)}><b>{busy ? 'Loading sample…' : 'Explore with sample data (India)'}</b><span>A pharma wholesaler with stock, GST bills, dues and expiring batches.</span></button><button className="choice" disabled={busy} onClick={() => demo(true)}><b>{busy ? 'Loading sample…' : 'Explore with sample data (United States)'}</b><span>A grocery wholesaler in Texas with a day's work waiting: a text order to read, late payers to chase, a delivery that came up short, credits vendors owe, and a team on the clock.</span></button></>}
            <button className="choice" onClick={() => setMode('join')}><b>Join my shop from another device</b><span>Use the shop ID and key from Settings → Sync on the first device.</span></button>
          </div>
        )}
        {mode === 'fresh' && <BusinessForm initial={startBusiness()} compact onSaved={finishSetup} />}
        {mode === 'join' && <JoinShop onJoined={async () => { await setMeta('onboarded', true); onDone() }} />}
        {mode !== 'choose' && <button className="link" onClick={() => setMode('choose')}>← Back</button>}
      </div>
    </div>
  )
}

function JoinShop({ onJoined }: { onJoined: () => void }) {
  const [cfg, setCfg] = useState<SyncConfig>({ url: location.origin.startsWith('http://localhost:5') ? 'http://localhost:8787' : location.origin, shopId: '', key: '' })
  const [code, setCode] = useState('A')
  const [busy, setBusy] = useState(false)
  async function join() {
    setBusy(true)
    try {
      await setConfig(cfg)
      await setMeta('deviceCode', code.toUpperCase())
      await syncNow()
      const biz = await db.business.get('biz')
      if (!biz) throw new Error('Could not download shop data. Check the server address, shop ID and key.')
      toast('Joined ' + biz.name)
      onJoined()
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'bad') } finally { setBusy(false) }
  }
  return (
    <div className="form-grid">
      <Field label="Sync server address" span={4}><input value={cfg.url} onChange={e => setCfg({ ...cfg, url: e.target.value })} /></Field>
      <Field label="Shop ID" span={2}><input value={cfg.shopId} onChange={e => setCfg({ ...cfg, shopId: e.target.value.trim() })} /></Field>
      <Field label="Shop key" span={2}><input value={cfg.key} onChange={e => setCfg({ ...cfg, key: e.target.value.trim() })} /></Field>
      <Field label="This device's bill series" hint="Each device needs its own letter (A, B, C…) so bill numbers never clash offline"><input maxLength={2} value={code} onChange={e => setCode(e.target.value.toUpperCase())} /></Field>
      <div className="span4 row end"><button className="btn primary" disabled={busy} onClick={join}>{busy ? 'Downloading…' : 'Join shop'}</button></div>
    </div>
  )
}

export default function Settings() {
  const biz = useBusiness()
  const { staffMode, user } = useSession()
  const [sync, setSync] = useState<SyncState | null>(null)
  const [cfg, setCfg] = useState<SyncConfig | null>(null)
  const [url, setUrl] = useState('http://localhost:8787')
  const [code, setCode] = useState('A')
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const [usage, setUsage] = useState('')
  const [lastBk, setLastBk] = useState(0)
  const [confirmErase, setConfirmErase] = useState(false)
  const [unused, setUnused] = useState<number | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const restoreRef = useRef<HTMLInputElement>(null)
  useEffect(() => onSync(setSync), [])
  useEffect(() => {
    getConfig().then(c => { setCfg(c); if (c) setUrl(c.url) })
    getMeta('deviceCode', 'A').then(setCode)
    navigator.storage?.persisted?.().then(setPersisted)
    navigator.storage?.estimate?.().then(e => setUsage(`${((e.usage ?? 0) / 1048576).toFixed(1)} MB used`))
    lastBackupAt().then(setLastBk)
  }, [])

  async function createShop() {
    try {
      const c = await registerShop(url, biz?.name ?? 'My shop')
      await setConfig(c); setCfg(c); await syncNow(); toast('Sync is on. Your data is being backed up.')
    } catch (e) { toast('Could not reach the sync server: ' + (e instanceof Error ? e.message : e), 'bad') }
  }
  async function stopSync() { await setConfig(null); setCfg(null); toast('Sync turned off on this device') }
  async function onImport(f?: File) {
    if (!f) return
    try { const r = await importWorkbook(f); toast(`Imported ${r.items} new items and ${r.parties} parties` + (r.updated ? `, updated ${r.updated} you already had` : '') + (r.skipped ? `. ${r.skipped} parties were already there` : '')); await audit('data.import', f.name, `${r.items} items, ${r.parties} parties`) }
    catch (e) { toast('Import failed: ' + (e instanceof Error ? e.message : e), 'bad') }
  }
  async function onRestore(f?: File) {
    if (!f) return
    try { await restoreJson(f); await audit('data.restore', f.name); toast('Backup restored') } catch (e) { toast('Restore failed: ' + (e instanceof Error ? e.message : e), 'bad') }
  }
  async function erase() {
    await db.delete(); localStorage.clear(); location.hash = ''; location.reload()
  }

  return (
    <div className="settings">
      <PageHead title="Settings" sub={staffMode && user ? `Logged in as ${user.name}` : undefined} />
      {!can('settings') && !can('data') && !can('users') && <div className="empty"><p className="empty-title">Nothing to change here</p><p>Use the gear next to your name to change your PIN. Ask the owner for anything else.</p></div>}
      {can('settings') && <section className="card pad-lg">{biz && <BusinessForm key={biz.updatedAt} initial={biz} />}</section>}

      {can('settings') && <SubscriptionCard />}

      {(can('users') || !staffMode) && <StaffSection />}

      {can('settings') && <section className="card pad-lg">
        <h3 className="sec tight"><Icon name="cloud" /> Sync &amp; multi-device</h3>
        <p className="muted ux">Bahi saves every bill on this device first, so it works with no internet. Turn on sync to back up to your own server and use the same shop on more counters, a laptop and a phone.</p>
        {cfg ? (
          <div className="sync-box">
            <div className="kv"><span>Status</span><b className={sync?.status === 'error' ? 'bad-t' : sync?.status === 'idle' ? 'good-t' : ''}>{({ idle: 'Up to date', syncing: 'Syncing…', offline: 'Offline, will sync when back', error: 'Problem', off: 'Off' } as Record<string, string>)[sync?.status ?? 'off']}{sync?.lastAt ? ` · last synced ${new Date(sync.lastAt).toLocaleTimeString()}` : ''}</b></div>
            {sync?.message && <div className="banner bad">{sync.message}</div>}
            <div className="kv"><span>Waiting to upload</span><b>{sync?.pending ?? 0} changes</b></div>
            <div className="kv"><span>Server</span><code>{cfg.url}</code></div>
            <div className="kv"><span>Shop ID</span><code>{cfg.shopId}</code></div>
            <div className="kv"><span>Shop key</span><code>{cfg.key}</code></div>
            <p className="muted small">To add another device: open Bahi there, choose “Join my shop”, and enter the ID and key above. Keep the key private: it unlocks your data.</p>
            <div className="row gap"><button className="btn primary" onClick={() => syncNow()}>Sync now</button><button className="btn" onClick={stopSync}>Turn off on this device</button></div>
          </div>
        ) : (
          <div className="row gap wrap">
            <input className="grow" value={url} onChange={e => setUrl(e.target.value)} placeholder="https://your-sync-server" aria-label="Sync server address" />
            <button className="btn primary" onClick={createShop}>Turn on sync</button>
          </div>
        )}
        <div className="form-grid mt">
          <Field label="This device's bill series" hint="Example: INV-A/2627/0001. Use a different letter on each device.">
            <input maxLength={2} value={code} onChange={e => setCode(e.target.value.toUpperCase())} onBlur={() => setMeta('deviceCode', code || 'A').then(() => toast('Bill series set to ' + (code || 'A')))} />
          </Field>
          <div className="field span3"><span className="lbl">Storage on this device</span>
            <span>{persisted ? 'Protected from automatic clean-up' : 'Browser may clear data under storage pressure'}{usage ? ' · ' + usage : ''}</span>
            {!persisted && <button className="link" onClick={async () => setPersisted(await requestPersistence())}>Protect my data</button>}
          </div>
        </div>
      </section>}

      {can('data') && <section className="card pad-lg">
        <h3 className="sec tight"><Icon name="upload" /> Move from Excel</h3>
        <p className="muted ux">Bring your existing item list (with opening stock, batch and expiry) and party list (with opening balances). Column names are matched loosely, so most sheets work as they are.</p>
        <div className="row gap wrap">
          <button className="btn" onClick={downloadTemplate}><Icon name="download" /> Download template</button>
          <button className="btn primary" onClick={() => fileRef.current?.click()}><Icon name="upload" /> Import Excel / CSV</button>
          <input ref={fileRef} type="file" hidden accept=".xlsx,.xls,.csv" onChange={e => { void onImport(e.target.files?.[0]); e.target.value = '' }} />
          <button className="btn" onClick={async () => setUnused(await removeUnusedItems(true))}>Clean up unused items</button>
        </div>
        {unused !== null && (unused === 0 ? <p className="muted small">Every item has been bought or sold. Nothing to clean up.</p> : (
          <div className="banner info row gap wrap"><span>{unused} items were never bought, sold or counted (like starter items you did not need). Remove them from your lists?</span>
            <button className="btn sm primary" onClick={async () => { const n = await removeUnusedItems(); await audit('data.cleanup', `${n} unused items`, ''); setUnused(null); toast(`Removed ${n} unused items`) }}>Remove {unused}</button>
            <button className="btn sm" onClick={() => setUnused(null)}>Keep them</button></div>))}
      </section>}

      {can('data') && <section className="card pad-lg">
        <h3 className="sec tight"><Icon name="download" /> Backup &amp; export</h3>
        <p className="muted">Last backup file: {lastBk ? new Date(lastBk).toLocaleString(region().locale) : 'never'}. Keep a copy on a pen drive or Google Drive every week, even with sync on.</p>
        <div className="row gap wrap">
          <button className="btn primary" onClick={async () => { await backupJson(); await audit('data.backup', 'Full backup') }}>Download full backup</button>
          <button className="btn" onClick={() => restoreRef.current?.click()}>Restore from backup</button>
          <input ref={restoreRef} type="file" hidden accept=".json" onChange={e => { void onRestore(e.target.files?.[0]); e.target.value = '' }} />
          <button className="btn" onClick={async () => { await exportEverything(); await audit('data.export', 'Excel export') }}>Export to Excel</button>
          <button className="btn" onClick={async () => { await rebuildAll(); toast('Stock and balances recalculated from all bills') }}>Recalculate stock &amp; balances</button>
        </div>
      </section>}

      {can('settings') && can('data') && <section className="card pad-lg danger-zone">
        <h3 className="sec tight">Erase this device</h3>
        <p className="muted">Deletes all Bahi data stored in this browser. Synced data on the server stays.</p>
        {confirmErase ? <div className="row gap"><button className="btn danger" onClick={erase}>Yes, erase everything here</button><button className="btn" onClick={() => setConfirmErase(false)}>Keep my data</button></div>
          : <button className="btn danger-outline" onClick={() => setConfirmErase(true)}>Erase data on this device</button>}
      </section>}
    </div>
  )
}
