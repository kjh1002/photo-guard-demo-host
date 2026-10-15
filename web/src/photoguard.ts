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

/* 클릭 핸들러 안에서 동기로 호출해야 팝업 차단에 걸리지 않는다. 차단되면 null. */
export function openPopup(): Window | null {
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - W) / 2))
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - H) / 2))
  const win = window.open('', 'photoguard', `popup,width=${W},height=${H},left=${left},top=${top}`)
  if (!win) return null
  try { // about:blank 는 같은 출처라 DOM으로 안내 문구를 넣을 수 있다 (document.write 금지)
    win.document.title = '우리반 사진지킴이'
    win.document.body.textContent = ''
    win.document.body.appendChild(win.document.createTextNode('우리반 사진지킴이를 여는 중…'))
  } catch { /* 접근 불가면 빈 창 그대로 */ }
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
