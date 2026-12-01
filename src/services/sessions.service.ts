import { getSupabase, throwDatabaseError } from "../config/supabase";
import { sessionResponse } from "../models/session.model";
import type { SessionInsert } from "../types/database.types";
import HttpError from "../utils/httpError";
import {
  enumField,
  numericId,
  objectBody,
  optionalId,
  textField,
} from "../utils/input";
import { searchFilter } from "../utils/search";
import { listSessionEvents } from "./events.service";
import { requireOwned, requireOwnedRefs } from "./ownership.service";

const statuses = ["active", "ended"] as const;

// owner_id는 항상 인증 사용자(ownerId)에서 가져옵니다. 요청 본문의 ownerId·owner_id는 읽지 않습니다.
export async function listSessions(ownerId: string, query: Record<string, unknown>) {
  const status = enumField(query.status, "status", statuses);
  const q = query.q === undefined ? "" : textField(query.q, "q", false, 100);
  let request = getSupabase().from("sessions").select("*").eq("owner_id", ownerId);
  if (status) request = request.eq("status", status);
  if (q) request = request.or(searchFilter(["title", "rule_name", "scenario_title"], q));
  const { data, error } = await request.order("created_at", { ascending: false });
  if (error) throwDatabaseError(error);
  return (data ?? []).map(sessionResponse);
}

// 상세 응답에는 이 세션에 연결된 내 일정 목록(날짜·시작 시각 순)을 함께 넣습니다.
export async function getSession(ownerId: string, id: string) {
  const session = await requireOwned("sessions", numericId(id), ownerId);
  return {
    ...sessionResponse(session),
    events: await listSessionEvents(ownerId, session.id),
  };
}

export async function createSession(ownerId: string, body: unknown) {
  const input = objectBody(body);
  const categoryId = optionalId(input.categoryId, "categoryId") ?? null;
  const row: SessionInsert = {
    owner_id: ownerId,
    title: textField(input.title, "title", true, 200),
    rule_name: textField(input.ruleName, "ruleName", false, 200),
    scenario_title: textField(input.scenarioTitle, "scenarioTitle", false, 200),
    category_id: categoryId,
  };
  await requireOwnedRefs(ownerId, { categoryId });
  const { data, error } = await getSupabase()
    .from("sessions")
    .insert(row)
    .select("*")
    .single();
  if (error) throwDatabaseError(error);
  return sessionResponse(data!);
}

// 상태는 여기서 바꾸지 않습니다. 종료는 endSession(POST /:id/end)으로만 합니다.
export async function updateSession(ownerId: string, id: string, body: unknown) {
  const input = objectBody(body);
  const update: Partial<SessionInsert> = {};
  if (input.title !== undefined) update.title = textField(input.title, "title", true, 200);
  if (input.ruleName !== undefined)
    update.rule_name = textField(input.ruleName, "ruleName", false, 200);
  if (input.scenarioTitle !== undefined)
    update.scenario_title = textField(input.scenarioTitle, "scenarioTitle", false, 200);
  const categoryId = optionalId(input.categoryId, "categoryId");
  if (categoryId !== undefined) update.category_id = categoryId;
  if (!Object.keys(update).length)
    throw new HttpError(400, "수정할 값을 입력하세요.");
  const sessionId = numericId(id);
  await requireOwned("sessions", sessionId, ownerId);
  await requireOwnedRefs(ownerId, { categoryId });
  const { data, error } = await getSupabase()
    .from("sessions")
    .update(update)
    .eq("id", sessionId)
    .eq("owner_id", ownerId)
    .select("*")
    .single();
  if (error) throwDatabaseError(error);
  return sessionResponse(data!);
}

// 삭제하면 연결된 일정·조율은 세션 없음(null)이 되고, 세션 기록은 함께 삭제됩니다(schema.sql).
export async function deleteSession(ownerId: string, id: string) {
  const sessionId = numericId(id);
  await requireOwned("sessions", sessionId, ownerId);
  const { error } = await getSupabase()
    .from("sessions")
    .delete()
    .eq("id", sessionId)
    .eq("owner_id", ownerId);
  if (error) throwDatabaseError(error);
}

// 종료 선언은 여러 번 호출해도 결과가 같습니다(멱등). 이미 종료된 세션은 그대로 돌려줍니다.
export async function endSession(ownerId: string, id: string) {
  const sessionId = numericId(id);
  const current = await requireOwned("sessions", sessionId, ownerId);
  if (current.status === "ended") return sessionResponse(current);
  const { data, error } = await getSupabase()
    .from("sessions")
    .update({ status: "ended", ended_at: new Date().toISOString() })
    .eq("id", sessionId)
    .eq("owner_id", ownerId)
    .eq("status", "active")
    .select("*")
    .maybeSingle();
  if (error) throwDatabaseError(error);
  // 동시에 다른 요청이 먼저 종료했다면 그 결과를 다시 읽어 돌려줍니다.
  return sessionResponse(data ?? (await requireOwned("sessions", sessionId, ownerId)));
}
