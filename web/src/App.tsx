import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, setUnauthorizedHandler } from './api/client'
import type { FaceShare, Me } from './api/types'
import { ErrorNote, Loading } from './ui'
import { errMsg, go, useLoad, useRoute } from './lib'
import { Login, Signup } from './pages/Auth'
import { ParentAlbum, ParentAlbums, ParentNote, ParentNotes } from './pages/Parent'
import { MyPage } from './pages/My'
import { TeacherAlbumCompose, TeacherAlbums, TeacherNewAlbum } from './pages/TeacherAlbum'
import { TeacherNoteCompose, TeacherNotes } from './pages/TeacherNote'
import { ReturnPage } from './pages/Return'

// 이름 뒤 호칭. 시드 이름이 이미 '선생님'으로 끝나면('담임 선생님') 겹쳐 붙이지 않는다
const roleLabel = (name: string, role: 'teacher' | 'parent') => {
  const suffix = role === 'teacher' ? '선생님' : '학부모'
  return name.endsWith(suffix) ? name : `${name} ${suffix}`
}

export default function App() {
  const route = useRoute()
  // undefined=확인 중, null=비로그인
  const [me, setMe] = useState<Me | null | undefined>()
  // 로그인 상태에서 401을 받아 로그인 화면으로 보내진 경우
  const [expired, setExpired] = useState(false)
  const authed = useRef(false)
  const refreshMe = useCallback(() => api.me().then((m) => { setMe(m); setExpired(false) }, (e: unknown) => {
    // 401=비로그인. 그 외(서버 다운 등)도 로그인 화면으로 보낸다
    if (!(e instanceof ApiError) || e.status === 401) setMe(null)
    else throw e
  }), [])
  useEffect(() => { void refreshMe() }, [refreshMe])
  useEffect(() => { authed.current = !!me }, [me])
  useEffect(() => {
    setUnauthorizedHandler(() => { if (authed.current) setExpired(true); setMe(null) })
    return () => setUnauthorizedHandler(null)
  }, [])

  if (me === undefined) return <Loading />
  if (!me) {
    if (route === '/signup') return <Signup onDone={refreshMe} />
    return <Login onDone={refreshMe} notice={expired ? '로그인이 풀렸어요. 다시 로그인하면 보던 화면으로 돌아가요.' : undefined} />
  }
  if (me.role === 'parent' && me.consent_pending) return <ConsentModal onDone={refreshMe} />

  const logout = async () => { await api.logout(); setMe(null); go('/login') }
  const home = me.role === 'teacher' ? '/t/albums' : '/albums'
  const nav = me.role === 'teacher'
    ? [['/t/albums', '앨범'], ['/t/notes', '알림장']]
    : [['/albums', '앨범'], ['/notes', '알림장']]

  return (
    <div className="app">
      <header className="appbar">
        <a className="brand" href={'#' + home}>도담도담</a>
        <nav className="nav">
          {nav.map(([p, label]) => <a key={p} href={'#' + p} className={route.startsWith(p) ? 'on' : ''}>{label}</a>)}
        </nav>
        <div className="user">
          <a href="#/me" className={route === '/me' ? 'on' : ''}><span>{me.class_name}</span><span>{roleLabel(me.name, me.role)}</span></a>
          <button className="btn sm ghost" onClick={logout}>로그아웃</button>
        </div>
      </header>
      <Routes route={route} me={me} home={home} refresh={refreshMe} />
    </div>
  )
}

function Routes({ route, me, home, refresh }: { route: string; me: Me; home: string; refresh: () => Promise<void> }) {
  const seg = route.split('/').filter(Boolean)
  const teacher = me.role === 'teacher'
  if (route === '/photoguard/return') return <ReturnPage />
  if (route === '/me') return <MyPage me={me} refresh={refresh} />
  if (teacher && seg[0] === 't') {
    if (seg[1] === 'albums' && seg[2] === 'new') return <TeacherNewAlbum />
    if (seg[1] === 'albums' && seg[2]) return <TeacherAlbumCompose id={seg[2]} key={seg[2]} />
    if (seg[1] === 'albums') return <TeacherAlbums />
    if (seg[1] === 'notes' && seg[2] === 'new') return <TeacherNoteCompose id={null} key="new" />
    if (seg[1] === 'notes' && seg[2]) return <TeacherNoteCompose id={seg[2]} key={seg[2]} />
    if (seg[1] === 'notes') return <TeacherNotes />
  }
  if (!teacher) {
    if (seg[0] === 'albums' && seg[1]) return <ParentAlbum id={seg[1]} />
    if (seg[0] === 'albums') return <ParentAlbums />
    if (seg[0] === 'notes' && seg[1]) return <ParentNote id={seg[1]} />
    if (seg[0] === 'notes') return <ParentNotes />
  }
  // 모르는 주소·역할 불일치 → 홈
  return <Redirect to={home} />
}

function Redirect({ to }: { to: string }) {
  useEffect(() => { go(to) }, [to])
  return null
}

/* 동의 미선택 학부모 차단 모달: 닫기 없음, 바깥 클릭·Esc 무시, 포커스 가둠 */
function ConsentModal({ onDone }: { onDone: () => Promise<void> }) {
  const { data, error } = useLoad(() => api.consent(), [])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const focusables = () => Array.from(el.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex]:not([tabindex="-1"])'))
    focusables()[0]?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); return }
      if (e.key !== 'Tab') return
      const f = focusables()
      if (f.length === 0) { e.preventDefault(); return }
      const first = f[0], last = f[f.length - 1]
      const active = document.activeElement
      if (!el.contains(active)) { e.preventDefault(); first.focus(); return }
      if (e.shiftKey && active === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [data])

  const choose = async (v: FaceShare) => {
    setBusy(true); setErr(null)
    try { await api.setConsent(v); await onDone() } catch (e) { setErr(errMsg(e)); setBusy(false) }
  }
  return (
    <div className="overlay" onMouseDown={(e) => e.preventDefault()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="consent-title" ref={box}>
        <h2 id="consent-title">우리 아이 얼굴, 어떻게 할까요?</h2>
        <p className="hint">알림장·앨범에 올라가는 사진에서 우리 아이 얼굴을 보여줄지 선택해 주세요. 선택 전에는 알림장을 볼 수 없어요.</p>
        {error && <ErrorNote msg={error} />}
        {data ? <div className="consent-text">{data.text}</div> : <Loading />}
        {err && <ErrorNote msg={err} />}
        <div className="actions">
          <button className="btn primary" disabled={busy || !data} onClick={() => choose('granted')}>보여줘요</button>
          <button className="btn" disabled={busy || !data} onClick={() => choose('denied')}>가리고 싶어요</button>
        </div>
      </div>
    </div>
  )
}
