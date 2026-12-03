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
