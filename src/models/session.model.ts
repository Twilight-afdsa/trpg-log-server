import type { SessionRow } from "../types/database.types";

// DB 행(snake_case)을 API 응답(camelCase)으로 바꿉니다. owner_id는 본인 데이터라 응답에 넣지 않습니다.
// shareToken은 주인에게만 보여 주는 공유 링크 값입니다(주인 전용 API에서만 이 변환을 씁니다).
export function sessionResponse(row: SessionRow) {
  return {
    id: row.id,
    title: row.title,
    ruleName: row.rule_name,
    scenarioTitle: row.scenario_title,
    categoryId: row.category_id,
    status: row.status,
    endedAt: row.ended_at,
    shareToken: row.share_token,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
export type SessionResponse = ReturnType<typeof sessionResponse>;
