import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import type { Note, NoteRow } from '../api/types'
import { ErrorNote, Loading, Page, StatusChip, Tabs, type ListTab } from '../ui'
import { errMsg, fmtDate, go, titleOr, useLoad } from '../lib'
import { openPopup, usePhotoguardPopup } from '../photoguard'
import { Slot } from './TeacherAlbum'
import { PhotoGrid } from '../viewer'

export function TeacherNotes() {
  const { data, error } = useLoad(() => api.notes(), [])
  const [picked, setTab] = useState<ListTab | null>(null)
  const drafts = data?.filter((n) => n.status === 'draft') ?? []
  const sent = data?.filter((n) => n.status !== 'draft') ?? []
  const tab = picked ?? (drafts.length ? 'drafts' : 'sent')
  const list = tab === 'drafts' ? drafts : sent
  const row = (n: NoteRow) => (
    <a key={n.note_id} className="row" href={`#/t/notes/${n.note_id}`}>
      <b>{titleOr(n.title)}</b>
      {n.photo_state === 'pending' ? <span className="chip accent">사진 처리 중</span> : n.has_photo && <span className="chip accent">사진</span>}
      <small>{n.child.name} · {fmtDate(n.sent_at ?? n.created_at)}</small>
    </a>
  )
  return (
    <Page title="알림장" right={<a className="btn primary sm" href="#/t/notes/new">알림장 작성</a>}>
      {error && <ErrorNote msg={error} />}
      {!data ? <Loading /> : (
        <>
          <Tabs value={tab} onChange={setTab} items={[
            { key: 'drafts', label: '작성 중', count: drafts.length, dot: drafts.some((n) => n.photo_state === 'pending') },
            { key: 'sent', label: '보낸 알림장', count: sent.length },
          ]} />
          {list.length ? <div className="list">{list.map(row)}</div>
            : <p className="center">{tab === 'drafts' ? '작성 중인 알림장이 없어요.' : '아직 보낸 알림장이 없어요.'}</p>}
        </>
      )}
    </Page>
  )
}

const BODY_MAX = 5000

/* id=null이면 새 알림장: 첫 저장·사진 추가·보내기 때 POST /api/notes 로 만든다(원아가 필요해서).
   만든 뒤에는 주소만 바꾸고 화면은 그대로 둔다(다시 마운트되면 팝업 추적이 끊긴다) */
export function TeacherNoteCompose({ id }: { id: string | null }) {
  const [nid, setNid] = useState(id)
  const { data: children } = useLoad(() => api.classChildren(), [])
  const { data, error, reload } = useLoad<Note | null>(() => (nid ? api.note(nid) : Promise.resolve(null)), [nid])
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
  const pg = usePhotoguardPopup('note', reload, setErr, setMsg)

  if (error) return <Page title="알림장"><ErrorNote msg={error} /></Page>
  if (nid && !data) return <Page title="알림장"><Loading /></Page>

  const draft = !data || data.status === 'draft'
  const pending = data?.photo_state === 'pending'
  const child = children?.find((c) => c.child_id === childId)
  // 사진이 들어온 뒤에는 그 아이 기준으로 가려진 사진이라 원아를 바꿀 수 없다
  const childLocked = (data?.photo_state ?? 'empty') !== 'empty' || !!pg.open

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setErr(null); setMsg(null)
    try { await fn() } catch (e) { setErr(errMsg(e)) } finally { setBusy(false) }
  }
  // 저장하고 note_id를 돌려준다(없으면 생성 후 주소만 교체)
  const persist = async () => {
    if (nid) { await api.updateNote(nid, { title, body, child_id: childId }); return nid }
    if (!childId) throw new Error('원아를 선택해 주세요.')
    const r = await api.createNote({ child_id: childId, title, body })
    setNid(r.note_id)
    history.replaceState(null, '', `#/t/notes/${r.note_id}`)
    return r.note_id
  }
  const save = () => run(async () => { await persist(); setMsg('임시저장했어요.') })
  const send = () => run(async () => { const n = await persist(); await api.sendNote(n); go('/t/notes') })
  const addPhoto = () => {
    const win = openPopup() // 클릭 즉시(동기) 열어야 팝업 차단에 걸리지 않는다
    run(() => pg.launch(win, async () => ({ target_id: await persist() })))
  }
  const removePhoto = () => run(async () => { if (nid) { await api.deleteNotePhoto(nid); reload() } })

  if (data && !draft) {
    return (
      <Page title={titleOr(data.title)} right={<a className="btn sm" href="#/t/notes">목록</a>}>
        <p className="hint"><StatusChip status="sent" /> {data.child.name}에게 · {fmtDate(data.sent_at)}</p>
        {data.body && <p className="body-text">{data.body}</p>}
        {data.photo_id && (
          <PhotoGrid single items={[{ src: `/api/photos/${data.photo_id}`, alt: '알림장 사진', caption: data.exposed ? `보여주는 아이: ${data.child.name}` : '모두 가린 사진', file: '도담도담-알림장.jpg' }]} />
        )}
      </Page>
    )
  }

  const slot = { slot: 1, photo_id: data?.photo_id ?? null, state: data?.photo_state ?? 'empty', exposed: data?.exposed && child ? [child] : [] }

  return (
    <Page title="알림장 작성" right={<a className="btn sm" href="#/t/notes">목록</a>}>
      <div className="compose">
        <label>원아
          <select value={childId} onChange={(e) => setChildId(e.target.value)} disabled={childLocked} required>
            <option value="">원아를 선택하세요</option>
            {children?.map((c) => <option key={c.child_id} value={c.child_id}>{c.name}</option>)}
          </select>
        </label>
        {childLocked && !pg.open && <p className="hint">사진을 지우면 원아를 바꿀 수 있어요.</p>}
        <label>제목<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="제목을 입력하세요 (비우면 '무제')" maxLength={100} /></label>
        <label>내용
          <textarea value={body} onChange={(e) => setBody(e.target.value.slice(0, BODY_MAX))} placeholder="아이의 하루를 적어 주세요" />
          <span className="counter">{body.length.toLocaleString()} / {BODY_MAX.toLocaleString()}</span>
        </label>
        <div>
          <div className="head"><h3>첨부파일 <span className="hint">(사진 1장)</span></h3>{nid && <button className="btn sm ghost" onClick={reload} disabled={busy}>새로고침</button>}</div>
          <div className="slots" style={{ marginTop: 8 }}>
            <Slot p={slot} label="" busy={busy || !childId || !!pg.open} onAdd={addPhoto} onRemove={removePhoto} onRefresh={() => { if (nid) pg.sync(nid) }}
              popup={pg.open ? { focus: pg.focus, cancel: pg.cancel } : undefined} />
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
