import type { RecordRow } from "../types/database.types";

// DB 행(snake_case)을 API 응답(camelCase)으로 바꿉니다.
// password_hash와 owner_id는 어떤 응답(목록·상세·생성·수정)에도 넣지 않습니다. 필드를 직접 골라 담습니다.
export function recordResponse(row: RecordRow) {
  return {
    id: row.id,
    sessionId: row.session_id,
    eventId: row.event_id,
    body: row.body,
    visibility: row.visibility,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
export type RecordResponse = ReturnType<typeof recordResponse>;

// 공개 열람(비회원 포함)용 변환입니다. owner_id·password_hash는 넣지 않습니다.
// protected 글은 본문(body)을 빼고 locked: true만 알려 줍니다. 비밀번호 해제(unlock) 후에만 본문을 돌려줍니다.
export type PublicRecordRow = Pick<
  RecordRow,
  "id" | "session_id" | "event_id" | "body" | "visibility" | "created_at" | "updated_at"
>;
export function publicRecordResponse(row: PublicRecordRow, unlocked = false) {
  const base = {
    id: row.id,
    sessionId: row.session_id,
    eventId: row.event_id,
    visibility: row.visibility,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (row.visibility === "protected" && !unlocked) return { ...base, locked: true as const };
  return { ...base, locked: false as const, body: row.body };
}
export type PublicRecordResponse = ReturnType<typeof publicRecordResponse>;
