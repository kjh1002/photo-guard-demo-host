import { useState, type FormEvent } from 'react'
import { api } from '../api/client'
import type { Me } from '../api/types'
import { errMsg } from '../lib'
import { ErrorNote, Page } from '../ui'
import { ConsentSettings } from './Parent'

const initial = (name: string) => Array.from(name.trim())[0] ?? '?'

export function MyPage({ me, refresh }: { me: Me; refresh: () => Promise<void> }) {
  const parent = me.role === 'parent'
  const roleName = parent ? '학부모' : '선생님'
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(me.name)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const start = () => { setName(me.name); setMsg(null); setErr(null); setEditing(true) }
  const cancel = () => { setErr(null); setEditing(false) }
  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(null)
    try {
      await api.updateMe({ name: name.trim() })
      await refresh()
      setEditing(false); setMsg('저장했어요.')
    } catch (e) { setErr(errMsg(e)) } finally { setBusy(false) }
  }

  return (
    <Page title="마이페이지">
      <form className="card profile-card" onSubmit={save}>
        <div className="avatar" aria-hidden="true">{initial(editing ? name : me.name)}</div>
        <div className="who">
          {editing
            ? <input value={name} onChange={(e) => setName(e.target.value)} maxLength={32} required autoFocus aria-label="이름" />
            : <b>{me.name}</b>}
          <span className="chip accent">@{me.login_id}</span>
        </div>
        <p className="hint">{me.class_name} {roleName}</p>
        {msg && <p className="note ok">{msg}</p>}
        {err && <ErrorNote msg={err} />}
        {editing ? (
          <div className="actions">
            <button type="button" className="btn" onClick={cancel} disabled={busy}>취소</button>
            <button type="submit" className="btn primary" disabled={busy || !name.trim()}>저장</button>
          </div>
        ) : (
          <button type="button" className="btn outline" onClick={start}>프로필 수정</button>
        )}
      </form>
      {parent && <ConsentSettings />}
    </Page>
  )
}
