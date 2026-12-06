import { getSupabase, throwDatabaseError } from "../config/supabase";
import { publicRecordResponse, recordResponse } from "../models/record.model";
import type { RecordInsert, RecordRow } from "../types/database.types";
import HttpError from "../utils/httpError";
import { enumField, numericId, objectBody, optionalId, textField } from "../utils/input";
import { hashPassword, verifyPassword } from "../utils/password";
import { searchFilter } from "../utils/search";
import { requireOwned, requireOwnedRefs } from "./ownership.service";

const visibilities = ["public", "protected", "private"] as const;
type Visibility = (typeof visibilities)[number];

/** 보호글 비밀번호(1~100자). 공백만 있으면 거부하고, 앞뒤 공백도 비밀번호의 일부로 보고 자르지 않습니다. */
function passwordField(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || !value.trim() || value.length > 100)
    throw new HttpError(400, "'password'는 공백만 아닌 1~100자 문자열이어야 합니다.");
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

// ───────────── 공개 열람(비회원 포함) ─────────────
// private 글은 목록·상세 어디에도 나오지 않습니다(없는 글과 같은 404).
// 세션 종료 여부와 상관없이 열람할 수 있습니다(세션 상태를 조회하지 않음).
// 공개 조회에서는 password_hash·owner_id 열을 아예 읽지 않습니다.
const publicColumns = "id,session_id,event_id,body,visibility,created_at,updated_at";
const viewable = ["public", "protected"] as const;
const PUBLIC_LIST_LIMIT = 100;

export async function listPublicRecords(query: Record<string, unknown>) {
  const sessionId = optionalId(query.session, "session");
  const eventId = optionalId(query.event, "event");
  const q = query.q === undefined ? "" : textField(query.q, "q", false, 100);
  let request = getSupabase()
    .from("records")
    .select(publicColumns)
    .in("visibility", [...viewable]);
  if (sessionId) request = request.eq("session_id", sessionId);
  if (eventId) request = request.eq("event_id", eventId);
  // 보호글 본문이 검색어로 드러나지 않도록, 검색은 public 글 본문에서만 합니다.
  if (q) request = request.eq("visibility", "public").or(searchFilter(["body"], q));
  const { data, error } = await request
    .order("created_at", { ascending: true })
    .limit(PUBLIC_LIST_LIMIT);
  if (error) throwDatabaseError(error);
  return (data ?? []).map((row) => publicRecordResponse(row));
}

/**
 * 공개 프로필(GET /api/profiles/:id)에 붙는 그 사용자의 공개 기록입니다.
 * - owner_id = 프로필 사용자로 거르므로 다른 사용자의 기록이 섞이지 않습니다.
 * - visibility = public만 읽습니다. 보호(protected)·비공개(private) 글은 잠긴 형태로도 넣지 않습니다.
 * - 일정 없이 세션에만 연결된 기록도 포함하고, 세션 단위로 묶을 수 있게 sessionTitle을 붙입니다.
 *   세션 이름도 같은 owner의 세션에서만 찾습니다. 일정 제목은 비공개 일정일 수 있어 넣지 않습니다.
 */
export async function listOwnerPublicRecords(ownerId: string) {
  const db = getSupabase();
  const { data, error } = await db
    .from("records")
    .select(publicColumns)
    .eq("owner_id", ownerId)
    .eq("visibility", "public")
    .order("created_at", { ascending: false })
    .limit(PUBLIC_LIST_LIMIT);
  if (error) throwDatabaseError(error);
  // DB 조건과 별개로 한 번 더 걸러, 혹시라도 public이 아닌 행은 응답에 넣지 않습니다.
  const rows = (data ?? []).filter((row) => row.visibility === "public");
  const sessionIds = [...new Set(rows.map((row) => row.session_id).filter((id): id is number => id !== null))];
  const titles = new Map<number, string>();
  if (sessionIds.length) {
    const sessions = await db.from("sessions").select("id,title").eq("owner_id", ownerId).in("id", sessionIds);
    if (sessions.error) throwDatabaseError(sessions.error);
    for (const session of sessions.data ?? []) titles.set(session.id, session.title);
  }
  return rows.map((row) => ({
    ...publicRecordResponse(row),
    sessionTitle: row.session_id === null ? null : titles.get(row.session_id) ?? null,
  }));
}

async function findViewableRecord(id: string) {
  const { data, error } = await getSupabase()
    .from("records")
    .select(publicColumns)
    .eq("id", numericId(id))
    .in("visibility", [...viewable])
    .maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "기록을 찾을 수 없습니다.");
  return data;
}

export async function getPublicRecord(id: string) {
  return publicRecordResponse(await findViewableRecord(id));
}

/** 보호글 비밀번호 해제: 맞으면 본문을 돌려주고, 틀리면 403입니다. public 글은 그대로 돌려줍니다. */
export async function unlockRecord(id: string, body: unknown) {
  const input = objectBody(body);
  if (typeof input.password !== "string" || !input.password || input.password.length > 100)
    throw new HttpError(400, "'password' is required");
  const record = await findViewableRecord(id);
  if (record.visibility !== "protected") return publicRecordResponse(record);
  // 비밀번호 해시는 비교할 때만 따로 읽고, 응답에는 넣지 않습니다.
  const { data, error } = await getSupabase()
    .from("records")
    .select("password_hash")
    .eq("id", record.id)
    .eq("visibility", "protected")
    .maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data?.password_hash || !(await verifyPassword(input.password, data.password_hash)))
    throw new HttpError(403, "비밀번호가 올바르지 않습니다.");
  return publicRecordResponse(record, true);
}
