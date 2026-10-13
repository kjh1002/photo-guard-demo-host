import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import type { Note } from '../api/types'
import { ConsentChip, ErrorNote, Loading, Page, StatusChip } from '../ui'
import { errMsg, fmtDate, go, titleOr, useLoad } from '../lib'
import { Slot } from './TeacherAlbum'

export function TeacherNotes() {
  const { data, error } = useLoad(() => api.notes(), [])
  return (
    <Page title="알림장" right={<a className="btn primary sm" href="#/t/notes/new">알림장 작성</a>}>
      {error && <ErrorNote msg={error} />}
      {!data ? <Loading /> : data.length === 0 ? <p className="center">아직 알림장이 없어요.</p> : (
        <div className="list">
          {data.map((n) => (
            <a key={n.note_id} className="row" href={`#/t/notes/${n.note_id}`}>
              <StatusChip status={n.status} />
              <b>{titleOr(n.title)}</b>
              {n.photo_state === 'pending' ? <span className="chip warn">사진 처리 중</span> : n.has_photo && <span className="chip accent">사진</span>}
              <small>{n.child.name} · {fmtDate(n.sent_at ?? n.created_at)}</small>
            </a>
          ))}
        </div>
      )}
    </Page>
  )
}

const BODY_MAX = 5000

/* id=null이면 새 알림장: 첫 저장·사진 추가·보내기 때 POST /api/notes 로 만든다(원아가 필요해서) */
export function TeacherNoteCompose({ id }: { id: string | null }) {
  const { data: children } = useLoad(() => api.classChildren(), [])
  const { data, error, reload } = useLoad<Note | null>(() => (id ? api.note(id) : Promise.resolve(null)), [id])
  const [childId, setChildId] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const loaded = useRef(false)
  useEffect(() => {
    if (data && !loaded.current) { loaded.current = true; setChildId(data.child.child_id); setTitle(data.title); setBody(data.body) }
  }, [data])

  if (error) return <Page title="알림장"><ErrorNote msg={error} /></Page>
  if (id && !data) return <Page title="알림장"><Loading /></Page>

  const draft = !data || data.status === 'draft'
  const pending = data?.photo_state === 'pending'
  const child = children?.find((c) => c.child_id === childId)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(null); setMsg(null)
    try { await fn() } catch (e) { setErr(errMsg(e)) } finally { setBusy(false) }
  }
  // 저장하고 note_id를 돌려준다(없으면 생성 후 주소 교체)
  const persist = async () => {
    if (id) { await api.updateNote(id, { title, body }); return id }
    if (!childId) throw new Error('원아를 선택해 주세요.')
    const r = await api.createNote({ child_id: childId, title, body })
    return r.note_id
  }
  const save = () => run(async () => {
    const nid = await persist()
    if (nid !== id) location.replace(`#/t/notes/${nid}`)
    else setMsg('임시저장했어요.')
  })
  const send = () => run(async () => { const nid = await persist(); await api.sendNote(nid); go('/t/notes') })
  const addPhoto = () => run(async () => {
    const nid = await persist()
    const { url } = await api.photoguardStart({ kind: 'note', target_id: nid })
    window.location.assign(url)
  })
  const removePhoto = () => run(async () => { if (id) { await api.deleteNotePhoto(id); reload() } })

  if (data && !draft) {
    return (
      <Page title={titleOr(data.title)} right={<a className="btn sm" href="#/t/notes">목록</a>}>
        <p className="hint"><StatusChip status="sent" /> {data.child.name}에게 · {fmtDate(data.sent_at)}</p>
        {data.body && <p className="body-text">{data.body}</p>}
        {data.photo_id && (
          <figure className="photo" style={{ margin: 0, maxWidth: 480 }}>
            <img src={`/api/photos/${data.photo_id}`} alt="알림장 사진" />
            <figcaption className="cap">{data.exposed ? `보여주는 아이: ${data.child.name}` : '모두 가린 사진'}</figcaption>
          </figure>
        )}
      </Page>
    )
  }

  const slot = { slot: 1, photo_id: data?.photo_id ?? null, state: data?.photo_state ?? 'empty', exposed: data?.exposed && child ? [child] : [] }

  return (
    <Page title="알림장 작성" right={<a className="btn sm" href="#/t/notes">목록</a>}>
      <div className="compose">
        <label>원아
          <select value={childId} onChange={(e) => setChildId(e.target.value)} disabled={!!id} required>
            <option value="">원아를 선택하세요</option>
            {children?.map((c) => <option key={c.child_id} value={c.child_id}>{c.name}</option>)}
          </select>
        </label>
        {child && <p className="hint">얼굴 공개 동의: <ConsentChip v={child.face_share} /> <span>(참고용 — 사진 처리는 사진지킴이가 동의 기준으로 해요)</span></p>}
        <label>제목<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="제목을 입력하세요 (비우면 '무제')" maxLength={100} /></label>
        <label>내용
          <textarea value={body} onChange={(e) => setBody(e.target.value.slice(0, BODY_MAX))} placeholder="아이의 하루를 적어 주세요" />
          <span className="counter">{body.length.toLocaleString()} / {BODY_MAX.toLocaleString()}</span>
        </label>
        <div>
          <div className="head"><h3>사진 <span className="hint">(1장)</span></h3>{id && <button className="btn sm ghost" onClick={reload} disabled={busy}>새로고침</button>}</div>
          <div className="slots" style={{ marginTop: 8, maxWidth: 220 }}>
            <Slot p={slot} label="" busy={busy || !childId} onAdd={addPhoto} onRemove={removePhoto} onRefresh={reload} />
          </div>
          {!childId && <p className="hint">원아를 먼저 선택하면 사진을 추가할 수 있어요.</p>}
        </div>
        <div className="settings">
          <div className="setting"><span>초상권 보호</span><span className="chip ok">우리반 사진지킴이 적용 · 항상 켜짐</span></div>
        </div>
        {msg && <p className="note ok">{msg}</p>}
        {err && <ErrorNote msg={err} />}
        <div className="actions">
          {pending && <span className="hint">처리 중인 사진이 끝나야 보낼 수 있어요.</span>}
          <button className="btn" onClick={save} disabled={busy || !childId}>임시저장</button>
          <button className="btn primary" onClick={send} disabled={busy || !childId || pending}>보내기</button>
        </div>
      </div>
    </Page>
  )
}
