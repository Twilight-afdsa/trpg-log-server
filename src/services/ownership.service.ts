import { getSupabase, throwDatabaseError } from "../config/supabase";
import type { Database } from "../types/database.types";
import HttpError from "../utils/httpError";

// [SPEC 7장] 주인(owner) 검증은 이 파일 한 곳에서만 합니다.
// 다른 사람의 행은 "없음"(404)과 같은 응답을 주어 존재 여부를 알 수 없게 합니다.
export type OwnedTable = "categories" | "sessions" | "events" | "polls" | "records";
type Row<T extends OwnedTable> = Database["public"]["Tables"][T]["Row"];

const notFoundMessages: Record<OwnedTable, string> = {
  categories: "카테고리를 찾을 수 없습니다.",
  sessions: "세션을 찾을 수 없습니다.",
  events: "일정을 찾을 수 없습니다.",
  polls: "일정 조율을 찾을 수 없습니다.",
  records: "기록을 찾을 수 없습니다.",
};

/** id와 owner_id가 둘 다 맞는 행을 돌려줍니다. 없거나 남의 것이면 404입니다. */
export async function requireOwned<T extends OwnedTable>(
  table: T,
  id: number,
  ownerId: string,
): Promise<Row<T>> {
  const { data, error } = await getSupabase()
    .from(table as OwnedTable)
    .select("*")
    .eq("id", id)
    .eq("owner_id", ownerId)
    .maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, notFoundMessages[table]);
  return data as Row<T>;
}

/**
 * 일정·세션·조율·기록에 연결하려는 세션·카테고리·일정이 본인 것인지 확인합니다.
 * undefined(변경 없음)와 null(연결 해제)은 검사하지 않습니다.
 */
export async function requireOwnedRefs(
  ownerId: string,
  refs: { sessionId?: number | null; categoryId?: number | null; eventId?: number | null },
): Promise<void> {
  const checks: Promise<unknown>[] = [];
  if (refs.sessionId != null)
    checks.push(requireOwned("sessions", refs.sessionId, ownerId));
  if (refs.categoryId != null)
    checks.push(requireOwned("categories", refs.categoryId, ownerId));
  if (refs.eventId != null)
    checks.push(requireOwned("events", refs.eventId, ownerId));
  await Promise.all(checks);
}
