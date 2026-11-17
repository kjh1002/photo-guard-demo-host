// docs/API.md 계약과 1:1. 서버와 화면이 함께 지키는 타입.
export type FaceShare = 'granted' | 'denied'
export type ChildFaceShare = FaceShare | 'unknown'
export type SlotState = 'empty' | 'pending' | 'stored' | 'failed'
export type PhotoState = 'pending' | 'stored' // 앨범 사진 행은 이 둘뿐 (취소·실패·삭제는 행이 사라진다)
export type DocStatus = 'draft' | 'sent'
export type ReturnResult = 'delivered' | 'delivery_unknown' | 'failed' | 'cancelled' | 'expired'

export interface Child { child_id: string; name: string }
export interface ClassChild extends Child { face_share: ChildFaceShare }

export interface Me {
  user_id: string
  login_id: string
  role: 'teacher' | 'parent'
  name: string
  class_name: string
  csrf_token: string
  children: Child[]
  consent_pending: boolean
}

export interface Consent {
  face_share: FaceShare | null
  decided_at: string | null
  text_version: string
  text: string
}

// 목록: 학부모 응답에는 status가 없다(보낸 것만 옴)
export interface AlbumRow {
  album_id: string
  title: string
  status?: DocStatus
  created_at: string
  sent_at: string | null
  photo_count: number
  pending_count?: number // 교사 목록의 처리 중 사진 수(서버가 주면 표시)
}
// 앨범 사진은 등록순 목록. slot은 앨범 안 순번(증가만, 재사용 없음)이고 화면 번호는 목록 순서로 매긴다
export interface AlbumPhoto {
  slot: number
  photo_id: string | null
  state?: SlotState // 교사 응답에만 (앨범: pending|stored, 알림장 칸: empty 포함)
  mode?: 'group' | 'individual' | null // 교사가 게이트웨이 화면에서 고른 종류. 개별은 그 아이의 가족에게만 보인다
  exposed: Child[]
}
export interface Album {
  album_id: string
  title: string
  body: string
  status?: DocStatus
  sent_at: string | null
  max_photos?: number // 교사 응답에만
  photos: AlbumPhoto[]
}

export interface NoteRow {
  note_id: string
  child: Child
  title: string
  status?: DocStatus
  created_at?: string
  sent_at: string | null
  has_photo: boolean
  photo_state?: SlotState
}
export interface Note {
  note_id: string
  child: Child
  title: string
  body: string
  status?: DocStatus
  sent_at: string | null
  photo_id: string | null
  photo_state?: SlotState // 교사 응답에만
  exposed: boolean
}

export interface ReturnInfo {
  kind: 'album' | 'note'
  target_id: string
  slot: number | null
  result: ReturnResult
  stored: boolean
}

// 팝업이 복귀 없이 닫혔을 때 서버가 게이트웨이 상태로 칸을 맞춘 결과
export interface SyncInfo {
  kind: 'album' | 'note'
  target_id: string
  slot: number | null
  slot_state: SlotState
  hint?: string
}

export type TraceResult =
  | { found: false }
  | { found: true; kind: 'album' | 'note'; target_id: string; slot: number | null; title: string;
      mode: 'group' | 'individual'; exposed_count: number; completed_at: string | null; confidence: number }
