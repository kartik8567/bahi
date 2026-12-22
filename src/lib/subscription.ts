// The shop's subscription, as last reported by the sync server. The app keeps working offline either way:
// the lock only stops NEW bills once the plan has clearly ended (and the server enforces the same rule on sync).
import { useLiveQuery } from 'dexie-react-hooks'
import { region } from './region'
import { db, getMeta } from './db'

export type Subscription = {
  plan: string; planLabel: string; status: 'trial' | 'active' | 'grace' | 'expired' | 'suspended'
  validUntil: number; daysLeft: number; maxUsers: number; locked: boolean; payUrl: string; support: string; supportEmail?: string; currency?: string; price?: number; checkedAt?: number
}
const DAY = 86400000
const FOREVER = 4102444800000
/** If a device has not reached the server for this long after its plan ended, it asks to reconnect (it may have been renewed meanwhile). */
const OFFLINE_ALLOWANCE = 10 * DAY

export const useSubscription = () => useLiveQuery(async () => ((await db.meta.get('subscription'))?.value as Subscription | undefined) ?? null, []) 

/** null = fine to work. Otherwise the reason new bills are paused. */
export function lockReason(s: Subscription | null | undefined, now = Date.now()): string | null {
  if (!s) return null // never synced: a purely local shop has no plan to run out
  if (s.status === 'suspended') return 'This shop is suspended. Contact your Bahi provider.'
  if (s.locked) return 'Your subscription has ended. You can still view and export everything. Renew to make new bills.'
  if (s.validUntil < FOREVER && now > s.validUntil + OFFLINE_ALLOWANCE) return 'Please connect to the internet once so Bahi can check your subscription.'
  return null
}
export async function assertNotLocked() {
  const why = lockReason(await getMeta<Subscription | null>('subscription', null))
  if (why) throw new Error(why)
}
export const renewHref = (s: Subscription) => s.payUrl || (s.supportEmail && s.currency === 'USD' ? 'mailto:' + s.supportEmail + '?subject=' + encodeURIComponent('Bahi subscription') : '') || (s.support ? 'https://wa.me/91' + s.support.replace(/\D/g, '').slice(-10) + '?text=' + encodeURIComponent('I want to renew my Bahi subscription') : '')
export const endsOn = (s: Subscription) => s.validUntil >= FOREVER ? 'No end date' : new Date(s.validUntil).toLocaleDateString(region().locale, { day: 'numeric', month: 'short', year: 'numeric' })
