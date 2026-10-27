import { useState, type FormEvent } from 'react'
import { api } from '../api/client'
import type { FaceShare } from '../api/types'
import { ErrorNote } from '../ui'
import { errMsg, go, useLoad } from '../lib'

export function Login({ onDone, notice }: { onDone: () => Promise<void>; notice?: string }) {
  const [id, setId] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null)
    try { await api.login({ login_id: id, password: pw }); await onDone() } catch (x) { setErr(errMsg(x)) } finally { setBusy(false) }
  }
  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <h2 className="logo">도담도담</h2>
        <p className="hint">우리반 사진지킴이 제휴 시연용 알림장이에요.</p>
        {notice && <p className="note warn" role="status">{notice}</p>}
        <label>아이디<input value={id} onChange={(e) => setId(e.target.value)} autoComplete="username" required /></label>
        <label>비밀번호<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" required /></label>
        {err && <ErrorNote msg={err} />}
        <button className="btn primary" disabled={busy}>로그인</button>
        <p className="hint">학부모 계정이 없나요? <a href="#/signup">회원가입</a></p>
      </form>
    </div>
  )
}

export function Signup({ onDone }: { onDone: () => Promise<void> }) {
  const { data: children, error: loadErr } = useLoad(() => api.publicChildren(), [])
  const { data: consent } = useLoad(() => api.consentText(), [])
  const [f, setF] = useState({ login_id: '', password: '', name: '', child_id: '' })
  const [share, setShare] = useState<FaceShare | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!share) return
    setBusy(true); setErr(null)
    try {
      await api.signup({ ...f, face_share: share })
      await api.login({ login_id: f.login_id, password: f.password })
      go('/albums'); await onDone()
    } catch (x) { setErr(errMsg(x)) } finally { setBusy(false) }
  }
  return (
    <div className="auth">
      <form className="card" onSubmit={submit}>
        <h2>학부모 회원가입</h2>
        {loadErr && <ErrorNote msg={loadErr} />}
        <label>아이디<input value={f.login_id} onChange={set('login_id')} autoComplete="username" required /></label>
        <label>비밀번호<input type="password" value={f.password} onChange={set('password')} autoComplete="new-password" required minLength={4} /></label>
        <label>이름<input value={f.name} onChange={set('name')} required /></label>
        <label>자녀
          <select value={f.child_id} onChange={set('child_id')} required>
            <option value="">자녀를 선택하세요</option>
            {children?.map((c) => <option key={c.child_id} value={c.child_id}>{c.name}</option>)}
          </select>
        </label>
        <h3>얼굴 노출 동의</h3>
        <div className="consent-text">{consent?.text ?? '동의문을 불러오는 중…'}</div>
        <fieldset className="radios" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontSize: 13, color: 'var(--ink-2)', marginBottom: 6 }}>알림장·앨범에서 우리 아이 얼굴 보여주기 <b style={{ color: 'var(--bad)' }}>(필수)</b></legend>
          <label className="radio"><input type="radio" name="share" checked={share === 'granted'} onChange={() => setShare('granted')} />보여줘요</label>
          <label className="radio"><input type="radio" name="share" checked={share === 'denied'} onChange={() => setShare('denied')} />가리고 싶어요</label>
        </fieldset>
        {err && <ErrorNote msg={err} />}
        <button className="btn primary" disabled={busy || !share}>가입하기</button>
        {!share && <p className="hint">얼굴 공개 여부를 선택해야 가입할 수 있어요.</p>}
        <p className="hint"><a href="#/login">로그인으로 돌아가기</a></p>
      </form>
    </div>
  )
}
