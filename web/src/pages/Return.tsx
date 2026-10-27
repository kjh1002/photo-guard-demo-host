import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { ReturnInfo } from '../api/types'
import { ErrorNote, Loading, Page } from '../ui'
import { errMsg } from '../lib'
import { RETURN_CHANNEL } from '../photoguard'

/* 게이트웨이 복귀: /photoguard/return?photoguard_session=&photoguard_result=&photoguard_state= (경로 또는 #/photoguard/return)
   보통 팝업 안에서 열린다 → 결과를 본창에 방송하고 창을 닫는다. 직접 들어왔으면(열어 준 창 없음) 결과 화면을 보여준다 */
export function ReturnPage() {
  // 쿼리는 첫 렌더에서만 읽고 바로 주소를 정리한다
  const params = useRef(new URLSearchParams(location.search))
  const inPopup = useRef(!!window.opener && !(window.opener as Window).closed)
  const [info, setInfo] = useState<ReturnInfo | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [stuck, setStuck] = useState(false) // 팝업인데 스크립트로 닫히지 않음 → 안내

  // 로그인이 풀려 401이면 쿼리를 남겨 둔다. 다시 로그인하면 이 화면이 새로 열리며 같은 값으로 확인한다
  const clean = () => { if (location.search || location.pathname !== '/') history.replaceState(null, '', '/#/photoguard/return') }
  const check = async () => {
    const p = params.current
    setBusy(true); setErr(null)
    try {
      setInfo(await api.photoguardReturn({
        photoguard_session: p.get('photoguard_session') ?? '',
        photoguard_result: p.get('photoguard_result') ?? '',
        photoguard_state: p.get('photoguard_state') ?? '',
      }))
      clean()
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) clean()
      setErr(errMsg(e))
    } finally { setBusy(false) }
  }
  useEffect(() => {
    check()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!info) return
    const ch = new BroadcastChannel(RETURN_CHANNEL) // 같은 출처의 본창(알림장)이 받아 칸을 다시 읽는다
    ch.postMessage(info)
    ch.close()
    if (!inPopup.current) return
    window.close()
    const t = setTimeout(() => setStuck(true), 500)
    return () => clearTimeout(t)
  }, [info])
  useEffect(() => { if (err && inPopup.current) setStuck(true) }, [err])

  const back = info ? (info.kind === 'album' ? `#/t/albums/${info.target_id}` : `#/t/notes/${info.target_id}`) : '#/t/albums'
  const backLabel = info?.kind === 'note' ? '알림장 작성으로 돌아가기' : '앨범 작성으로 돌아가기'

  let view: { big: string; title: string; desc: string; cls: string; retry?: boolean }
  if (err) view = { big: '!', title: '복귀 정보를 확인하지 못했어요', desc: err, cls: 'bad' }
  else if (!info) view = { big: '…', title: '확인 중', desc: '', cls: '' }
  else if (info.stored) view = { big: '✓', title: '사진을 받았어요', desc: `${info.kind === 'album' ? '앨범' : '알림장'}에 가린 사진이 들어왔어요.`, cls: 'ok' }
  else if (info.result === 'delivered' || info.result === 'delivery_unknown')
    view = { big: '…', title: '확인 중이에요', desc: '사진지킴이가 보낸 사진이 아직 도착하지 않았어요. 잠시 후 새로고침해 주세요.', cls: 'warn', retry: true }
  else if (info.result === 'failed') view = { big: '×', title: '사진을 받지 못했어요', desc: '사진지킴이에서 처리가 실패했어요. 다시 시도해 주세요.', cls: 'bad' }
  else if (info.result === 'cancelled') view = { big: '–', title: '취소했어요', desc: '사진을 추가하지 않았어요.', cls: '' }
  else view = { big: '⌛', title: '시간이 지났어요', desc: '사진지킴이 세션이 만료됐어요. 다시 시도해 주세요.', cls: 'warn' }

  if (inPopup.current && !stuck) return <Page title="사진지킴이에서 돌아왔어요"><p className="center">알림장으로 돌아가는 중…</p></Page>
  return (
    <Page title="사진지킴이에서 돌아왔어요">
      {!info && !err ? <Loading /> : (
        <div className="result">
          <div className="big" aria-hidden="true">{view.big}</div>
          <h3>{view.title}</h3>
          {view.cls === 'bad' ? <ErrorNote msg={view.desc} /> : view.desc && <p className={`note ${view.cls}`}>{view.desc}</p>}
          {inPopup.current ? <p className="hint">이 창을 닫고 알림장으로 돌아가 주세요.</p> : (
            <div className="actions">
              {view.retry && <button className="btn" onClick={check} disabled={busy}>새로고침</button>}
              <a className="btn primary" href={back}>{backLabel}</a>
            </div>
          )}
        </div>
      )}
    </Page>
  )
}
