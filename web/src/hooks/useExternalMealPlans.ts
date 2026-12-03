import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { databaseReadKeys, invalidateDatabaseReads, readDatabaseOnce } from '../lib/database-read-cache'
import { isExternalMealTableMissing, validateExternalMealInput } from '../lib/external-meals'
import { requireSupabase } from '../lib/supabase'
import type { ExternalMealPlan, ExternalMealPlanInput } from '../lib/types'

type Availability = 'loading' | 'available' | 'missing' | 'error'
type Result = { rows: ExternalMealPlan[]; availability: 'available' | 'missing' }
const initialState = { rows: [] as ExternalMealPlan[], availability: 'loading' as Availability, error: null as string | null, busy: false }

// Every read and mutation is ordered within an account session. Old sessions can
// finish network requests, but cannot publish state or run queued mutations.
export function useExternalMealPlans(userId: string | undefined) {
  const [state, setState] = useState({ ...initialState, userId })
  const session = useMemo(() => Symbol(userId), [userId])
  const scopeRef = useRef<{ token: symbol; active: boolean; queue: Promise<unknown> } | null>(null)
  useLayoutEffect(() => {
    const scope = { token: session, active: true, queue: Promise.resolve() as Promise<unknown> }
    scopeRef.current = scope
    return () => {
      scope.active = false
      if (userId) invalidateDatabaseReads(databaseReadKeys.externalMealPlans(userId))
    }
  }, [session, userId])
  const enqueue = useCallback(<T,>(operation: () => Promise<T>): Promise<T> => {
    const scope = scopeRef.current
    if (!scope?.active || scope.token !== session || !userId) return Promise.reject(new Error('Сессия пользователя завершена'))
    const result = scope.queue.then(async () => {
      if (!scope.active) throw new Error('Сессия пользователя завершена')
      setState((previous) => ({ ...(previous.userId === userId ? previous : { ...initialState, userId }), busy: true, error: null }))
      try {
        return await operation()
      } catch (error) {
        if (scope.active) setState((previous) => ({ ...previous, error: error instanceof Error ? error.message : 'Не удалось сохранить независимый приём пищи' }))
        throw error
      } finally {
        if (scope.active) setState((previous) => ({ ...previous, busy: false }))
      }
    })
    scope.queue = result.catch(() => undefined)
    return result
  }, [session, userId])

  const load = useCallback(async (force = false) => {
    const scope = scopeRef.current
    if (!userId || !scope?.active || scope.token !== session) return
    const key = databaseReadKeys.externalMealPlans(userId)
    if (force) invalidateDatabaseReads(key)
    try {
      const result = await readDatabaseOnce<Result>(key, async () => {
        const rows: ExternalMealPlan[] = []
        for (let offset = 0; ; offset += 1000) {
          const { data, error } = await requireSupabase().from('external_meal_plans')
            .select('*').eq('user_id', userId).order('planned_on').order('id').abortSignal(AbortSignal.timeout(20_000)).range(offset, offset + 999)
          if (isExternalMealTableMissing(error)) return { rows: [], availability: 'missing' }
          if (error) throw new Error(error.message)
          for (const row of data ?? []) rows.push({ ...row, ...validateExternalMealInput(row) } as ExternalMealPlan)
          if ((data?.length ?? 0) < 1000) break
        }
        return { rows, availability: 'available' }
      })
      if (scope.active) setState((previous) => ({ ...previous, userId, ...result, error: null }))
    } catch (error) {
      if (scope.active) setState((previous) => ({ ...previous, userId, availability: previous.availability === 'available' ? 'available' : 'error', error: error instanceof Error ? error.message : 'Не удалось загрузить независимые приёмы пищи' }))
    }
  }, [session, userId])

  const refreshExternalMealPlans = useCallback(() => enqueue(() => load(true)), [enqueue, load])
  useEffect(() => {
    if (userId) void enqueue(() => load()).catch(() => undefined)
  }, [enqueue, load, userId])

  const save = useCallback((input: ExternalMealPlanInput, id?: string) => {
    const validated = validateExternalMealInput(input)
    return enqueue(async () => {
      const scope = scopeRef.current!
      const client = requireSupabase()
      const request = id
        ? client.from('external_meal_plans').update(validated).eq('id', id).eq('user_id', userId!)
        : client.from('external_meal_plans').insert({ ...validated, user_id: userId!, source: 'manual' })
      const { data, error } = await request.select('*').single()
      if (error) throw new Error(error.message)
      invalidateDatabaseReads(databaseReadKeys.externalMealPlans(userId!))
      if (scope.active) setState((previous) => ({ ...previous, availability: 'available', rows: [...previous.rows.filter((row) => row.id !== data.id), data as ExternalMealPlan] }))
    })
  }, [enqueue, userId])
  const createExternalMealPlan = useCallback((input: ExternalMealPlanInput) => save(input), [save])
  const updateExternalMealPlan = useCallback((id: string, input: ExternalMealPlanInput) => save(input, id), [save])
  const deleteExternalMealPlan = useCallback((id: string) => enqueue(async () => {
    const scope = scopeRef.current!
    const { error } = await requireSupabase().from('external_meal_plans').delete().eq('id', id).eq('user_id', userId!)
    if (error) throw new Error(error.message)
    invalidateDatabaseReads(databaseReadKeys.externalMealPlans(userId!))
    if (scope.active) setState((previous) => ({ ...previous, rows: previous.rows.filter((row) => row.id !== id) }))
  }), [enqueue, userId])

  const visible = state.userId === userId && userId ? state : initialState
  return useMemo(() => ({
    externalMealPlans: visible.rows,
    externalMealPlansAvailability: visible.availability,
    externalMealPlansError: visible.error,
    externalMealPlansBusy: visible.busy,
    refreshExternalMealPlans, createExternalMealPlan, updateExternalMealPlan, deleteExternalMealPlan,
  }), [visible.rows, visible.availability, visible.error, visible.busy, refreshExternalMealPlans, createExternalMealPlan, updateExternalMealPlan, deleteExternalMealPlan])
}
