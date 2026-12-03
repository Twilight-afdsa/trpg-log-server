import type { EventRow } from "../types/database.types";

// DB의 time 값('HH:MM:SS')을 입력 형식과 같은 'HH:MM'으로 맞춥니다.
const hhmm = (value: string) => value.slice(0, 5);

// DB 행(snake_case)을 API 응답(camelCase)으로 바꿉니다. owner_id는 본인 데이터라 응답에 넣지 않습니다.
// endTime이 startTime보다 이르면 다음 날 종료(자정을 넘기는 일정)로 해석합니다(schema.sql 규칙).
export function eventResponse(row: EventRow) {
  return {
    id: row.id,
    title: row.title,
    eventDate: row.event_date,
    startTime: hhmm(row.start_time),
    endTime: row.end_time === null ? null : hhmm(row.end_time),
    status: row.status,
    sessionId: row.session_id,
    categoryId: row.category_id,
    pollId: row.poll_id,
    seriesId: row.series_id,
    isPublic: row.is_public,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
export type EventResponse = ReturnType<typeof eventResponse>;

// 공개 조회(비회원 포함)용 변환입니다. SPEC 1장 "일정은 모두가 볼 수 있다"에 필요한 값만 담습니다.
// 제목·날짜·시각·상태·카테고리 이름·색만 공개하고, owner_id·세션·조율·묶음 ID·카테고리 ID·작성 시각은 넣지 않습니다.
export type PublicEventRow = Pick<
  EventRow,
  "id" | "title" | "event_date" | "start_time" | "end_time" | "status" | "category_id"
>;
export type PublicCategory = { name: string; color: string };
export function publicEventResponse(row: PublicEventRow, category: PublicCategory | null) {
  return {
    id: row.id,
    title: row.title,
    eventDate: row.event_date,
    startTime: hhmm(row.start_time),
    endTime: row.end_time === null ? null : hhmm(row.end_time),
    status: row.status,
    category: category ? { name: category.name, color: category.color } : null,
  };
}
export type PublicEventResponse = ReturnType<typeof publicEventResponse>;
