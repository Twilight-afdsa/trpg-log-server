import type { CategoryRow } from "../types/database.types";

// DB 행(snake_case)을 API 응답(camelCase)으로 바꿉니다. owner_id는 본인 데이터라 응답에 넣지 않습니다.
export function categoryResponse(row: CategoryRow) {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    createdAt: row.created_at,
  };
}
export type CategoryResponse = ReturnType<typeof categoryResponse>;
