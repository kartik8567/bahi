import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './db'
import type { Business, Item, Party } from './types'

export const useBusiness = () => useLiveQuery(() => db.business.get('biz'), []) as Business | undefined
export const useItems = () => useLiveQuery(() => db.items.orderBy('name').filter(i => !i.deleted).toArray(), []) ?? ([] as Item[])
export const useParties = () => useLiveQuery(() => db.parties.orderBy('name').filter(p => !p.deleted).toArray(), []) ?? ([] as Party[])

export function useStockByItem(): Map<string, number> {
  return useLiveQuery(async () => {
    const m = new Map<string, number>()
    for (const s of await db.stock.toArray()) m.set(s.itemId, (m.get(s.itemId) ?? 0) + s.qty)
    return m
  }, []) ?? new Map()
}
export function useBalances(): Map<string, number> {
  return useLiveQuery(async () => {
    const m = new Map<string, number>()
    for (const b of await db.balances.toArray()) m.set(b.partyId, b.balance)
    return m
  }, []) ?? new Map()
}
