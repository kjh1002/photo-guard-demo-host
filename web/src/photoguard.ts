// 게이트웨이를 PG 결제창처럼 팝업으로 연다. 복귀 화면(팝업)이 BroadcastChannel로 결과를 알리면 본창이 칸을 다시 읽는다.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api/client'
import type { ReturnInfo } from './api/types'
import { errMsg } from './lib'

export const RETURN_CHANNEL = 'photoguard-return'
const W = 1100, H = 820

export const isReturnMsg = (d: unknown): d is ReturnInfo =>
  typeof d === 'object' && d !== null && ((d as ReturnInfo).kind === 'album' || (d as ReturnInfo).kind === 'note')
  && 'target_id' in d && 'result' in d

const SVG_NS = 'http://www.w3.org/2000/svg'
const OWL = {
  box: '97 125 456 456',
  slit: 'M315 290C315 287.3 316.1 284.8 317.9 282.9C319.8 281.1 322.3 280 325 280C327.7 280 330.2 281.1 332.1 282.9C333.9 284.8 335 287.3 335 290C339.7 330.3 337.7 370.7 329 411C329 412.1 328.6 413.1 327.8 413.8C327.1 414.6 326.1 415 325 415C323.9 415 322.9 414.6 322.2 413.8C321.4 413.1 321 412.1 321 411C325.7 370.7 323.7 330.3 315 290Z',
  beak: 'M325 269C336.3 269 354.3 283.1 377 291.2C394 297.3 411 299.3 418.6 305.3C426.1 311.4 428 319.5 428 331.6C428 402.2 397.8 452.7 337.3 483C329.7 487 320.3 487 312.7 483C252.2 452.7 222 402.2 222 331.6C222 319.5 223.9 311.4 231.5 305.3C239 299.3 256 297.3 273 291.2C295.7 283.1 313.7 269 325 269Z',
  eyes: ['M201 268.5C201 295.8 183.1 318 161 318C138.9 318 121 295.8 121 268.5C121 241.2 138.9 219 161 219C183.1 219 201 241.2 201 268.5Z', 'M529 268.5C529 295.8 511.1 318 489 318C466.9 318 449 295.8 449 268.5C449 241.2 466.9 219 489 219C511.1 219 529 241.2 529 268.5Z'],
}

/* 게이트웨이가 뜰 때까지 팝업에 같은 스플래시(인디고 바탕·올빼미·워드마크)를 DOM으로 그린다 (document.write 금지) */
export function paintSplash(win: Window) {
  const d = win.document
  d.title = '우리반 사진지킴이'
  d.body.textContent = ''
  d.body.style.cssText = 'margin:0;min-height:100vh;display:grid;place-items:center;background:#5c59f3;color:#fff;font-family:Pretendard,-apple-system,BlinkMacSystemFont,system-ui,sans-serif'
  const el = (tag: string) => d.createElementNS(SVG_NS, tag)
  const svg = el('svg'); svg.setAttribute('viewBox', OWL.box); svg.setAttribute('aria-hidden', 'true'); svg.style.cssText = 'width:72px;height:72px'
  const mask = el('mask'); mask.id = 'cut'
  const full = el('rect'); for (const [k, v] of Object.entries({ x: '97', y: '125', width: '456', height: '456', fill: '#fff' })) full.setAttribute(k, v)
  const slit = el('path'); slit.setAttribute('d', OWL.slit)
  mask.append(full, slit)
  const g = el('g'); g.setAttribute('fill', '#fff'); g.setAttribute('mask', 'url(#cut)')
  for (const dd of [OWL.beak, ...OWL.eyes]) { const path = el('path'); path.setAttribute('d', dd); g.append(path) }
  svg.append(mask, g)
  const word = d.createElement('img'); word.src = new URL('/wordmark.svg', location.origin).href; word.alt = '우리반 사진 지킴이'
  word.style.cssText = 'height:22px;display:block;filter:brightness(0) invert(1)'
  const box = d.createElement('div'); box.style.cssText = 'display:grid;justify-items:center;gap:18px'
  box.append(svg, word)
  const team = d.createElement('p'); team.textContent = '퍼플팀'
  team.style.cssText = 'position:absolute;left:0;right:0;bottom:28px;margin:0;text-align:center;font-size:13px;font-weight:500;letter-spacing:.02em;color:#d4d7e2'
  d.body.append(box, team)
}

/* 클릭 핸들러 안에서 동기로 호출해야 팝업 차단에 걸리지 않는다. 차단되면 null. */
export function openPopup(): Window | null {
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - W) / 2))
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - H) / 2))
  const win = window.open('', 'photoguard', `popup,width=${W},height=${H},left=${left},top=${top}`)
  if (!win) return null
  try { paintSplash(win) } catch { /* 접근 불가면 빈 창 그대로 */ }
  return win
}

type Open = { win: Window; target_id: string; slot: number | null }
type Target = { target_id: string }
const RESULT_NOTICE: Partial<Record<ReturnInfo['result'], string>> = {
  failed: '사진지킴이가 사진을 보내지 못했어요. 다시 추가해 주세요.',
  cancelled: '사진 추가를 취소했어요.',
  expired: '사진지킴이 세션 시간이 지났어요. 다시 추가해 주세요.',
  delivery_unknown: '사진을 보냈지만 확인을 받지 못했어요. 잠시 후 새로고침해 주세요.',
}

export function usePhotoguardPopup(kind: 'album' | 'note', reload: () => void, onError: (m: string) => void, onNotice: (m: string) => void) {
  const [open, setOpen] = useState<Open | null>(null)
  const cur = useRef<Open | null>(null)

  // 서버가 게이트웨이 상태를 읽어 칸을 맞춘다(팝업이 결과 없이 닫혔거나 칸이 pending으로 남았을 때)
  const sync = useCallback((target_id: string, slot?: number) =>
    api.photoguardSync({ kind, target_id, slot }).then((r) => { if (r.hint) onNotice(`사진지킴이가 아직 ${r.hint}이에요. 잠시 후 새로고침해 주세요.`) }, (e) => onError(errMsg(e))).finally(reload),
  [kind, reload, onError, onNotice])

  // 끝내기: 복귀 방송을 받았으면 그대로, 결과 없이 닫혔으면 동기화
  const finish = useCallback((synced: boolean) => {
    const o = cur.current
    if (!o) return
    cur.current = null
    setOpen(null)
    if (synced) reload(); else sync(o.target_id, o.slot ?? undefined)
  }, [reload, sync])

  // 팝업의 복귀 화면이 보내는 결과. 같은 출처만 받고, 모양도 확인한다
  useEffect(() => {
    const ch = new BroadcastChannel(RETURN_CHANNEL)
    ch.onmessage = (e: MessageEvent) => {
      if ((e.origin && e.origin !== location.origin) || !isReturnMsg(e.data)) return
      const o = cur.current
      const notice = e.data.stored ? null : RESULT_NOTICE[e.data.result]
      if (notice) onNotice(notice)
      if (o && e.data.kind === kind && String(e.data.target_id) === o.target_id && (e.data.slot ?? null) === o.slot) finish(true)
      else reload()
    }
    return () => ch.close()
  }, [kind, reload, finish, onNotice])

  // 팝업이 (결과 방송 없이) 닫혔는지 1초마다 확인
  useEffect(() => {
    if (!open) return
    const t = setInterval(() => { if (cur.current === open && open.win.closed) finish(false) }, 1000)
    return () => clearInterval(t)
  }, [open, finish])

  /* 팝업을 먼저 연 뒤(동기) 세션을 만들고 팝업을 게이트웨이로 보낸다. 세션 생성이 실패하면 팝업을 닫는다 */
  const launch = async (win: Window | null, begin: () => Promise<Target>) => {
    try {
      const t = await begin()
      const { url, slot } = await api.photoguardStart({ kind, ...t })
      if (!win) { // 팝업 차단 → 예전처럼 이 창에서 연다
        onNotice('팝업이 차단되어 이 창에서 사진지킴이를 열어요.')
        setTimeout(() => window.location.assign(url), 800)
        return
      }
      win.location.href = url
      cur.current = { win, target_id: String(t.target_id), slot: slot ?? null }
      setOpen(cur.current)
      reload() // 서버가 붙인 pending 행을 바로 보여 준다
    } catch (e) { win?.close(); throw e }
  }
  const focus = () => open?.win.focus()
  const cancel = () => { open?.win.close(); finish(false) }
  return { open, launch, focus, cancel, sync }
}
