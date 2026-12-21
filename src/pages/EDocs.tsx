import { useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, saveRecord } from '../lib/db'
import { fmtDate, money, today } from '../lib/format'
import {
  blankTransport, downloadEinvoices, downloadEwbs, einvApplies, einvProblems, ewbKind, ewbNeeded, ewbProblems, ewbValidUpto,
  hasIrn, importPortalResult, setEinvoice, setEwb, EWB_LIMIT, type ImportResult,
} from '../lib/gstdocs'
import type { Business, EWayBill, Party, TransMode, Voucher } from '../lib/types'
import { Empty, Field, Stat, go, numIn, toast } from '../ui'
import { audit } from '../lib/auth'

const MODES: [TransMode, string][] = [['1', 'Road'], ['2', 'Rail'], ['3', 'Air'], ['4', 'Ship']]

function Problems({ list, tone = 'bad' }: { list: string[]; tone?: 'bad' | 'warn' }) {
  if (!list.length) return null
  return <ul className={'problems ' + tone}>{list.map(p => <li key={p}>{p}</li>)}</ul>
}

function reportImport(r: ImportResult) {
  const parts = [r.irn && `${r.irn} IRN`, r.ewb && `${r.ewb} e-way bill`].filter(Boolean)
  toast(parts.length ? `Attached ${parts.join(' and ')}${r.unmatched.length ? ` · not matched: ${r.unmatched.slice(0, 3).join(', ')}` : ''}` : 'Nothing in that file matched a bill here', parts.length ? undefined : 'bad')
}

function ImportButton({ only, label = 'Import portal result' }: { only?: Voucher; label?: string }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <button className="btn" onClick={() => ref.current?.click()}>{label}</button>
      <input ref={ref} type="file" hidden accept=".json,.xlsx,.xls,.csv" onChange={async e => {
        const f = e.target.files?.[0]; e.target.value = ''
        if (!f) return
        try { reportImport(await importPortalResult(f, only)) } catch (err) { toast('Could not read that file: ' + (err as Error).message, 'bad') }
      }} />
    </>
  )
}

/** Panel on a bill: e-invoice (IRN) and e-way bill for this one voucher. */
export function EDocsPanel({ v, biz, party }: { v: Voucher; biz: Business; party?: Party }) {
  const einvOn = einvApplies(v, biz)
  const kind = ewbKind(v)
  if (!einvOn && !kind) return null
  return (
    <section className="card edocs">
      <h3 className="sec tight">GST e-documents</h3>
      {einvOn && <EinvBlock v={v} biz={biz} party={party} />}
      {kind && <EwbBlock v={v} biz={biz} party={party} einvOn={einvOn} />}
    </section>
  )
}

function EinvBlock({ v, biz, party }: { v: Voucher; biz: Business; party?: Party }) {
  const [manual, setManual] = useState(false)
  const [m, setM] = useState({ irn: '', ackNo: '', ackDt: '', signedQr: '' })
  const [confirmCancel, setConfirmCancel] = useState(false)
  const { errors, warnings } = einvProblems(v, biz, party)
  const label = v.type === 'sale_return' ? 'credit note' : 'invoice'

  if (v.einv?.status === 'cancelled') return (
    <div className="edoc"><div className="edoc-head"><b>E-invoice</b><span className="tag bad">IRN cancelled</span></div>
      <p className="muted small">IRN {v.einv.irn.slice(0, 16)}… was cancelled. Make a new bill if the sale still stands.</p></div>
  )

  if (hasIrn(v)) return (
    <div className="edoc">
      <div className="edoc-head"><b>E-invoice</b><span className="tag good">IRN generated</span></div>
      <div className="kv">
        <span className="muted">IRN</span><code>{v.einv!.irn}</code>
        <span className="muted">Ack no. / date</span><span>{v.einv!.ackNo || '—'} · {v.einv!.ackDt || '—'}</span>
        <span className="muted">Signed QR</span><span>{v.einv!.signedQr ? 'Saved, printed on the bill' : <span className="warn-t">Not saved: import the IRP result to print the QR</span>}</span>
      </div>
      <p className="muted small">This {label} is locked. To change it, issue a credit or debit note.</p>
      {!v.einv!.signedQr && <div className="row gap wrap"><ImportButton only={v} /></div>}
      <div className="row gap wrap mt">
        {confirmCancel ? <>
          <span className="small">Cancel the IRN on the IRP first (allowed within 24 hours of generation; after that, issue a credit note).</span>
          <button className="btn danger sm" onClick={async () => { await setEinvoice(v, { ...v.einv!, status: 'cancelled' }); await audit('irn.cancel', v.no, v.einv!.irn.slice(0, 16) + '…'); setConfirmCancel(false); toast('IRN marked cancelled') }}>It is cancelled on the IRP</button>
          <button className="btn sm" onClick={() => setConfirmCancel(false)}>Back</button>
        </> : <button className="btn sm" onClick={() => setConfirmCancel(true)}>Mark IRN cancelled</button>}
      </div>
    </div>
  )

  return (
    <div className="edoc">
      <div className="edoc-head"><b>E-invoice</b><span className="tag warn">IRN pending</span></div>
      <p className="muted small">B2B {label}s need an IRN from the Invoice Registration Portal before they go to the buyer.
        Download the file, upload it at <b>einvoice1.gst.gov.in → e-Invoice → Bulk Upload</b>, then import the result here.</p>
      <Problems list={errors} /><Problems list={warnings} tone="warn" />
      <div className="row gap wrap">
        <button className="btn primary" disabled={!!errors.length} onClick={() => downloadEinvoices([v])}>Download e-invoice JSON</button>
        <ImportButton only={v} />
        <button className="btn ghost" onClick={() => setManual(x => !x)}>{manual ? 'Close' : 'Type in IRN'}</button>
      </div>
      {manual && (
        <div className="form-grid mt">
          <Field label="IRN (64 characters)" span={4}><input className="mono" value={m.irn} onChange={e => setM({ ...m, irn: e.target.value.trim() })} /></Field>
          <Field label="Ack no."><input value={m.ackNo} onChange={e => setM({ ...m, ackNo: e.target.value.trim() })} /></Field>
          <Field label="Ack date"><input value={m.ackDt} placeholder="2026-12-21 14:05" onChange={e => setM({ ...m, ackDt: e.target.value })} /></Field>
          <Field label="Signed QR code text" span={2} hint="Optional: paste it to print the QR"><input className="mono" value={m.signedQr} onChange={e => setM({ ...m, signedQr: e.target.value.trim() })} /></Field>
          <div className="span4 row end gap">
            <button className="btn primary" onClick={async () => {
              if (!/^[0-9a-f]{64}$/i.test(m.irn)) return toast('IRN must be 64 letters and digits (0-9, a-f)', 'bad')
              await setEinvoice(v, { ...m, status: 'active' }); setManual(false); toast('IRN saved')
            }}>Save IRN</button>
          </div>
        </div>
      )}
    </div>
  )
}

function EwbBlock({ v, biz, party, einvOn }: { v: Voucher; biz: Business; party?: Party; einvOn: boolean }) {
  const [t, setT] = useState<EWayBill>(() => v.ewb ?? blankTransport(party))
  const [editing, setEditing] = useState(!v.ewb?.no)
  const [manual, setManual] = useState({ no: '', date: today() })
  const needed = ewbNeeded(v)
  const [open, setOpen] = useState(needed || !!v.ewb?.no) // small bills need no e-way bill: keep the form out of the way
  const set = (p: Partial<EWayBill>) => setT(x => ({ ...x, ...p }))
  const problems = ewbProblems(v, biz, party, t)
  const dirty = JSON.stringify(t) !== JSON.stringify(v.ewb ?? blankTransport(party))

  async function saveTransport() {
    const saved = { ...t, vehicleNo: t.vehicleNo.toUpperCase().replace(/[\s-]/g, ''), transporterId: t.transporterId.toUpperCase().trim() }
    if (saved.no) saved.validUpto = ewbValidUpto(saved.date, saved.distance, saved.vehicleType)
    await setEwb(v, saved)
    setT(saved)
    // remember the distance for this party's next e-way bill
    if (party && saved.distance && !party.distanceKm) await saveRecord('parties', { ...party, distanceKm: saved.distance })
    toast('Transport details saved')
    return saved
  }

  if (!open) return (
    <div className="edoc compact">
      <div className="edoc-head"><b>E-way bill</b><span className="tag">Not required below {money(EWB_LIMIT)}</span>
        <button className="link small" onClick={() => setOpen(true)}>Prepare one anyway</button></div>
    </div>
  )

  return (
    <div className="edoc">
      <div className="edoc-head"><b>E-way bill</b>
        {v.ewb?.no ? <span className="tag good">EWB {v.ewb.no}</span> : needed ? <span className="tag warn">Needed: value above {money(EWB_LIMIT)}</span> : <span className="tag">Optional below {money(EWB_LIMIT)}</span>}
      </div>
      {v.type === 'purchase' && <p className="muted small">Usually your supplier makes this. Make it here only if they did not.</p>}
      {v.ewb?.no && (
        <div className="kv">
          <span className="muted">Generated</span><span>{fmtDate(v.ewb.date)} · valid up to <b>{fmtDate(v.ewb.validUpto)}</b> midnight{v.ewb.validUpto < today() ? <span className="tag bad">Expired</span> : ''}</span>
          <span className="muted">Vehicle</span><span>{v.ewb.vehicleNo || <span className="warn-t">No vehicle (Part B) yet</span>}{v.ewb.transporterName ? ' · ' + v.ewb.transporterName : ''}</span>
        </div>
      )}
      {editing ? (
        <>
          <div className="form-grid mt">
            <Field label="Mode"><select value={t.transMode} onChange={e => set({ transMode: e.target.value as TransMode })}>{MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="Distance (km)" hint={party?.pincode && biz.pincode ? `PIN ${biz.pincode} → ${party.pincode}` : undefined}><input type="number" value={t.distance || ''} onChange={e => set({ distance: numIn(e.target.value) })} /></Field>
            <Field label="Vehicle no."><input value={t.vehicleNo} placeholder="UK07AB1234" onChange={e => set({ vehicleNo: e.target.value.toUpperCase() })} /></Field>
            <Field label="Vehicle type"><select value={t.vehicleType} onChange={e => set({ vehicleType: e.target.value as 'R' | 'O' })}><option value="R">Regular</option><option value="O">Over-dimensional</option></select></Field>
            <Field label="Transporter ID" hint="GSTIN or TRANSIN, if a transporter carries it"><input value={t.transporterId} onChange={e => set({ transporterId: e.target.value.toUpperCase() })} /></Field>
            <Field label="Transporter name"><input value={t.transporterName} onChange={e => set({ transporterName: e.target.value })} /></Field>
            <Field label="LR / RR / AWB no."><input value={t.transDocNo} onChange={e => set({ transDocNo: e.target.value })} /></Field>
            <Field label="LR date"><input type="date" value={t.transDocDate} onChange={e => set({ transDocDate: e.target.value })} /></Field>
          </div>
          <Problems list={problems} tone={needed ? 'bad' : 'warn'} />
          {einvOn && v.type === 'sale' && !hasIrn(v) && <p className="muted small">Save transport details before downloading the e-invoice JSON: the IRP then makes the e-way bill together with the IRN.</p>}
          {einvOn && hasIrn(v) && !v.ewb?.no && <p className="muted small">IRN exists: on the e-way bill portal use <b>Generate by IRN</b>, or upload the file below.</p>}
          <div className="row gap wrap">
            <button className="btn" disabled={!dirty} onClick={saveTransport}>Save transport details</button>
            <button className="btn primary" disabled={!!problems.length} onClick={async () => {
              const saved = dirty ? await saveTransport() : t
              await downloadEwbs([{ ...v, ewb: saved }])
            }}>Download e-way bill JSON</button>
            <ImportButton only={v} />
            {v.ewb?.no && <button className="btn ghost" onClick={() => { setT(v.ewb!); setEditing(false) }}>Close</button>}
          </div>
          {!v.ewb?.no && (
            <div className="row gap wrap mt">
              <span className="muted small">Already generated on the portal?</span>
              <input style={{ width: 160 }} placeholder="12-digit EWB no." value={manual.no} onChange={e => setManual({ ...manual, no: e.target.value.replace(/\D/g, '') })} />
              <input type="date" style={{ width: 'auto' }} value={manual.date} onChange={e => setManual({ ...manual, date: e.target.value })} />
              <button className="btn sm" onClick={async () => {
                if (manual.no.length !== 12) return toast('E-way bill numbers have 12 digits', 'bad')
                const base = dirty ? await saveTransport() : t
                await setEwb(v, { ...base, no: manual.no, date: manual.date, validUpto: ewbValidUpto(manual.date, base.distance, base.vehicleType) })
                setEditing(false); toast('E-way bill number saved')
              }}>Save EWB no.</button>
            </div>
          )}
        </>
      ) : (
        <div className="row gap wrap mt">
          <button className="btn sm" onClick={() => setEditing(true)}>Change vehicle / transport</button>
          <button className="btn sm ghost" onClick={async () => { await setEwb(v, { ...v.ewb!, no: '', date: '', validUpto: '' }); setT({ ...t, no: '' }); setEditing(true); toast('E-way bill number removed') }}>Remove EWB no.</button>
        </div>
      )}
    </div>
  )
}

/** Reports tab: everything in a date range that still needs an IRN or an e-way bill, in one upload. */
export function EDocsReport({ from, to }: { from: string; to: string }) {
  const biz = useLiveQuery(() => db.business.get('biz'))
  const data = useLiveQuery(async () => {
    const vs = await db.vouchers.where('date').between(from, to, true, true).filter(v => v.status === 'final' && v.lines.length > 0).sortBy('date')
    const parties = new Map((await db.parties.toArray()).map(p => [p.id, p]))
    return { vs, parties }
  }, [from, to])
  if (!biz || !data) return <div className="loading">Loading…</div>
  const { vs, parties } = data
  const einv = vs.filter(v => einvApplies(v, biz))
  const irnPending = einv.filter(v => !v.einv)
  const irnReady = irnPending.filter(v => !einvProblems(v, biz, parties.get(v.partyId)).errors.length)
  const ewb = vs.filter(v => ewbNeeded(v) && !v.ewb?.no)
  const ewbReady = ewb.filter(v => !ewbProblems(v, biz, parties.get(v.partyId), v.ewb).length)

  return (
    <div>
      {!biz.einvoice && (
        <div className="banner">E-invoicing is off. Turn it on in Settings if your turnover in any year since 2017-18 crossed ₹5 crore.</div>
      )}
      <div className="stats">
        {biz.einvoice && <Stat label="B2B bills needing IRN" value={irnPending.length} tone={irnPending.length ? 'warn' : 'good'} sub={`${irnReady.length} ready to upload`} />}
        {biz.einvoice && <Stat label="IRN done" value={einv.length - irnPending.length} />}
        <Stat label={`E-way bills pending (> ${money(EWB_LIMIT)})`} value={ewb.length} tone={ewb.length ? 'warn' : 'good'} sub={`${ewbReady.length} have transport details`} />
      </div>

      {biz.einvoice && <>
        <div className="panel-head spaced"><h3>E-invoices to register</h3>
          <div className="row gap wrap">
            <button className="btn primary" disabled={!irnReady.length} onClick={async () => { const n = await downloadEinvoices(irnReady); toast(`${n} invoices in one file`) }}>Download JSON ({irnReady.length})</button>
            <ImportButton label="Import IRP result" />
          </div>
        </div>
        {irnPending.length ? <DocTable vs={irnPending} problems={v => einvProblems(v, biz, parties.get(v.partyId)).errors} /> : <Empty title="Every B2B bill in this period has an IRN" />}
      </>}

      <div className="panel-head spaced"><h3>E-way bills to generate</h3>
        <div className="row gap wrap">
          <button className="btn primary" disabled={!ewbReady.length} onClick={async () => { const n = await downloadEwbs(ewbReady); toast(`${n} e-way bills in one file`) }}>Download JSON ({ewbReady.length})</button>
          <ImportButton label="Import EWB result" />
        </div>
      </div>
      {ewb.length ? <DocTable vs={ewb} problems={v => ewbProblems(v, biz, parties.get(v.partyId), v.ewb)} /> : <Empty title={`No movement above ${money(EWB_LIMIT)} is missing an e-way bill`} />}
      <p className="muted small mt">Upload e-invoices at einvoice1.gst.gov.in (Bulk Upload) and e-way bills at ewaybillgst.gov.in (Generate Bulk). Import the result file to attach the numbers to each bill.
        Bills with problems open on click: fix the party or business details, then come back.</p>
    </div>
  )
}

function DocTable({ vs, problems }: { vs: Voucher[]; problems: (v: Voucher) => string[] }) {
  return (
    <div className="card table-wrap"><table className="list">
      <thead><tr><th className="l">Bill</th><th className="l">Date</th><th className="l">Party</th><th className="r">Value</th><th className="l">Status</th></tr></thead>
      <tbody>{vs.map(v => {
        const p = problems(v)
        return (
          <tr key={v.id} className="click" onClick={() => go('voucher/' + v.id)}>
            <td className="l mono">{v.no}</td><td className="l">{fmtDate(v.date)}</td><td className="l">{v.partyName}</td>
            <td className="r num">{money(v.totals.total)}</td>
            <td className="l">{p.length ? <span className="warn-t small">{p[0]}{p.length > 1 ? ` (+${p.length - 1})` : ''}</span> : <span className="good-t small">Ready</span>}</td>
          </tr>
        )
      })}</tbody>
    </table></div>
  )
}
