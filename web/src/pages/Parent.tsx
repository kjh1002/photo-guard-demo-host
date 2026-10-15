import { useState } from 'react'
import { api } from '../api/client'
import type { FaceShare } from '../api/types'
import { ErrorNote, Loading, Page } from '../ui'
import { errMsg, exposedLabel, fmtDate, titleOr, useLoad } from '../lib'

export function ParentAlbums() {
  const { data, error } = useLoad(() => api.albums(), [])
  return (
    <Page title="우리반 앨범">
      {error && <ErrorNote msg={error} />}
      {!data ? <Loading /> : data.length === 0 ? <p className="center">아직 받은 앨범이 없어요.</p> : (
        <div className="list">
          {data.map((a) => (
            <a key={a.album_id} className="row" href={`#/albums/${a.album_id}`}>
              <b>{titleOr(a.title)}</b>
              <small>사진 {a.photo_count}장 · {fmtDate(a.sent_at)}</small>
            </a>
          ))}
        </div>
      )}
    </Page>
  )
}

export function ParentAlbum({ id }: { id: string }) {
  const { data, error } = useLoad(() => api.album(id), [id])
  return (
    <Page title={data ? titleOr(data.title) : '앨범'} right={<a className="btn sm" href="#/albums">목록</a>}>
      {error && <ErrorNote msg={error} />}
      {!data ? <Loading /> : (
        <>
          <p className="hint">{fmtDate(data.sent_at)}</p>
          {data.body && <p className="body-text">{data.body}</p>}
          <div className="photos">
            {data.photos.filter((p) => p.photo_id).map((p, i) => (
              <figure className="photo" key={p.slot} style={{ margin: 0 }}>
                <img src={`/api/photos/${p.photo_id}`} alt={`앨범 사진 ${i + 1}`} />
                <figcaption className="cap">{exposedLabel(p.exposed)}</figcaption>
              </figure>
            ))}
          </div>
        </>
      )}
    </Page>
  )
}

export function ParentNotes() {
  const { data, error } = useLoad(() => api.notes(), [])
  return (
    <Page title="알림장">
      {error && <ErrorNote msg={error} />}
      {!data ? <Loading /> : data.length === 0 ? <p className="center">아직 받은 알림장이 없어요.</p> : (
        <div className="list">
          {data.map((n) => (
            <a key={n.note_id} className="row" href={`#/notes/${n.note_id}`}>
              <b>{titleOr(n.title)}</b>
              {n.has_photo && <span className="chip accent">사진</span>}
              <small>{n.child.name} · {fmtDate(n.sent_at)}</small>
            </a>
          ))}
        </div>
      )}
    </Page>
  )
}

export function ParentNote({ id }: { id: string }) {
  const { data, error } = useLoad(() => api.note(id), [id])
  return (
    <Page title={data ? titleOr(data.title) : '알림장'} right={<a className="btn sm" href="#/notes">목록</a>}>
      {error && <ErrorNote msg={error} />}
      {!data ? <Loading /> : (
        <>
          <p className="hint">{data.child.name}에게 · {fmtDate(data.sent_at)}</p>
          {data.body && <p className="body-text">{data.body}</p>}
          {data.photo_id && (
            <figure className="photo" style={{ margin: 0, maxWidth: 480 }}>
              <img src={`/api/photos/${data.photo_id}`} alt="알림장 사진" />
              <figcaption className="cap">{data.exposed ? `보여주는 아이: ${data.child.name}` : '모두 가린 사진'}</figcaption>
            </figure>
          )}
        </>
      )}
    </Page>
  )
}

export function ConsentPage() {
  const { data, error, reload } = useLoad(() => api.consent(), [])
  const [picked, setV] = useState<FaceShare | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const v = picked ?? data?.face_share ?? null
  const save = async () => {
    if (!v) return
    setErr(null); setMsg(null)
    try { await api.setConsent(v); setMsg('저장했어요. 다음 사진부터 반영돼요.'); reload() } catch (e) { setErr(errMsg(e)) }
  }
  return (
    <Page title="얼굴 공개 동의 설정">
      {error && <ErrorNote msg={error} />}
      {!data ? <Loading /> : (
        <div className="card">
          <p className="note">다음 사진부터 반영돼요. 이미 보낸 사진은 바뀌지 않아요.</p>
          <div className="consent-text">{data.text}</div>
          <div className="radios">
            <label className="radio"><input type="radio" name="share" checked={v === 'granted'} onChange={() => setV('granted')} />보여줘요</label>
            <label className="radio"><input type="radio" name="share" checked={v === 'denied'} onChange={() => setV('denied')} />가리고 싶어요</label>
          </div>
          <p className="hint">{data.decided_at ? `마지막 선택: ${fmtDate(data.decided_at)}` : '아직 선택하지 않았어요.'}</p>
          {msg && <p className="note ok">{msg}</p>}
          {err && <ErrorNote msg={err} />}
          <div className="actions"><button className="btn primary" disabled={!v || v === data.face_share} onClick={save}>저장</button></div>
        </div>
      )}
    </Page>
  )
}
