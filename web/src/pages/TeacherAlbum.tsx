import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { AlbumPhoto, AlbumRow } from '../api/types'
import { ErrorNote, Loading, Page, StatusChip, Tabs, type ListTab } from '../ui'
import { errMsg, exposedLabel, fmtDate, go, titleOr, useLoad } from '../lib'
import { openPopup, usePhotoguardPopup } from '../photoguard'
import { PhotoGrid } from '../viewer'

export function TeacherAlbums() {
  const { data, error } = useLoad(() => api.albums(), [])
  const [picked, setTab] = useState<ListTab | null>(null)
  const drafts = data?.filter((a) => a.status === 'draft') ?? []
  const sent = data?.filter((a) => a.status !== 'draft') ?? []
  const tab = picked ?? (drafts.length ? 'drafts' : 'sent')
  const list = tab === 'drafts' ? drafts : sent
  const row = (a: AlbumRow) => (
    <a key={a.album_id} className="row" href={`#/t/albums/${a.album_id}`}>
      <b>{titleOr(a.title)}</b>
      {!!a.pending_count && <span className="chip accent">처리 중 {a.pending_count}</span>}
      <small>사진 {a.photo_count}장 · {fmtDate(a.sent_at ?? a.created_at)}</small>
    </a>
  )
  return (
    <Page title="앨범" right={<a className="btn primary sm" href="#/t/albums/new">앨범 작성</a>}>
      {error && <ErrorNote msg={error} />}
      {!data ? <Loading /> : (
        <>
          <Tabs value={tab} onChange={setTab} items={[
            { key: 'drafts', label: '작성 중', count: drafts.length, dot: drafts.some((a) => !!a.pending_count) },
            { key: 'sent', label: '보낸 앨범', count: sent.length },
          ]} />
          {list.length ? <div className="list">{list.map(row)}</div>
            : <p className="center">{tab === 'drafts' ? '작성 중인 앨범이 없어요.' : '아직 보낸 앨범이 없어요.'}</p>}
        </>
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
  const max = data.max_photos ?? 5
  // 사진은 등록순 목록. 서버 순번(slot)은 짝짓기에만 쓰고 화면 번호는 목록 순서로 매긴다
  const photos = data.photos
  // 팝업을 막 연 직후 서버 행이 아직 목록에 없으면 임시로 한 칸 보여 준다
  const popupRow = pg.open && !photos.some((p) => p.slot === pg.open!.slot)
    ? { slot: pg.open.slot ?? 0, photo_id: null, state: 'pending' as const, exposed: [] } : null
  const canAdd = draft && !pg.open && photos.length + (popupRow ? 1 : 0) < max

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
  const addPhoto = () => {
    const win = openPopup() // 클릭 즉시(동기) 열어야 팝업 차단에 걸리지 않는다
    run(() => pg.launch(win, async () => {
      await api.updateAlbum(id, { title, body }) // 게이트웨이로 보내기 전에 글을 보관
      return { target_id: id }
    }))
  }
  // 화면 목록이 서버보다 오래됐을 수 있다(다른 탭·늦은 콜백 정리). 이미 없는 칸이면 오류 대신 목록만 맞춘다
  const removePhoto = (slot: number) => run(async () => {
    try { await api.deleteAlbumPhoto(id, slot) } catch (e) { if (!(e instanceof ApiError && e.status === 404)) throw e }
    reload()
  })

  if (!draft) {
    return (
      <Page title={titleOr(data.title)} right={<a className="btn sm" href="#/t/albums">목록</a>}>
        <p className="hint"><StatusChip status="sent" /> {fmtDate(data.sent_at)}</p>
        {data.body && <p className="body-text">{data.body}</p>}
        <PhotoGrid items={data.photos.filter((p) => p.photo_id).map((p, i) => ({
          src: `/api/photos/${p.photo_id}`, alt: `앨범 사진 ${i + 1}`, caption: exposedLabel(p.exposed, p.mode), file: `도담도담-앨범-${i + 1}.jpg`,
        }))} />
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

        <div className="attach-wrap">
          <h3>첨부파일</h3>
          <div className="attach">
            <div className="attach-head">
              <span>사진 <b className="count">({photos.length}/{max})</b></span>
              <button className="btn sm ghost" onClick={reload} disabled={busy}>새로고침</button>
            </div>
            <div className="attach-body slots">
              {[...photos, ...(popupRow ? [popupRow] : [])].map((p, i) => (
                <Slot key={p.slot} p={p} label={`${i + 1}`} busy={busy || !!pg.open} onAdd={addPhoto} onRemove={() => removePhoto(p.slot)} onRefresh={() => pg.sync(id, p.slot)}
                  popup={pg.open?.slot === p.slot ? { focus: pg.focus, cancel: pg.cancel } : undefined} />
              ))}
              {canAdd && <AddTile onClick={addPhoto} disabled={busy} />}
            </div>
          </div>
          <p className="hint attach-note">
            사진: 10MB 미만의 jpg, jpeg, png 파일을 올릴 수 있습니다.<br />
            사진은 최대 {max}장이며, 우리반 사진지킴이에서 얼굴을 가린 뒤 등록됩니다.
          </p>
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

/* 정사각 타일 하나. 사진·처리 중·빈 칸(+)을 같은 크기로 */
export function Slot({ p, busy, onAdd, onRemove, onRefresh, label, popup }: {
  p: AlbumPhoto; busy: boolean; onAdd: () => void; onRemove: () => void; onRefresh: () => void; label?: string
  popup?: { focus: () => void; cancel: () => void } // 이 칸의 사진지킴이 팝업이 열려 있음
}) {
  const n = label ?? `${p.slot}`
  if (popup) {
    return (
      <div className="slot pending"><span className="n">{n}</span><div className="spinner" /><span>팝업에서 진행 중</span>
        <div className="actions"><button className="btn xs" onClick={popup.focus}>팝업 보기</button><button className="btn xs ghost" onClick={popup.cancel}>취소</button></div>
      </div>
    )
  }
  if (p.state === 'stored' && p.photo_id) {
    return (
      <div className="slot stored" title={exposedLabel(p.exposed, p.mode)}>
        <img src={`/api/photos/${p.photo_id}`} alt={`사진 ${n}`} />
        <button type="button" className="x" onClick={onRemove} disabled={busy} aria-label={`사진 ${n} 삭제`}>×</button>
        <div className="cap">{exposedLabel(p.exposed, p.mode)}</div>
      </div>
    )
  }
  if (p.state === 'pending') {
    return (
      <div className="slot pending"><span className="n">{n}</span><div className="spinner" /><span>사진지킴이 처리 중</span>
        <div className="actions">
          <button className="btn xs" onClick={onRefresh} disabled={busy}>상태 확인</button>
          <button className="btn xs ghost" onClick={onRemove} disabled={busy} title="응답이 오지 않을 때 이 자리를 비워요">비우기</button>
        </div>
      </div>
    )
  }
  return <AddTile onClick={onAdd} disabled={busy} />
}

/* '+' 타일: 누르면 사진지킴이 팝업이 열린다 */
export function AddTile({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" className="slot add" onClick={onClick} disabled={disabled} aria-label="사진 추가">
      <span className="plus" aria-hidden="true">+</span>
    </button>
  )
}
