import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import type { AlbumPhoto } from '../api/types'
import { ErrorNote, Loading, Page, StatusChip } from '../ui'
import { errMsg, exposedLabel, fmtDate, go, titleOr, useLoad } from '../lib'
import { openPopup, usePhotoguardPopup } from '../photoguard'

export function TeacherAlbums() {
  const { data, error } = useLoad(() => api.albums(), [])
  return (
    <Page title="앨범" right={<a className="btn primary sm" href="#/t/albums/new">앨범 작성</a>}>
      {error && <ErrorNote msg={error} />}
      {!data ? <Loading /> : data.length === 0 ? <p className="center">아직 앨범이 없어요.</p> : (
        <div className="list">
          {data.map((a) => (
            <a key={a.album_id} className="row" href={`#/t/albums/${a.album_id}`}>
              <StatusChip status={a.status} />
              <b>{titleOr(a.title)}</b>
              {!!a.pending_count && <span className="chip warn">처리 중 {a.pending_count}</span>}
              <small>사진 {a.photo_count}장 · {fmtDate(a.sent_at ?? a.created_at)}</small>
            </a>
          ))}
        </div>
      )}
    </Page>
  )
}

/* #/t/albums/new — 첫 진입에 바로 만들고 작성 화면으로 */
export function TeacherNewAlbum() {
  const started = useRef(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (started.current) return
    started.current = true
    api.createAlbum({}).then((r) => location.replace(`#/t/albums/${r.album_id}`), (e) => setErr(errMsg(e)))
  }, [])
  return <Page title="앨범 작성">{err ? <ErrorNote msg={err} /> : <Loading />}</Page>
}

const BODY_MAX = 5000

export function TeacherAlbumCompose({ id }: { id: string }) {
  const { data, error, reload } = useLoad(() => api.album(id), [id])
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [notify, setNotify] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const loaded = useRef(false)
  useEffect(() => {
    // 서버 값은 처음 한 번만 폼에 넣는다(새로고침 때 입력 중인 글이 지워지지 않게)
    if (data && !loaded.current) { loaded.current = true; setTitle(data.title); setBody(data.body) }
  }, [data])
  const pg = usePhotoguardPopup('album', reload, setErr, setMsg)

  if (error) return <Page title="앨범"><ErrorNote msg={error} /></Page>
  if (!data) return <Page title="앨범"><Loading /></Page>

  const draft = data.status === 'draft'
  const pending = data.photos.filter((p) => p.state === 'pending').length

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(null); setMsg(null)
    try { await fn() } catch (e) { setErr(errMsg(e)) } finally { setBusy(false) }
  }
  const save = () => run(async () => { await api.updateAlbum(id, { title, body }); setMsg('임시저장했어요.') })
  const send = () => run(async () => {
    await api.updateAlbum(id, { title, body })
    await api.sendAlbum(id)
    go('/t/albums')
  })
  const addPhoto = (slot: number) => {
    const win = openPopup() // 클릭 즉시(동기) 열어야 팝업 차단에 걸리지 않는다
    run(() => pg.launch(win, async () => {
      await api.updateAlbum(id, { title, body }) // 게이트웨이로 보내기 전에 글을 보관
      return { target_id: id, slot }
    }))
  }
  const removePhoto = (slot: number) => run(async () => { await api.deleteAlbumPhoto(id, slot); reload() })

  if (!draft) {
    return (
      <Page title={titleOr(data.title)} right={<a className="btn sm" href="#/t/albums">목록</a>}>
        <p className="hint"><StatusChip status="sent" /> {fmtDate(data.sent_at)}</p>
        {data.body && <p className="body-text">{data.body}</p>}
        <div className="photos">
          {data.photos.filter((p) => p.photo_id).map((p) => (
            <figure className="photo" key={p.slot} style={{ margin: 0 }}>
              <img src={`/api/photos/${p.photo_id}`} alt={`앨범 사진 ${p.slot}`} />
              <figcaption className="cap">{exposedLabel(p.exposed)}</figcaption>
            </figure>
          ))}
        </div>
      </Page>
    )
  }

  return (
    <Page title="앨범 작성" right={<a className="btn sm" href="#/t/albums">목록</a>}>
      <div className="compose">
        <label>제목<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="제목을 입력하세요 (비우면 '무제')" maxLength={100} /></label>
        <label>내용
          <textarea value={body} onChange={(e) => setBody(e.target.value.slice(0, BODY_MAX))} placeholder="오늘 있었던 일을 적어 주세요" />
          <span className="counter">{body.length.toLocaleString()} / {BODY_MAX.toLocaleString()}</span>
        </label>

        <div>
          <div className="head"><h3>사진 <span className="hint">(최대 5장)</span></h3><button className="btn sm ghost" onClick={reload} disabled={busy}>새로고침</button></div>
          <p className="hint">"사진 추가"를 누르면 우리반 사진지킴이가 팝업으로 열려요. 사진을 올리면 팝업이 닫히고 가린 사진이 여기 들어와요.</p>
          <div className="slots" style={{ marginTop: 8 }}>
            {data.photos.map((p) => (
              <Slot key={p.slot} p={p} busy={busy || !!pg.open} onAdd={() => addPhoto(p.slot)} onRemove={() => removePhoto(p.slot)} onRefresh={() => pg.sync(id, p.slot)}
                popup={pg.open?.slot === p.slot ? { focus: pg.focus, cancel: pg.cancel } : undefined} />
            ))}
          </div>
        </div>

        <div className="settings">
          <div className="setting">
            <span>알림 전송</span>
            <button type="button" role="switch" aria-checked={notify} className="toggle" onClick={() => setNotify(!notify)} aria-label="알림 전송" />
          </div>
          <div className="setting">
            <span>초상권 보호</span>
            <span className="chip ok">우리반 사진지킴이 적용 · 항상 켜짐</span>
          </div>
        </div>

        {msg && <p className="note ok">{msg}</p>}
        {err && <ErrorNote msg={err} />}
        <div className="actions">
          {pending > 0 && <span className="hint">처리 중인 사진 {pending}장이 끝나야 보낼 수 있어요.</span>}
          <button className="btn" onClick={save} disabled={busy}>임시저장</button>
          <button className="btn primary" onClick={send} disabled={busy || pending > 0}>보내기</button>
        </div>
      </div>
    </Page>
  )
}

export function Slot({ p, busy, onAdd, onRemove, onRefresh, label, popup }: {
  p: AlbumPhoto; busy: boolean; onAdd: () => void; onRemove: () => void; onRefresh: () => void; label?: string
  popup?: { focus: () => void; cancel: () => void } // 이 칸의 사진지킴이 팝업이 열려 있음
}) {
  const n = label ?? `${p.slot}`
  if (popup) {
    return (
      <div className="slot pending"><span className="n">{n}</span><div className="spinner" />처리 중 — 팝업에서 진행해 주세요
        <div className="actions"><button className="btn sm" onClick={popup.focus}>팝업 다시 보기</button><button className="btn sm ghost" onClick={popup.cancel}>취소</button></div>
      </div>
    )
  }
  if (p.state === 'stored' && p.photo_id) {
    return (
      <div className="slot stored">
        <img src={`/api/photos/${p.photo_id}`} alt={`사진 ${n}`} />
        <div className="cap"><span>{exposedLabel(p.exposed)}</span><button className="btn" onClick={onRemove} disabled={busy}>삭제</button></div>
      </div>
    )
  }
  if (p.state === 'pending') {
    return (
      <div className="slot pending"><span className="n">{n}</span><div className="spinner" />사진지킴이에서 처리 중…<button className="btn sm" onClick={onRefresh} disabled={busy}>상태 확인</button></div>
    )
  }
  return (
    <div className="slot"><span className="n">{n}</span>
      {p.state === 'failed' && <span className="chip bad">받지 못했어요</span>}
      <button className="btn sm" onClick={onAdd} disabled={busy}>사진 추가</button>
    </div>
  )
}
