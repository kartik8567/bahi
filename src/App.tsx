import { Fragment, useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './lib/db'
import { onSync, type SyncState } from './lib/sync'
import type { Perm, VoucherType } from './lib/types'
import { can, lock, refreshUsers, ROLES, useSession } from './lib/auth'
import { TYPE_PERM } from './lib/post'
import { ChangePin, LoginScreen } from './pages/Staff'
import { OrderForm, OrdersPage, RouteToday } from './pages/Orders'
import Dashboard from './pages/Dashboard'
import { DayBook, MoneyForm, VoucherView } from './pages/Docs'
import { ItemDetail, ItemsPage } from './pages/Items'
import { PartiesPage, PartyDetail } from './pages/Parties'
import Reports from './pages/Reports'
import Collect from './pages/Collect'
import Buying, { PoPage, Receive } from './pages/Buying'
import Deliveries, { DeliverStop } from './pages/Deliveries'
import Counts, { CountPage } from './pages/Counts'
import Trace from './pages/Trace'
import Team from './pages/Team'
import Intake from './pages/Intake'
import { getLang, setLang, setWording, useLang } from './i18n'
import Settings, { Onboarding } from './pages/Settings'
import VoucherForm from './pages/VoucherForm'
import { SubBanner } from './pages/Plan'
import { setRegion } from './lib/region'
import { setTheme, useTheme } from './theme'
import { Icon, Toasts, go, useRoute } from './ui'

const NAV: [string, string, string, string][] = [
  ['', 'Home', 'home', 'Daily'],
  ['new/sale', 'Sell', 'bill', 'Daily'],
  ['orders', 'Orders', 'clip', 'Daily'],
  ['deliver', 'Deliveries', 'truck', 'Daily'],
  ['collect', 'Collect money', 'wallet', 'Daily'],
  ['restock', 'Buying', 'cart', 'Daily'],
  ['beat', 'My route', 'route', 'Daily'],
  ['team', 'Team', 'clock', 'Daily'],
  ['stock', 'Stock', 'box', 'Books'],
  ['count', 'Count stock', 'list', 'Books'],
  ['trace', 'Lot trace', 'trace', 'Books'],
  ['parties', 'Parties', 'users', 'Books'],
  ['daybook', 'Day book', 'book', 'Books'],
  ['reports', 'Reports & charts', 'chart', 'Books'],
  ['settings', 'Settings', 'gear', ''],
]
/** The four most useful of these (that this person may open) sit in the phone's bottom bar. */
const BOTTOM = ['', 'new/sale', 'orders', 'deliver', 'collect', 'stock', 'restock', 'count', 'beat']
/** Pages that belong to a menu entry with a different address (a purchase order sits under Buying). */
const HOME_OF: Record<string, string> = { po: 'restock', receive: 'restock', order: 'orders', intake: 'orders', item: 'stock', party: 'parties', voucher: 'daybook' }
/** Permission needed to open a route; undefined = anyone logged in. */
const VOUCHER_ROUTES = ['sale', 'purchase', 'sale_return', 'purchase_return', 'adjust']
function NotFound() {
  return <div className="empty"><p className="empty-title">We can't find that page</p><p>The link may be old or mistyped. <a href="#/">Go to home</a>.</p></div>
}

function routePerm(path: string): Perm | Perm[] | undefined {
  const [a, b] = path.split('?')[0].split('/')
  if (a === 'beat') return 'orders'
  if (a === 'collect') return ['money_in', 'sell']
  if (a === 'restock') return ['buy', 'items']
  if (a === 'po' || a === 'receive') return 'buy'
  if (a === 'deliver') return ['orders', 'sell']
  if (a === 'count') return ['stock_adjust', 'items']
  if (a === 'trace') return ['reports', 'items', 'sell']
  if (a === 'orders' || a === 'order' || a === 'intake') return ['orders', 'sell', 'routes']
  if (a === 'new' && b) return TYPE_PERM[b as VoucherType]
  if (a === 'edit') return 'edit_bills'
  if (a === 'reports') return 'reports'
  return undefined
}
const allowed = (path: string) => { const p = routePerm(path); return !p || (Array.isArray(p) ? p.some(can) : can(p)) }

const MORE: [string, string][] = [
  ['new/purchase', 'Purchase entry'], ['new/receipt', 'Payment in'], ['new/payment', 'Payment out'], ['new/sale_return', 'Sale return'],
  ['new/purchase_return', 'Purchase return'], ['new/expense', 'Expense'], ['new/adjust', 'Stock adjustment'],
]

function SyncBadge() {
  const [s, setS] = useState<SyncState | null>(null)
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => onSync(setS), [])
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  const label = !online ? 'Offline · saved on device'
    : !s || s.status === 'off' ? 'Saved on this device'
    : s.status === 'syncing' ? 'Syncing…'
    : s.status === 'error' ? 'Sync problem'
    : s.pending ? `${s.pending} to upload` : 'All synced'
  const tone = !online ? 'warn' : s?.status === 'error' ? 'bad' : s?.status === 'idle' && !s.pending ? 'good' : ''
  return (
    <button className={'sync-badge ' + tone} onClick={() => go('settings')} title={s?.message || label}>
      <Icon name={online ? 'cloud' : 'cloudOff'} size={15} /> <span>{label}</span>
    </button>
  )
}

function UserChip() {
  const { staffMode, user } = useSession()
  const [pinOpen, setPinOpen] = useState(false)
  if (!staffMode || !user) return null
  return (
    <div className="user-chip">
      <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>
      <span className="who"><b>{user.name}</b><small>{ROLES[user.role].label}</small></span>
      <button className="btn icon ghost" title="Change my PIN" aria-label="Change my PIN" onClick={() => setPinOpen(true)}><Icon name="gear" size={16} /></button>
      <button className="btn icon ghost" title="Lock (switch user)" aria-label="Lock" onClick={lock}><Icon name="lock" size={16} /></button>
      {pinOpen && <ChangePin onClose={() => setPinOpen(false)} />}
    </div>
  )
}

/** English / हिन्दी: shows the language you would switch to. */
function LangSwitch() {
  const lang = useLang()
  return (
    <button className="lang-btn" onClick={() => setLang(getLang() === 'en' ? 'hi' : 'en')} title={lang === 'en' ? 'हिन्दी में देखें' : 'Switch to English'} aria-label={lang === 'en' ? 'Switch to Hindi' : 'Switch to English'} data-notranslate>
      <Icon name="globe" size={15} /><span>{lang === 'en' ? 'हिन्दी' : 'English'}</span>
    </button>
  )
}

/** Sun in the dark theme, moon in the light one: shows what a tap switches to. */
function ThemeSwitch() {
  const theme = useTheme()
  const to = theme === 'dark' ? 'light' : 'dark'
  return (
    <button className="btn icon ghost theme-btn" onClick={() => setTheme(to)} title={'Switch to the ' + to + ' theme'} aria-label={'Switch to the ' + to + ' theme'}>
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
    </button>
  )
}

export default function App() {
  const route = useRoute()
  const session = useSession()
  // staff list can change from another device: re-check who may stay logged in
  const users = useLiveQuery(() => db.users.toArray(), [])
  useEffect(() => { if (users) void refreshUsers(users) }, [users])
  // the 'onboarded' flag is set only after setup / sample data / join has fully finished
  const onboarded = useLiveQuery(async () => (await db.meta.get('onboarded'))?.value === true && !!(await db.business.get('biz')), [])
  // currency, tax names and number format follow the shop's country; set before the pages below render
  const country = useLiveQuery(async () => (await db.business.get('biz'))?.region ?? 'IN', [])
  if (country) setRegion(country)
  const lots = useLiveQuery(async () => !!(await db.business.get('biz'))?.features.batches, [])
  const bizName = useLiveQuery(async () => (await db.business.get('biz'))?.name ?? '', [])
  // the sidebar can fold down to icons; the choice is kept on this device
  const [folded, setFolded] = useState(() => { try { return localStorage.getItem('bahi-side') === '1' } catch { return false } })
  const fold = () => setFolded(v => { try { localStorage.setItem('bahi-side', v ? '0' : '1') } catch { /* private mode */ } return !v })
  useEffect(() => {
    setWording(country === 'US')
    document.title = country === 'US' ? 'Bahi: inventory, invoicing & team' : !country || country === 'IN' ? 'Bahi: stock, billing & khata' : 'Bahi: stock & invoicing'
  }, [country])
  const [moreOpen, setMoreOpen] = useState(false)

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!e.altKey) return
      const map: Record<string, string> = { n: 'new/sale', b: 'new/purchase', r: 'new/receipt', p: 'new/payment', i: 'stock', l: 'parties', d: 'daybook', c: 'collect', o: 'restock', h: '' }
      const to = map[e.key.toLowerCase()]
      if (to !== undefined && allowed(to)) { e.preventDefault(); go(to) }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])
  const current = route.join('/')
  useEffect(() => { setMoreOpen(false); window.scrollTo(0, 0) }, [current])

  if (onboarded === undefined) return null
  if (!onboarded) return <><Onboarding onDone={() => go('')} /><Toasts /></>
  if (!session.ready) return null
  if (session.staffMode && !session.user) return <><LoginScreen /><Toasts /></>

  const [a, b] = route
  const key = location.hash
  let page
  // a field salesman's home is their route
  if (!a) page = !can('sell') && can('orders') ? <RouteToday key={key} /> : <Dashboard />
  else if (a === 'beat') page = <RouteToday key={key} />
  else if (a === 'collect') page = <Collect key={key} />
  else if (a === 'restock') page = <Buying key={key} />
  else if (a === 'po' && b) page = <PoPage key={key} id={b} />
  else if (a === 'receive' && b) page = <Receive key={key} id={b} />
  else if (a === 'deliver') page = b ? <DeliverStop key={key} id={b} /> : <Deliveries key={key} />
  else if (a === 'count') page = b ? <CountPage key={key} id={b} /> : <Counts />
  else if (a === 'trace') page = <Trace key={key} />
  else if (a === 'orders') page = <OrdersPage key={key} />
  else if (a === 'intake') page = <Intake key={key} />
  else if (a === 'order' && b) page = <OrderForm key={key} id={b} />
  else if (a === 'new' && ['receipt', 'payment', 'expense'].includes(b)) page = <MoneyForm key={key} type={b as 'receipt'} />
  else if (a === 'new' && b && VOUCHER_ROUTES.includes(b)) page = <VoucherForm key={key} type={b as VoucherType} />
  else if (a === 'edit' && b) page = <VoucherForm key={key} type="sale" editId={b} />
  else if (a === 'voucher' && b) page = <VoucherView id={b} />
  else if (a === 'stock') page = <ItemsPage />
  else if (a === 'item' && b) page = <ItemDetail id={b} />
  else if (a === 'parties') page = <PartiesPage />
  else if (a === 'party' && b) page = <PartyDetail id={b} />
  else if (a === 'team') page = <Team key={key} />
  else if (a === 'daybook') page = <DayBook />
  else if (a === 'reports') page = <Reports key={key} />
  else if (a === 'settings') page = <Settings />
  else page = <NotFound />
  if (!allowed(current)) page = <div className="empty"><p className="empty-title">{session.user?.name} cannot open this</p><p>Ask the owner to give you access, or <a href="#/">go home</a>.</p></div>

  // the team clock and schedule are part of the US edition; anyone can still open #/team
  const NAVS = NAV.filter(([p]) => (p !== 'team' || country === 'US') && (p !== 'trace' || lots))
  const navItems = NAVS.filter(([p]) => allowed(p))
  const bottom = BOTTOM.filter(allowed).slice(0, 4)
  const isActive = (path: string) => path === '' ? current === '' : current === path || (!path.startsWith('new') && current.startsWith(path)) || HOME_OF[a ?? ''] === path
  const here = NAV.find(([p]) => isActive(p))?.[1] ?? MORE.find(([p]) => p === current)?.[1] ?? ''

  return (
    <div className={'shell' + (folded ? ' collapsed' : '')}>
      <aside className="side">
        <div className="brand"><span className="logo">ब</span><span className="brand-text"><span>Bahi</span>{bizName && <small data-notranslate>{bizName}</small>}</span></div>
        <nav>
          {navItems.map(([p, l, i, g], n) => (
            <Fragment key={p}>
              {g && g !== navItems[n - 1]?.[3] && <span className="nav-group">{g}</span>}
              <a href={'#/' + p} className={isActive(p) ? 'on' : ''} title={folded ? l : undefined}><Icon name={i} /> <span>{l}</span></a>
            </Fragment>
          ))}
        </nav>
        <div className="side-more">
          <span className="nav-group">Quick entries</span>
          {MORE.filter(([p]) => allowed(p)).map(([p, l]) => <a key={p} href={'#/' + p} className={current === p ? 'on' : ''}>{l}</a>)}
        </div>
        {session.staffMode && session.user && <div className="side-foot"><UserChip /></div>}
      </aside>
      <main className="main">
        <header className="topbar">
          <button className="btn icon ghost side-toggle" onClick={fold} title={folded ? 'Show the menu' : 'Hide the menu'} aria-label={folded ? 'Show the menu' : 'Hide the menu'}><Icon name="panel" /></button>
          <span className="sep" aria-hidden />
          <span className="brand"><span className="logo">ब</span>Bahi</span>
          <span className="crumb">{here}</span>
          <span className="grow" />
          <SyncBadge /><LangSwitch /><ThemeSwitch /><UserChip />
        </header>
        <div className="content">
          <SubBanner />
          <div key={current.split('/')[0] + '/' + (b ?? '')} className="page-enter">{page}</div>
        </div>
      </main>
      <nav className="bottom-nav">
        {bottom.map(p => { const [, l, i] = NAV.find(n => n[0] === p)!; return <a key={p} href={'#/' + p} className={isActive(p) ? 'on' : ''}><Icon name={i} /><span>{l.replace(' money', '')}</span></a> })}
        <button className={moreOpen ? 'on' : ''} onClick={() => setMoreOpen(o => !o)}><Icon name="more" /><span>More</span></button>
      </nav>
      {moreOpen && (
        <div className="more-sheet" onClick={() => setMoreOpen(false)}>
          <div className="sheet" onClick={e => e.stopPropagation()}>
            {[...NAVS.filter(([p]) => !bottom.includes(p)).map(([p, l]) => [p, l]), ...MORE].filter(([p]) => allowed(p)).map(([p, l]) => <a key={p} href={'#/' + p}>{l}</a>)}
          </div>
        </div>
      )}
      <Toasts />
    </div>
  )
}
