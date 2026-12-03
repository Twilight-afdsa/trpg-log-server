import { getSupabase, throwDatabaseError } from "../config/supabase";
import { recordResponse } from "../models/record.model";
import type { RecordInsert, RecordRow } from "../types/database.types";
import HttpError from "../utils/httpError";
import { enumField, numericId, objectBody, optionalId, textField } from "../utils/input";
import { hashPassword } from "../utils/password";
import { searchFilter } from "../utils/search";
import { requireOwned, requireOwnedRefs } from "./ownership.service";

const visibilities = ["public", "protected", "private"] as const;
type Visibility = (typeof visibilities)[number];

/** 보호글 비밀번호. 앞뒤 공백도 비밀번호의 일부로 보고 자르지 않습니다. */
function passwordField(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || !value.trim() || value.length < 4 || value.length > 100)
    throw new HttpError(400, "'password'는 4~100자 문자열이어야 합니다.");
  return value;
}

/**
 * 최종 공개 범위에 맞는 password_hash를 정합니다.
 * - protected: 새 비밀번호가 있으면 해시, 없으면 기존 해시 유지. 둘 다 없으면 400.
 * - public·private: 비밀번호를 받지 않고 해시를 지웁니다(null).
 */
async function passwordHashFor(
  visibility: Visibility,
  password: string | undefined,
  currentHash: string | null,
): Promise<string | null> {
  if (visibility !== "protected") {
    if (password !== undefined)
      throw new HttpError(400, "'password'는 visibility가 protected일 때만 입력할 수 있습니다.");
    return null;
  }
  if (password !== undefined) return hashPassword(password);
  if (currentHash) return currentHash;
  throw new HttpError(400, "보호글(protected)은 'password'가 필요합니다.");
}

// 목록은 본인 글만 돌려줍니다. 타래 순서대로 읽도록 작성 시각 오름차순입니다.
export async function listRecords(ownerId: string, query: Record<string, unknown>) {
  const sessionId = optionalId(query.session, "session");
  const eventId = optionalId(query.event, "event");
  const q = query.q === undefined ? "" : textField(query.q, "q", false, 100);
  let request = getSupabase().from("records").select("*").eq("owner_id", ownerId);
  if (sessionId) request = request.eq("session_id", sessionId);
  if (eventId) request = request.eq("event_id", eventId);
  if (q) request = request.or(searchFilter(["body"], q));
  const { data, error } = await request.order("created_at", { ascending: true });
  if (error) throwDatabaseError(error);
  return (data ?? []).map(recordResponse);
}

export async function getRecord(ownerId: string, id: string) {
  return recordResponse(await requireOwned("records", numericId(id), ownerId));
}

// owner_id는 항상 인증 사용자(ownerId)에서 가져옵니다. 요청 본문의 ownerId·owner_id·password_hash는 읽지 않습니다.
export async function createRecord(ownerId: string, body: unknown) {
  const input = objectBody(body);
  const sessionId = optionalId(input.sessionId, "sessionId") ?? null;
  const eventId = optionalId(input.eventId, "eventId") ?? null;
  if (sessionId === null && eventId === null)
    throw new HttpError(400, "'sessionId'나 'eventId' 중 하나는 필요합니다.");
  const visibility = enumField(input.visibility, "visibility", visibilities) ?? "private";
  const row: RecordInsert = {
    owner_id: ownerId,
    session_id: sessionId,
    event_id: eventId,
    body: textField(input.body, "body", true, 10000),
    visibility,
    password_hash: await passwordHashFor(visibility, passwordField(input.password), null),
  };
  await requireOwnedRefs(ownerId, { sessionId, eventId });
  const { data, error } = await getSupabase().from("records").insert(row).select("*").single();
  if (error) throwDatabaseError(error);
  return recordResponse(data!);
}

export async function updateRecord(ownerId: string, id: string, body: unknown) {
  const input = objectBody(body);
  const recordId = numericId(id);
  const update: Partial<RecordInsert> = {};
  if (input.body !== undefined) update.body = textField(input.body, "body", true, 10000);
  const sessionId = optionalId(input.sessionId, "sessionId");
  const eventId = optionalId(input.eventId, "eventId");
  if (sessionId !== undefined) update.session_id = sessionId;
  if (eventId !== undefined) update.event_id = eventId;
  const visibility = enumField(input.visibility, "visibility", visibilities);
  const password = passwordField(input.password);
  if (!Object.keys(update).length && visibility === undefined && password === undefined)
    throw new HttpError(400, "수정할 값을 입력하세요.");

  const current: RecordRow = await requireOwned("records", recordId, ownerId);
  const nextSession = sessionId === undefined ? current.session_id : sessionId;
  const nextEvent = eventId === undefined ? current.event_id : eventId;
  if (nextSession === null && nextEvent === null)
    throw new HttpError(400, "'sessionId'나 'eventId' 중 하나는 필요합니다.");
  if (visibility !== undefined || password !== undefined) {
    const nextVisibility = visibility ?? current.visibility;
    update.visibility = nextVisibility;
    update.password_hash = await passwordHashFor(nextVisibility, password, current.password_hash);
  }
  await requireOwnedRefs(ownerId, { sessionId, eventId });
  const { data, error } = await getSupabase()
    .from("records")
    .update(update)
    .eq("id", recordId)
    .eq("owner_id", ownerId)
    .select("*")
    .single();
  if (error) throwDatabaseError(error);
  return recordResponse(data!);
}

export async function deleteRecord(ownerId: string, id: string) {
  const recordId = numericId(id);
  await requireOwned("records", recordId, ownerId);
  const { error } = await getSupabase()
    .from("records")
    .delete()
    .eq("id", recordId)
    .eq("owner_id", ownerId);
  if (error) throwDatabaseError(error);
}
