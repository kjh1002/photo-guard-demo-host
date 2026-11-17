import { useEffect, useMemo, useState } from 'react'
import { api } from '../api/client'
import type { TraceResult } from '../api/types'
import { ErrorNote, Page } from '../ui'
import { errMsg, fmtDate, titleOr } from '../lib'

/* #/t/trace — 밖에서 발견된 사진을 올리면 어느 앨범·알림장에서 나간 사진인지 찾는다 */
export function TeacherTrace() {
  const [file, setFile] = useState<File | null>(null)
  const [result, setResult] = useState<TraceResult | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const preview = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  const pick = (f: File | null) => { setFile(f); setResult(null); setErr('') }
  const run = async () => {
    if (!file) return
    setBusy(true); setErr(''); setResult(null)
    try { setResult(await api.photoguardTrace(file)) } catch (e) { setErr(errMsg(e)) } finally { setBusy(false) }
  }

  return (
    <Page title="유출 조회">
      <div className="card">
        <p className="hint">인터넷 등에서 발견된 우리 반 사진을 올리면, 어느 앨범·알림장에서 나간 사진인지 찾아요. 캡처하거나 잘라낸 사진도 돼요. 올린 사진은 저장하지 않아요.</p>
        <label>사진 (JPEG·PNG, 10MB 이하)
          <input type="file" accept="image/jpeg,image/png" onChange={(e) => pick(e.target.files?.[0] ?? null)} />
        </label>
        {preview && <img src={preview} alt="조회할 사진" className="trace-preview" />}
        <button className="btn primary" onClick={run} disabled={!file || busy}>{busy ? '찾는 중…' : '출처 찾기'}</button>
        {err && <ErrorNote msg={err} />}
        {result && (result.found ? (
          <div className="note" role="status">
            <p><b>{result.kind === 'album' ? '앨범' : '알림장'} 「{titleOr(result.title)}」</b>
              {result.slot !== null && ` ${result.slot}번째 사진`}에서 나간 사진이에요.</p>
            <p className="hint">
              처리일 {fmtDate(result.completed_at)} · {result.mode === 'group' ? '단체' : '개별'} 사진 · 얼굴 공개 {result.exposed_count}명 · 일치도 {Math.round(result.confidence * 100)}%
            </p>
            <a className="btn sm" href={`#/t/${result.kind === 'album' ? 'albums' : 'notes'}/${result.target_id}`}>열어 보기</a>
          </div>
        ) : <p className="note" role="status">우리 반에서 보낸 사진이 아니거나, 표식을 읽지 못했어요.</p>)}
      </div>
    </Page>
  )
}
