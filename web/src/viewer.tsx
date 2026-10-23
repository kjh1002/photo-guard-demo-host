import { useEffect, useRef, useState } from 'react'

export interface ViewPhoto { src: string; alt: string; caption: string; file: string }

/* 사진 목록. 누르면 크게 보기 */
export function PhotoGrid({ items, single }: { items: ViewPhoto[]; single?: boolean }) {
  const [open, setOpen] = useState<number | null>(null)
  const current = open === null ? null : items[open]
  return (
    <>
      <div className={single ? 'photos single' : 'photos'}>
        {items.map((p, i) => (
          <figure className="photo" key={p.src} style={{ margin: 0 }}>
            <button type="button" className="photo-btn" onClick={() => setOpen(i)} aria-label={`${p.alt} 크게 보기`}>
              <img src={p.src} alt={p.alt} />
            </button>
            <figcaption className="cap">{p.caption}</figcaption>
          </figure>
        ))}
      </div>
      {current && <PhotoViewer photo={current} onClose={() => setOpen(null)} />}
    </>
  )
}

export function PhotoViewer({ photo, onClose }: { photo: ViewPhoto; onClose: () => void }) {
  const [confirm, setConfirm] = useState(false)
  const closeBtn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    closeBtn.current?.focus()
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      if (confirm) setConfirm(false); else onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [confirm, onClose])

  const download = () => {
    const a = document.createElement('a')
    a.href = photo.src
    a.download = photo.file
    document.body.appendChild(a)
    a.click()
    a.remove()
    setConfirm(false)
  }
  const closeIfBackdrop = (e: React.MouseEvent) => { if (e.target === e.currentTarget) onClose() }

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label={photo.alt} onClick={closeIfBackdrop}>
      <div className="viewer-bar">
        <span>{photo.alt} · {photo.caption}</span>
        <button type="button" className="x" onClick={onClose} aria-label="닫기" ref={closeBtn}>
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" fill="none" /></svg>
        </button>
      </div>
      <div className="viewer-body" onClick={closeIfBackdrop}><img src={photo.src} alt={photo.alt} /></div>
      <div className="viewer-foot"><button type="button" className="btn primary" onClick={() => setConfirm(true)}>다운로드</button></div>
      {confirm && (
        <div className="overlay above">
          <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dl-title">
            <h2 id="dl-title">다운로드 전에 확인해 주세요</h2>
            <p className="hint">우리 반 아이들의 얼굴이 담긴 사진이에요.<br />보이지 않는 출처 표식이 남아요.<br />무단 유포는 개인정보 보호법·초상권 침해로 책임질 수 있어요.</p>
            <div className="actions">
              <button type="button" className="btn" onClick={() => setConfirm(false)} autoFocus>취소</button>
              <button type="button" className="btn primary" onClick={download}>다운로드</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
