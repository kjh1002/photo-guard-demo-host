import { useCallback, useEffect, useState } from 'react'
import { ApiError } from './api/client'
import type { Child } from './api/types'

/* 해시 라우팅 */
export const routeOf = (): string => {
  // 게이트웨이 복귀는 경로(/photoguard/return)로 들어올 수 있다
  if (location.pathname === '/photoguard/return') return '/photoguard/return'
  return location.hash.replace(/^#/, '') || '/'
}
export const go = (path: string) => { location.hash = path }
export function useRoute() {
  const [route, setRoute] = useState(routeOf)
  useEffect(() => {
    const on = () => setRoute(routeOf())
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return route
}

/* 비동기 로드 */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | undefined>()
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    setError(null)
    fn().then((d) => live && setData(d), (e) => live && setError(errMsg(e)))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { data, error, reload }
}
export const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : '알 수 없는 오류예요')

export const fmtDate = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' }) : ''
export const titleOr = (t: string) => t.trim() || '무제'

export const exposedLabel = (exposed: Child[], mode?: 'group' | 'individual' | null) =>
  mode === 'individual'
    ? `개별 사진 · ${exposed.map((c) => c.name).join(', ')} 가족에게만`
    : exposed.length ? `보여주는 아이: ${exposed.map((c) => c.name).join(', ')}` : '모두 가린 사진'
