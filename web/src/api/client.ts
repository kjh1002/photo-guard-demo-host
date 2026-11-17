import { CONSENT_TEXT, CONSENT_TEXT_VERSION } from '../consentText'
import type { Album, AlbumRow, Child, ClassChild, Consent, FaceShare, Me, Note, NoteRow, ReturnInfo, SyncInfo, TraceResult } from './types'

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

// CSRF 토큰은 메모리에만 둔다(/api/me 응답에서 갱신)
let csrf = ''

let onUnauthorized: (() => void) | null = null
export const setUnauthorizedHandler = (fn: (() => void) | null) => { onUnauthorized = fn }

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  const blob = body instanceof Blob
  if (body !== undefined && !blob) headers['Content-Type'] = 'application/json'
  if (method !== 'GET') headers['X-CSRF-Token'] = csrf
  const res = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    body: body === undefined ? undefined : blob ? body : JSON.stringify(body),
  })
  const text = await res.text()
  let data: unknown = null
  try { data = text ? JSON.parse(text) : null } catch { /* 본문이 JSON이 아님 */ }
  if (!res.ok) {
    const e = (data ?? {}) as { code?: string; message?: string }
    if (res.status === 401 && path !== '/api/auth/login') onUnauthorized?.()
    throw new ApiError(res.status, e.code ?? 'error', e.message ?? `요청에 실패했어요 (${res.status})`)
  }
  return data as T
}

const get = <T,>(p: string) => request<T>('GET', p)
const post = <T,>(p: string, b?: unknown) => request<T>('POST', p, b ?? {})
const put = <T,>(p: string, b: unknown) => request<T>('PUT', p, b)
const del = <T,>(p: string) => request<T>('DELETE', p)

const q = (params: Record<string, string>) => '?' + new URLSearchParams(params).toString()

export const api = {
  publicChildren: () => get<Child[]>('/api/public/children'),
  // 가입 화면용 동의문. 서버에 없으면 내장 전문으로 대체
  consentText: () => get<{ text_version: string; text: string }>('/api/public/consent')
    .catch(() => ({ text_version: CONSENT_TEXT_VERSION, text: CONSENT_TEXT })),
  signup: (b: { login_id: string; password: string; name: string; child_id: string; face_share: FaceShare }) =>
    post<unknown>('/api/auth/signup', b),
  login: (b: { login_id: string; password: string }) => post<unknown>('/api/auth/login', b),
  logout: () => post<unknown>('/api/auth/logout'),
  me: async () => {
    const me = await get<Me>('/api/me')
    csrf = me.csrf_token
    return me
  },
  updateMe: (b: { name: string }) => put<{ ok: boolean }>('/api/me', b),

  consent: () => get<Consent>('/api/consent'),
  setConsent: (face_share: FaceShare) => put<{ ok: boolean }>('/api/consent', { face_share }),

  albums: () => get<AlbumRow[]>('/api/albums'),
  album: (id: string) => get<Album>(`/api/albums/${id}`),
  createAlbum: (b: { title?: string; body?: string }) => post<{ album_id: string }>('/api/albums', b),
  updateAlbum: (id: string, b: { title: string; body: string }) => put<unknown>(`/api/albums/${id}`, b),
  deleteAlbumPhoto: (id: string, slot: number) => del<unknown>(`/api/albums/${id}/photos/${slot}`),
  sendAlbum: (id: string) => post<{ ok: boolean }>(`/api/albums/${id}/send`),

  notes: () => get<NoteRow[]>('/api/notes'),
  note: (id: string) => get<Note>(`/api/notes/${id}`),
  createNote: (b: { child_id: string; title?: string; body?: string }) => post<{ note_id: string }>('/api/notes', b),
  updateNote: (id: string, b: { title: string; body: string; child_id?: string }) => put<unknown>(`/api/notes/${id}`, b),
  deleteNotePhoto: (id: string) => del<unknown>(`/api/notes/${id}/photo`),
  sendNote: (id: string) => post<{ ok: boolean }>(`/api/notes/${id}/send`),

  classChildren: () => get<ClassChild[]>('/api/class/children'),
  // 앨범은 서버가 순번(slot)을 정해 돌려준다. 화면은 그 값으로 팝업과 칸을 짝짓는다
  photoguardStart: (b: { kind: 'album' | 'note'; target_id: string }) =>
    post<{ url: string; slot: number | null }>('/api/photoguard/start', b),
  photoguardSync: (b: { kind: 'album' | 'note'; target_id: string; slot?: number }) => post<SyncInfo>('/api/photoguard/sync', b),
  photoguardReturn: (params: { photoguard_session: string; photoguard_result: string; photoguard_state: string }) =>
    get<ReturnInfo>('/api/photoguard/return' + q(params)),
  photoguardTrace: (photo: File) => post<TraceResult>('/api/photoguard/trace', photo),
}
