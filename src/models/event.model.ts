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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
export type EventResponse = ReturnType<typeof eventResponse>;
