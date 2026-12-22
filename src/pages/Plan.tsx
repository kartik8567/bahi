import { useEffect, useState } from 'react'
import { getConfig, syncNow, type SyncConfig } from '../lib/sync'
import { endsOn, lockReason, renewHref, useSubscription, type Subscription } from '../lib/subscription'
import { Icon } from '../ui'

const LABEL: Record<Subscription['status'], string> = { trial: 'Free trial', active: 'Active', grace: 'Ended, short grace period', expired: 'Ended', suspended: 'Suspended' }

/** A strip across the top when the plan is about to end, or has. Quiet the rest of the time. */
export function SubBanner() {
  const s = useSubscription()
  if (!s) return null
  const why = lockReason(s)
  const soon = s.validUntil < 4102444800000 && s.daysLeft <= 7 && !s.locked
  if (!why && !soon && s.status !== 'grace') return null
  const href = renewHref(s)
  const msg = why ?? (s.status === 'grace' ? 'Your plan has ended. Renew now to keep making bills.'
    : s.status === 'trial' ? `Your free trial ends ${s.daysLeft <= 0 ? 'today' : 'in ' + s.daysLeft + ' day' + (s.daysLeft > 1 ? 's' : '')}.` : `Your plan ends ${s.daysLeft <= 0 ? 'today' : 'in ' + s.daysLeft + ' day' + (s.daysLeft > 1 ? 's' : '')}.`)
  return (
    <div className={'banner ' + (why || s.status === 'grace' ? 'bad' : 'warn') + ' sub-banner'} role="status">
      <Icon name="alert" /> <span>{msg}</span>
      {href ? <a className="btn sm primary" href={href} target="_blank" rel="noreferrer">Renew</a> : <span className="muted">Contact your Bahi provider.</span>}
    </div>
  )
}

/** Settings card: plan, end date, seats, shop id for support. */
export function SubscriptionCard() {
  const s = useSubscription()
  const [cfg, setCfg] = useState<SyncConfig | null>(null)
  useEffect(() => { void getConfig().then(setCfg) }, [])
  if (!cfg) return null
  const href = s ? renewHref(s) : ''
  return (
    <section className="card pad-lg">
      <h3 className="sec tight"><Icon name="wallet" /> Your plan</h3>
      {!s ? <p className="muted">Checking with the server…</p> : (
        <div className="sync-box">
          <div className="kv"><span>Plan</span><b>{s.planLabel}</b></div>
          <div className="kv"><span>Status</span><b className={s.locked ? 'bad-t' : s.status === 'grace' ? 'warn-t' : 'good-t'}>{LABEL[s.status]}</b></div>
          <div className="kv"><span>{s.locked ? 'Ended on' : 'Valid until'}</span><b>{endsOn(s)}{s.validUntil < 4102444800000 && s.daysLeft >= 0 ? ` · ${s.daysLeft} days left` : ''}</b></div>
          {!!s.price && <div className="kv"><span>Price</span><b>{(s.currency === 'USD' ? '$' : '₹') + s.price.toLocaleString(s.currency === 'USD' ? 'en-US' : 'en-IN')} a month</b></div>}
          <div className="kv"><span>Staff logins included</span><b>{s.maxUsers}</b></div>
          <div className="kv"><span>Shop ID (for support)</span><code>{cfg.shopId}</code></div>
          <div className="row gap">
            {href && <a className="btn primary" href={href} target="_blank" rel="noreferrer">{s.status === 'trial' ? 'Choose a plan' : 'Renew or upgrade'}</a>}
            <button className="btn" onClick={() => syncNow()}>Check again</button>
          </div>
          {!href && <p className="muted small">To renew or change your plan, contact your Bahi provider with the shop ID above.</p>}
        </div>
      )}
    </section>
  )
}
