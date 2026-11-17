// VITE_MOCK=1 개발용 메모리 목. vite.config.ts의 dev 미들웨어가 /api와 /__mock_gateway를 여기로 넘긴다.
// 순수 함수(브라우저 API·node API 없음) — vite 설정에서 import 가능해야 한다.
import type { Album, AlbumRow, Child, Consent, FaceShare, Me, Note, NoteRow, ReturnResult, SlotState } from './types.ts'

type Res = { status: number; body?: unknown; headers?: Record<string, string> }
type Session = { kind: 'album' | 'note'; target_id: string; slot: number | null; state: string; result?: ReturnResult }

const CONSENT_TEXT = `[얼굴 노출 동의 안내]
1. 선생님이 알림장·앨범에 올리는 사진은 '우리반 사진지킴이'를 거쳐 처리됩니다.
2. "보여줘요"를 선택하면 우리 아이의 얼굴이 사진에 그대로 나옵니다.
3. "가리고 싶어요"를 선택하면 우리 아이의 얼굴은 항상 가려진 채로 게시됩니다.
4. 동의하지 않은(답하지 않은) 아이의 얼굴도 가려집니다.
5. 선택은 언제든 바꿀 수 있으며, 바꾼 내용은 다음 사진부터 반영됩니다.`

const children: Child[] = [
  { child_id: 'c1', name: '하늘' }, { child_id: 'c2', name: '서준' }, { child_id: 'c3', name: '다은' },
  { child_id: 'c4', name: '지우' }, { child_id: 'c5', name: '민준' },
]
type User = { user_id: string; login_id: string; role: 'teacher' | 'parent'; name: string; child_id?: string }
const users: User[] = [
  { user_id: 'u-t', login_id: 'teacher', role: 'teacher', name: '김선생' },
  { user_id: 'u-p1', login_id: 'parent-haneul', role: 'parent', name: '하늘 엄마', child_id: 'c1' },
  { user_id: 'u-p2', login_id: 'parent-seojun', role: 'parent', name: '서준 아빠', child_id: 'c2' },
  { user_id: 'u-p3', login_id: 'parent-daeun', role: 'parent', name: '다은 엄마', child_id: 'c3' },
]
const consents = new Map<string, { face_share: FaceShare; decided_at: string }>([
  ['c1', { face_share: 'granted', decided_at: '2026-10-01T09:00:00Z' }],
  ['c3', { face_share: 'denied', decided_at: '2026-10-02T09:00:00Z' }],
])

type Slot = { slot: number; photo_id: string | null; state: SlotState; exposed: Child[] }
type AlbumRec = { album_id: string; title: string; body: string; status: 'draft' | 'sent'; created_at: string; sent_at: string | null; photos: Slot[] }
type NoteRec = { note_id: string; child_id: string; title: string; body: string; status: 'draft' | 'sent'; created_at: string; sent_at: string | null; photo: Slot }

// 앨범 사진은 등록순 목록(행이 있는 것만). slot은 순번이며 비워진 번호는 재사용하지 않는다
const MAX_PHOTOS = 5
const albums: AlbumRec[] = [
  { album_id: 'a1', title: '가을 소풍 다녀왔어요', body: '날씨가 좋아서 아이들이 신나게 뛰어놀았어요.', status: 'sent', created_at: '2026-10-05T01:00:00Z', sent_at: '2026-10-05T03:00:00Z',
    photos: [{ slot: 1, photo_id: 'p1', state: 'stored', exposed: [children[0], children[1]] }, { slot: 2, photo_id: 'p2', state: 'stored', exposed: [] }] },
  { album_id: 'a2', title: '미술 시간', body: '', status: 'draft', created_at: '2026-10-12T01:00:00Z', sent_at: null,
    photos: [{ slot: 1, photo_id: 'p3', state: 'stored', exposed: [children[0]] }, { slot: 3, photo_id: null, state: 'pending', exposed: [] }] },
]
const notes: NoteRec[] = [
  { note_id: 'n1', child_id: 'c1', title: '오늘 점심 잘 먹었어요', body: '하늘이가 김치도 먹었답니다.', status: 'sent', created_at: '2026-10-06T01:00:00Z', sent_at: '2026-10-06T02:00:00Z', photo: { slot: 1, photo_id: 'p4', state: 'stored', exposed: [children[0]] } },
  { note_id: 'n2', child_id: 'c2', title: '', body: '', status: 'draft', created_at: '2026-10-12T02:00:00Z', sent_at: null, photo: { slot: 1, photo_id: null, state: 'pending', exposed: [] } },
]
const sessions = new Map<string, Session>()
const tokens = new Map<string, string>() // 세션 쿠키 값 → user_id
let seq = 100
const nid = (p: string) => `${p}${++seq}`
const now = () => new Date().toISOString()

const err = (status: number, code: string, message: string): Res => ({ status, body: { code, message } })
const json = (body: unknown, status = 200): Res => ({ status, body })

const faceShareOf = (child_id: string) => consents.get(child_id)?.face_share ?? 'unknown'
const albumRow = (a: AlbumRec, teacher: boolean): AlbumRow => ({
  album_id: a.album_id, title: a.title, ...(teacher ? { status: a.status, pending_count: a.photos.filter((p) => p.state === 'pending').length } : {}),
  created_at: a.created_at, sent_at: a.sent_at, photo_count: a.photos.filter((p) => p.state === 'stored').length,
})
const albumDetail = (a: AlbumRec, teacher: boolean): Album => ({
  album_id: a.album_id, title: a.title, body: a.body, sent_at: a.sent_at, ...(teacher ? { status: a.status } : {}),
  ...(teacher ? { max_photos: MAX_PHOTOS } : {}),
  photos: teacher ? a.photos : a.photos.filter((p) => p.state === 'stored').map(({ slot, photo_id, exposed }) => ({ slot, photo_id, exposed })),
})
const childOf = (id: string) => children.find((c) => c.child_id === id)!
const noteRow = (n: NoteRec, teacher: boolean): NoteRow => ({
  note_id: n.note_id, child: childOf(n.child_id), title: n.title, ...(teacher ? { status: n.status, created_at: n.created_at, photo_state: n.photo.state } : {}),
  sent_at: n.sent_at, has_photo: n.photo.state === 'stored',
})
const noteDetail = (n: NoteRec, teacher: boolean): Note => ({
  note_id: n.note_id, child: childOf(n.child_id), title: n.title, body: n.body, sent_at: n.sent_at,
  ...(teacher ? { status: n.status, photo_state: n.photo.state } : {}),
  photo_id: n.photo.state === 'stored' ? n.photo.photo_id : null, exposed: n.photo.exposed.length > 0,
})

// 가짜 "게이트웨이" 화면: 결과를 골라 복귀 URL로 돌아간다 (팝업 안에서 열리면 그 팝업이 /photoguard/return 으로 이동한다)
function gatewayPage(sid: string) {
  const s = sessions.get(sid)
  if (!s) return { status: 404, body: 'no session', headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
  const link = (r: ReturnResult, label: string) =>
    `<li><a href="/photoguard/return?photoguard_session=${sid}&photoguard_result=${r}&photoguard_state=${s.state}">${label}</a></li>`
  const html = `<!doctype html><meta charset="utf-8"><title>목 게이트웨이</title>
<body style="font-family:sans-serif;padding:24px"><h1>(목) 사진지킴이 게이트웨이</h1><p>세션 ${sid} · ${s.kind} ${s.target_id} 슬롯 ${s.slot ?? '-'}</p><ul>
${link('delivered', '완료 — 콜백 도착(delivered)')}
<li><a href="/__mock_gateway/${sid}/late">완료 — 콜백 아직(delivery_unknown)</a></li>
${link('failed', '실패')}${link('cancelled', '취소')}${link('expired', '만료')}</ul></body>`
  return { status: 200, body: html, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
}

// 콜백 수신을 흉내: 슬롯에 사진 저장
function storePhoto(s: Session) {
  const exposedPool = s.kind === 'album' ? children.filter((c) => faceShareOf(c.child_id) === 'granted') : []
  const target: Slot | undefined = s.kind === 'album'
    ? albums.find((a) => a.album_id === s.target_id)?.photos.find((p) => p.slot === s.slot)
    : notes.find((n) => n.note_id === s.target_id)?.photo
  if (!target) return
  const note = s.kind === 'note' ? notes.find((n) => n.note_id === s.target_id) : undefined
  Object.assign(target, {
    photo_id: nid('p'), state: 'stored',
    exposed: note ? (faceShareOf(note.child_id) === 'granted' ? [childOf(note.child_id)] : []) : exposedPool.slice(0, 2),
  })
}

// 취소·실패: 앨범은 행을 지우고(목록이 당겨짐), 알림장 칸은 empty로
function clearSlot(s: Session) {
  if (s.kind === 'album') {
    const a = albums.find((x) => x.album_id === s.target_id)
    if (a) a.photos = a.photos.filter((p) => p.slot !== s.slot)
  } else {
    const n = notes.find((x) => x.note_id === s.target_id)
    if (n) Object.assign(n.photo, { photo_id: null, state: 'empty', exposed: [] })
  }
}

function findSlot(s: Session): Slot | undefined {
  return s.kind === 'album'
    ? albums.find((a) => a.album_id === s.target_id)?.photos.find((p) => p.slot === s.slot)
    : notes.find((n) => n.note_id === s.target_id)?.photo
}

// 1x1 아닌 작은 SVG 사진(실서버는 jpeg)
const svgPhoto = (id: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#dcd0c0"/><circle cx="220" cy="170" r="60" fill="#2b2b2b"/><circle cx="380" cy="180" r="60" fill="#f1c9a5"/><text x="300" y="340" text-anchor="middle" font-size="28" fill="#555">목 사진 ${id}</text></svg>`

export function handle(method: string, url: string, body: unknown, cookie: string, csrfHeader: string): Res {
  const u = new URL(url, 'http://mock')
  const path = u.pathname
  const m = (re: RegExp) => path.match(re)
  const b = (body ?? {}) as Record<string, string>

  let g: RegExpMatchArray | null
  if ((g = m(/^\/__mock_gateway\/([^/]+)(\/late)?$/))) {
    const s = sessions.get(g[1])
    if (s && !g[2]) { /* 즉시 콜백 */ }
    if (s && g[2]) {
      // 콜백이 늦는 시나리오: 5초 뒤 저장
      setTimeout(() => storePhoto(s), 5000)
      return { status: 302, headers: { Location: `/photoguard/return?photoguard_session=${g[1]}&photoguard_result=delivery_unknown&photoguard_state=${s.state}` } }
    }
    return gatewayPage(g[1])
  }

  if (path === '/api/public/children' && method === 'GET') return json(children)
  if (path === '/api/public/consent' && method === 'GET') return json({ text_version: 'v1', text: CONSENT_TEXT })
  if (path === '/api/auth/signup' && method === 'POST') {
    if (b.face_share !== 'granted' && b.face_share !== 'denied') return err(422, 'consent_required', '얼굴 공개 여부를 선택해 주세요.')
    if (users.some((x) => x.login_id === b.login_id)) return err(409, 'duplicate', '이미 사용 중인 아이디예요.')
    if (!children.some((c) => c.child_id === b.child_id)) return err(422, 'invalid_child', '자녀를 선택해 주세요.')
    users.push({ user_id: nid('u'), login_id: b.login_id, role: 'parent', name: b.name, child_id: b.child_id })
    consents.set(b.child_id, { face_share: b.face_share, decided_at: now() })
    return json({ ok: true }, 201)
  }
  if (path === '/api/auth/login' && method === 'POST') {
    const user = users.find((x) => x.login_id === b.login_id)
    if (!user || !b.password) return err(401, 'bad_credentials', '아이디 또는 비밀번호가 맞지 않아요.')
    const t = nid('tok')
    tokens.set(t, user.user_id)
    return { status: 200, body: { ok: true }, headers: { 'Set-Cookie': `dh_session=${t}; Path=/; HttpOnly; SameSite=Lax` } }
  }

  // 인증
  const tok = /(?:^|;\s*)dh_session=([^;]+)/.exec(cookie)?.[1]
  const user = tok ? users.find((x) => x.user_id === tokens.get(tok)) : undefined
  if (!user) return err(401, 'unauthenticated', '로그인이 필요해요.')
  if (method !== 'GET' && csrfHeader !== `csrf-${user.user_id}`) return err(403, 'csrf', 'CSRF 토큰이 맞지 않아요.')
  const teacher = user.role === 'teacher'
  const myChild = user.child_id ?? ''

  if (path === '/api/auth/logout') { tokens.delete(tok!); return { status: 200, body: { ok: true }, headers: { 'Set-Cookie': 'dh_session=; Path=/; Max-Age=0' } } }
  if (path === '/api/me' && method === 'PUT') {
    const name = (b.name ?? '').trim()
    if (!name || name.length > 32) return err(422, 'invalid', '이름은 1~32자로 적어 주세요.')
    user.name = name
    return json({ ok: true })
  }
  if (path === '/api/me') {
    const me: Me = {
      user_id: user.user_id, login_id: user.login_id, role: user.role, name: user.name,
      class_name: '무지개반', csrf_token: `csrf-${user.user_id}`,
      children: teacher ? children : [childOf(myChild)], consent_pending: !teacher && !consents.has(myChild),
    }
    return json(me)
  }
  if (path === '/api/consent') {
    if (teacher) return err(403, 'forbidden', '학부모만 볼 수 있어요.')
    if (method === 'PUT') {
      if (b.face_share !== 'granted' && b.face_share !== 'denied') return err(422, 'invalid', '선택값이 잘못됐어요.')
      consents.set(myChild, { face_share: b.face_share, decided_at: now() })
      return json({ ok: true })
    }
    const c = consents.get(myChild)
    const res: Consent = { face_share: c?.face_share ?? null, decided_at: c?.decided_at ?? null, text_version: 'v1', text: CONSENT_TEXT }
    return json(res)
  }
  if (!teacher && consents.has(myChild) === false && path !== '/api/me') return err(403, 'consent_pending', '먼저 얼굴 공개 여부를 선택해 주세요.')

  if ((g = m(/^\/api\/photos\/([^/]+)$/))) return { status: 200, body: svgPhoto(g[1]), headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' } }

  // 앨범
  if (path === '/api/albums' && method === 'GET') return json((teacher ? albums : albums.filter((a) => a.status === 'sent')).map((a) => albumRow(a, teacher)))
  if (path === '/api/albums' && method === 'POST') {
    if (!teacher) return err(403, 'forbidden', '교사만 할 수 있어요.')
    const a: AlbumRec = { album_id: nid('a'), title: b.title ?? '', body: b.body ?? '', status: 'draft', created_at: now(), sent_at: null, photos: [] }
    albums.unshift(a)
    return json({ album_id: a.album_id }, 201)
  }
  if ((g = m(/^\/api\/albums\/([^/]+)$/))) {
    const a = albums.find((x) => x.album_id === g![1])
    if (!a || (!teacher && a.status !== 'sent')) return err(404, 'not_found', '앨범을 찾을 수 없어요.')
    if (method === 'GET') return json(albumDetail(a, teacher))
    if (method === 'PUT') {
      if (!teacher) return err(403, 'forbidden', '교사만 할 수 있어요.')
      if (a.status !== 'draft') return err(409, 'already_sent', '이미 보낸 앨범은 수정할 수 없어요.')
      a.title = b.title ?? ''; a.body = b.body ?? ''
      return json({ ok: true })
    }
  }
  if ((g = m(/^\/api\/albums\/([^/]+)\/photos\/(\d+)$/)) && method === 'DELETE') {
    const a = albums.find((x) => x.album_id === g![1])
    if (!a || !teacher) return err(404, 'not_found', '앨범을 찾을 수 없어요.')
    if (a.status !== 'draft') return err(409, 'already_sent', '이미 보낸 앨범은 수정할 수 없어요.')
    const i = a.photos.findIndex((p) => p.slot === Number(g![2]))
    if (i < 0) return err(404, 'not_found', '사진을 찾을 수 없어요.')
    a.photos.splice(i, 1) // 행 삭제 → 목록이 당겨진다. pending이면 그 세션의 결과는 더 받지 않는다
    return json({ ok: true })
  }
  if ((g = m(/^\/api\/albums\/([^/]+)\/send$/)) && method === 'POST') {
    const a = albums.find((x) => x.album_id === g![1])
    if (!a || !teacher) return err(404, 'not_found', '앨범을 찾을 수 없어요.')
    if (a.photos.some((p) => p.state === 'pending')) return err(409, 'photo_pending', '아직 처리 중인 사진이 있어요. 잠시 후 다시 시도해 주세요.')
    a.status = 'sent'; a.sent_at = now()
    return json({ ok: true })
  }

  // 알림장
  if (path === '/api/notes' && method === 'GET') return json((teacher ? notes : notes.filter((n) => n.status === 'sent' && n.child_id === myChild)).map((n) => noteRow(n, teacher)))
  if (path === '/api/notes' && method === 'POST') {
    if (!teacher) return err(403, 'forbidden', '교사만 할 수 있어요.')
    if (!children.some((c) => c.child_id === b.child_id)) return err(422, 'invalid_child', '원아를 선택해 주세요.')
    const n: NoteRec = { note_id: nid('n'), child_id: b.child_id, title: b.title ?? '', body: b.body ?? '', status: 'draft', created_at: now(), sent_at: null, photo: { slot: 1, photo_id: null, state: 'empty', exposed: [] } }
    notes.unshift(n)
    return json({ note_id: n.note_id }, 201)
  }
  if ((g = m(/^\/api\/notes\/([^/]+)$/))) {
    const n = notes.find((x) => x.note_id === g![1])
    if (!n || (!teacher && (n.status !== 'sent' || n.child_id !== myChild))) return err(404, 'not_found', '알림장을 찾을 수 없어요.')
    if (method === 'GET') return json(noteDetail(n, teacher))
    if (method === 'PUT') {
      if (!teacher) return err(403, 'forbidden', '교사만 할 수 있어요.')
      if (n.status !== 'draft') return err(409, 'already_sent', '이미 보낸 알림장은 수정할 수 없어요.')
      if (b.child_id && b.child_id !== n.child_id) {
        if (n.photo.state !== 'empty') return err(409, 'conflict', '사진을 지우면 원아를 바꿀 수 있어요.')
        n.child_id = b.child_id
      }
      n.title = b.title ?? ''; n.body = b.body ?? ''
      return json({ ok: true })
    }
  }
  if ((g = m(/^\/api\/notes\/([^/]+)\/photo$/)) && method === 'DELETE') {
    const n = notes.find((x) => x.note_id === g![1])
    if (!n || !teacher) return err(404, 'not_found', '알림장을 찾을 수 없어요.')
    if (n.status !== 'draft') return err(409, 'already_sent', '이미 보낸 알림장은 수정할 수 없어요.')
    Object.assign(n.photo, { photo_id: null, state: 'empty', exposed: [] })
    return json({ ok: true })
  }
  if ((g = m(/^\/api\/notes\/([^/]+)\/send$/)) && method === 'POST') {
    const n = notes.find((x) => x.note_id === g![1])
    if (!n || !teacher) return err(404, 'not_found', '알림장을 찾을 수 없어요.')
    if (n.photo.state === 'pending') return err(409, 'photo_pending', '아직 처리 중인 사진이 있어요. 잠시 후 다시 시도해 주세요.')
    n.status = 'sent'; n.sent_at = now()
    return json({ ok: true })
  }

  // 교사 전용
  if (path === '/api/class/children') return json(children.map((c) => ({ ...c, face_share: faceShareOf(c.child_id) })))
  if (path === '/api/photoguard/start' && method === 'POST') {
    if (!teacher) return err(403, 'forbidden', '교사만 할 수 있어요.')
    let slotNo: number | null = null
    if (b.kind === 'album') { // 등록순으로 뒤에 붙인다. pending 포함 5장이면 409
      const a = albums.find((x) => x.album_id === b.target_id)
      if (!a) return err(404, 'not_found', '대상을 찾을 수 없어요.')
      if (a.photos.length >= MAX_PHOTOS) return err(409, 'album_full', `사진은 ${MAX_PHOTOS}장까지 넣을 수 있어요.`)
      slotNo = Math.max(0, ...a.photos.map((p) => p.slot)) + 1
      a.photos.push({ slot: slotNo, photo_id: null, state: 'pending', exposed: [] })
    } else {
      const n = notes.find((x) => x.note_id === b.target_id)
      if (!n) return err(404, 'not_found', '대상을 찾을 수 없어요.')
      Object.assign(n.photo, { photo_id: null, state: 'pending', exposed: [] })
    }
    const s: Session = { kind: b.kind as Session['kind'], target_id: b.target_id, slot: slotNo, state: nid('st') }
    const sid = nid('s')
    sessions.set(sid, s)
    return json({ url: `/__mock_gateway/${sid}`, slot: slotNo })
  }
  if (path === '/api/photoguard/sync' && method === 'POST') {
    if (!teacher) return err(403, 'forbidden', '교사만 할 수 있어요.')
    const s = [...sessions.values()].reverse().find((x) => x.kind === b.kind && x.target_id === b.target_id && x.slot === (b.kind === 'album' ? Number(b.slot) : null))
    if (!s) return err(404, 'not_found', '찾을 수 없어요.')
    const slot = findSlot(s)
    // 복귀 없이 팝업이 닫힘 → 목에서는 게이트웨이가 취소한 것으로 본다(실서버는 상태 조회 API로 확인)
    if (slot?.state === 'pending' && !s.result) clearSlot(s)
    const after = findSlot(s)
    const hint = s.result === 'delivery_unknown' && after?.state === 'pending' ? { hint: '확인 중' } : {}
    return json({ kind: s.kind, target_id: s.target_id, slot: s.slot, slot_state: after?.state ?? 'empty', ...hint })
  }
  if (path === '/api/photoguard/return' && method === 'GET') {
    const sid = u.searchParams.get('photoguard_session') ?? ''
    const s = sessions.get(sid)
    if (!s || s.state !== u.searchParams.get('photoguard_state')) return err(400, 'bad_state', '복귀 정보가 맞지 않아요.')
    const result = u.searchParams.get('photoguard_result') as ReturnResult
    s.result = result
    const slot = findSlot(s)
    if (result === 'delivered' && slot?.state === 'pending') storePhoto(s)
    if (['failed', 'cancelled', 'expired'].includes(result) && slot?.state === 'pending') clearSlot(s)
    return json({ kind: s.kind, target_id: s.target_id, slot: s.slot, result, stored: findSlot(s)?.state === 'stored' })
  }
  if (path === '/api/photoguard/trace' && method === 'POST') { // 목은 사진을 읽지 않고 보낸 앨범 첫 사진으로 답한다
    if (!teacher) return err(403, 'forbidden', '교사만 할 수 있어요.')
    return json({ found: true, kind: 'album', target_id: 'a1', slot: 1, title: albums[0].title, mode: 'group',
      exposed_count: 2, completed_at: albums[0].sent_at, confidence: 0.97 })
  }
  return err(404, 'not_found', '없는 주소예요.')
}
