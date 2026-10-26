import type { ReactNode } from 'react'
import type { ChildFaceShare, DocStatus } from './api/types'

/* 작은 조각 */
export const StatusChip = ({ status }: { status?: DocStatus }) =>
  status === 'draft' ? <span className="chip warn">임시저장</span> : <span className="chip ok">보냄</span>

export const ConsentChip = ({ v }: { v: ChildFaceShare }) =>
  v === 'granted' ? <span className="chip ok">동의함</span>
    : v === 'denied' ? <span className="chip bad">동의하지 않았어요</span>
      : <span className="chip mute">아직 답이 없어요</span>

export const Page = ({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) => (
  <div className="main">
    <div className="head"><h2>{title}</h2>{right}</div>
    {children}
  </div>
)
export const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="group"><h3>{title}</h3>{children}</section>
)
export type ListTab = 'drafts' | 'sent'
export function Tabs<K extends string>({ value, onChange, items }: {
  value: K
  onChange: (k: K) => void
  items: { key: K; label: string; count?: number; dot?: boolean }[]
}) {
  return (
    <div className="tabs" role="tablist">
      {items.map((t) => (
        <button key={t.key} type="button" role="tab" className="tab" aria-selected={t.key === value} onClick={() => onChange(t.key)}>
          {t.label}{t.count !== undefined && <span className="n">{t.count}</span>}{t.dot && <span className="dot" aria-label="처리 중인 사진 있음" />}
        </button>
      ))}
    </div>
  )
}
export const Loading = () => <p className="center">불러오는 중…</p>
export const ErrorNote = ({ msg }: { msg: string }) => <p className="note bad" role="alert">{msg}</p>
