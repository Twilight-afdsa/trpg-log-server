import { getSupabase, throwDatabaseError } from "../config/supabase";
import { eventResponse, publicEventResponse, type PublicCategory } from "../models/event.model";
import type { EventInsert } from "../types/database.types";
import HttpError from "../utils/httpError";
import {
  booleanField,
  dateField,
  enumField,
  numericId,
  objectBody,
  optionalId,
  textField,
  timeField,
  uuid,
} from "../utils/input";
import { searchFilter } from "../utils/search";
import { requireOwned, requireOwnedRefs } from "./ownership.service";

const statuses = ["planned", "in_progress", "done"] as const;
// 한 번에 조회할 수 있는 기간: from부터 to까지 최대 92일(약 3개월)
const MAX_RANGE_DAYS = 92;

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

// 종료 시각이 시작 시각과 같으면 길이가 0인 일정이라 DB(CHECK)도 거절합니다. DB 호출 전에 400으로 막습니다.
// 종료가 시작보다 이른 경우는 다음 날 종료(자정을 넘기는 일정)라서 막지 않습니다.
export function assertTimes(startTime: string, endTime: string | null) {
  if (endTime !== null && endTime === startTime)
    throw new HttpError(400, "종료 시각은 시작 시각과 달라야 합니다.");
}

// owner_id는 항상 인증 사용자(ownerId)에서 가져옵니다. 요청 본문의 ownerId·owner_id는 읽지 않습니다.
function dateRange(query: Record<string, unknown>) {
  const from = dateField(query.from, "from", true);
  const to = dateField(query.to, "to", true);
  const range = dayNumber(to) - dayNumber(from);
  if (range < 0) throw new HttpError(400, "'to'는 'from'과 같거나 이후여야 합니다.");
  if (range > MAX_RANGE_DAYS)
    throw new HttpError(400, `한 번에 ${MAX_RANGE_DAYS}일(약 3개월)까지만 조회할 수 있습니다.`);
  return { from, to };
}

// 본인 일정은 공개·비공개 모두 돌려줍니다.
export async function listEvents(ownerId: string, query: Record<string, unknown>) {
  const { from, to } = dateRange(query);
  const status = enumField(query.status, "status", statuses);
  const categoryId = optionalId(query.category, "category");
  const sessionId = optionalId(query.session, "session");
  const q = query.q === undefined ? "" : textField(query.q, "q", false, 100);

  let request = getSupabase()
    .from("events")
    .select("*")
    .eq("owner_id", ownerId)
    .gte("event_date", from)
    .lte("event_date", to);
  if (status) request = request.eq("status", status);
  if (categoryId) request = request.eq("category_id", categoryId);
  if (sessionId) request = request.eq("session_id", sessionId);
  if (q) request = request.or(searchFilter(["title"], q));
  const { data, error } = await request
    .order("event_date", { ascending: true })
    .order("start_time", { ascending: true });
  if (error) throwDatabaseError(error);
  return (data ?? []).map(eventResponse);
}

// 본인 일정 상세. 남의 일정이나 없는 일정은 404입니다.
export async function getEvent(ownerId: string, id: string) {
  return eventResponse(await requireOwned("events", numericId(id), ownerId));
}

// 세션 상세(GET /api/sessions/:id)에서 쓰는 일정 목록입니다. 세션 주인 확인은 호출하는 쪽에서 합니다.
export async function listSessionEvents(ownerId: string, sessionId: number) {
  const { data, error } = await getSupabase()
    .from("events")
    .select("*")
    .eq("owner_id", ownerId)
    .eq("session_id", sessionId)
    .order("event_date", { ascending: true })
    .order("start_time", { ascending: true });
  if (error) throwDatabaseError(error);
  return (data ?? []).map(eventResponse);
}

export async function createEvent(ownerId: string, body: unknown) {
  const input = objectBody(body);
  const startTime = timeField(input.startTime, "startTime", true);
  const endTime = timeField(input.endTime, "endTime") ?? null;
  assertTimes(startTime, endTime);
  const sessionId = optionalId(input.sessionId, "sessionId") ?? null;
  const categoryId = optionalId(input.categoryId, "categoryId") ?? null;
  const row: EventInsert = {
    owner_id: ownerId,
    title: textField(input.title, "title", true, 200),
    event_date: dateField(input.eventDate, "eventDate", true),
    start_time: startTime,
    end_time: endTime,
    session_id: sessionId,
    category_id: categoryId,
    status: enumField(input.status, "status", statuses) ?? "planned",
    is_public: booleanField(input.isPublic, "isPublic") ?? true,
  };
  await requireOwnedRefs(ownerId, { sessionId, categoryId });
  const { data, error } = await getSupabase()
    .from("events")
    .insert(row)
    .select("*")
    .single();
  if (error) throwDatabaseError(error);
  return eventResponse(data!);
}

// 수정 범위: one=이 일정만, following=같은 묶음(series_id) 중 이 날짜 이후(포함), all=묶음 전체.
// 상태 변경은 changeEventStatus로 따로 다룹니다.
// 응답은 scope와 관계없이 항상 바뀐 일정의 배열입니다(one이면 1건짜리 배열).
const scopes = ["one", "following", "all"] as const;

export async function updateEvent(ownerId: string, id: string, body: unknown, scopeValue?: unknown) {
  const scope = enumField(scopeValue, "scope", scopes) ?? "one";
  if (scope !== "one") return updateSeries(ownerId, id, body, scope);
  const input = objectBody(body);
  const update: Partial<EventInsert> = {};
  if (input.title !== undefined) update.title = textField(input.title, "title", true, 200);
  const eventDate = dateField(input.eventDate, "eventDate");
  if (eventDate !== undefined) update.event_date = eventDate;
  if (input.startTime !== undefined)
    update.start_time = timeField(input.startTime, "startTime", true);
  const endTime = timeField(input.endTime, "endTime");
  if (endTime !== undefined) update.end_time = endTime;
  const sessionId = optionalId(input.sessionId, "sessionId");
  if (sessionId !== undefined) update.session_id = sessionId;
  const categoryId = optionalId(input.categoryId, "categoryId");
  if (categoryId !== undefined) update.category_id = categoryId;
  const isPublic = booleanField(input.isPublic, "isPublic");
  if (isPublic !== undefined) update.is_public = isPublic;
  if (!Object.keys(update).length) throw new HttpError(400, "수정할 값을 입력하세요.");
  if (update.start_time !== undefined && update.end_time !== undefined)
    assertTimes(update.start_time, update.end_time);

  const eventId = numericId(id);
  const current = await requireOwned("events", eventId, ownerId);
  // 시작·종료 중 하나만 바꿔도 결과가 같은 시각이 되면 거절합니다(DB는 HH:MM:SS로 돌려줌).
  assertTimes(
    (update.start_time ?? current.start_time).slice(0, 5),
    update.end_time !== undefined ? update.end_time : current.end_time?.slice(0, 5) ?? null,
  );
  await requireOwnedRefs(ownerId, { sessionId, categoryId });
  const { data, error } = await getSupabase()
    .from("events")
    .update(update)
    .eq("id", eventId)
    .eq("owner_id", ownerId)
    .select("*")
    .single();
  if (error) throwDatabaseError(error);
  return [eventResponse(data!)];
}

// 묶음 수정: update 한 문장이라 일부만 바뀌는 일이 없습니다. 바뀐 일정 목록을 돌려줍니다.
// 날짜는 일정마다 달라서 묶음으로 바꾸지 않습니다(scope=one에서만).
async function updateSeries(
  ownerId: string,
  id: string,
  body: unknown,
  scope: "following" | "all",
) {
  const input = objectBody(body);
  if (input.eventDate !== undefined)
    throw new HttpError(400, "날짜는 이 일정 하나만(scope=one) 바꿀 수 있습니다.");
  const update: Partial<EventInsert> = {};
  if (input.title !== undefined) update.title = textField(input.title, "title", true, 200);
  if (input.startTime !== undefined)
    update.start_time = timeField(input.startTime, "startTime", true);
  const endTime = timeField(input.endTime, "endTime");
  if (endTime !== undefined) update.end_time = endTime;
  const sessionId = optionalId(input.sessionId, "sessionId");
  if (sessionId !== undefined) update.session_id = sessionId;
  const categoryId = optionalId(input.categoryId, "categoryId");
  if (categoryId !== undefined) update.category_id = categoryId;
  const isPublic = booleanField(input.isPublic, "isPublic");
  if (isPublic !== undefined) update.is_public = isPublic;
  if (!Object.keys(update).length) throw new HttpError(400, "수정할 값을 입력하세요.");
  if (update.start_time !== undefined && update.end_time !== undefined)
    assertTimes(update.start_time, update.end_time);

  const current = await requireOwned("events", numericId(id), ownerId);
  if (!current.series_id)
    throw new HttpError(400, "반복·일괄 묶음이 아닌 일정은 scope=one으로만 수정할 수 있습니다.");
  await requireOwnedRefs(ownerId, { sessionId, categoryId });
  let request = getSupabase()
    .from("events")
    .update(update)
    .eq("owner_id", ownerId)
    .eq("series_id", current.series_id);
  if (scope === "following") request = request.gte("event_date", current.event_date);
  const { data, error } = await request
    .select("*")
    .order("event_date", { ascending: true })
    .order("start_time", { ascending: true });
  if (error) throwDatabaseError(error);
  return (data ?? []).map(eventResponse);
}

type EventItem = { event_date: string; start_time: string; end_time: string | null };
function eventItem(value: unknown, index: number): EventItem {
  const item = objectBody(value);
  const field = (name: string) => `items[${index}].${name}`;
  const startTime = timeField(item.startTime, field("startTime"), true);
  const endTime = timeField(item.endTime, field("endTime")) ?? null;
  assertTimes(startTime, endTime);
  return {
    event_date: dateField(item.eventDate, field("eventDate"), true),
    start_time: startTime,
    end_time: endTime,
  };
}

// 여러 날짜 일괄 등록(1~60개). DB 함수 한 번 호출 = 한 트랜잭션이라 하나라도 실패하면 전부 취소됩니다.
export async function bulkCreateEvents(ownerId: string, body: unknown) {
  const input = objectBody(body);
  const title = textField(input.title, "title", true, 200);
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 60)
    throw new HttpError(400, "items는 1~60개의 일정 배열이어야 합니다.");
  const items = input.items.map(eventItem);
  const sessionId = optionalId(input.sessionId, "sessionId") ?? null;
  const categoryId = optionalId(input.categoryId, "categoryId") ?? null;
  await requireOwnedRefs(ownerId, { sessionId, categoryId });
  const { data, error } = await getSupabase().rpc("bulk_create_events", {
    p_owner_id: ownerId,
    p_title: title,
    p_session_id: sessionId,
    p_category_id: categoryId,
    p_items: items,
  });
  if (error) throwDatabaseError(error);
  return (data ?? []).map(eventResponse);
}

// 반복 등록: 매주(1)·격주(2), 1~52회. 무한 반복은 없습니다.
export async function createRecurringEvents(ownerId: string, body: unknown) {
  const input = objectBody(body);
  const title = textField(input.title, "title", true, 200);
  const startDate = dateField(input.startDate, "startDate", true);
  const startTime = timeField(input.startTime, "startTime", true);
  const endTime = timeField(input.endTime, "endTime") ?? null;
  assertTimes(startTime, endTime);
  if (input.intervalWeeks !== 1 && input.intervalWeeks !== 2)
    throw new HttpError(400, "intervalWeeks는 1(매주) 또는 2(격주)여야 합니다.");
  const count = input.count;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > 52)
    throw new HttpError(400, "count는 1~52 사이의 정수여야 합니다.");
  const sessionId = optionalId(input.sessionId, "sessionId") ?? null;
  const categoryId = optionalId(input.categoryId, "categoryId") ?? null;
  await requireOwnedRefs(ownerId, { sessionId, categoryId });
  const { data, error } = await getSupabase().rpc("create_recurring_events", {
    p_owner_id: ownerId,
    p_title: title,
    p_session_id: sessionId,
    p_category_id: categoryId,
    p_start_date: startDate,
    p_start_time: startTime,
    p_end_time: endTime,
    p_interval_weeks: input.intervalWeeks,
    p_count: count,
  });
  if (error) throwDatabaseError(error);
  return (data ?? []).map(eventResponse);
}

export async function changeEventStatus(ownerId: string, id: string, body: unknown) {
  const status = enumField(objectBody(body).status, "status", statuses, true);
  const eventId = numericId(id);
  await requireOwned("events", eventId, ownerId);
  const { data, error } = await getSupabase()
    .from("events")
    .update({ status })
    .eq("id", eventId)
    .eq("owner_id", ownerId)
    .select("*")
    .single();
  if (error) throwDatabaseError(error);
  return eventResponse(data!);
}

// 일정 취소 = 삭제입니다. 이 일정에만 달린 기록이 있으면 DB 트리거가 EVENT_HAS_RECORDS로 막고
// throwDatabaseError가 409로 응답합니다. 세션에도 연결된 기록은 남고 일정 연결만 끊깁니다.
export async function deleteEvent(ownerId: string, id: string) {
  const eventId = numericId(id);
  await requireOwned("events", eventId, ownerId);
  const { error } = await getSupabase()
    .from("events")
    .delete()
    .eq("id", eventId)
    .eq("owner_id", ownerId);
  if (error) throwDatabaseError(error);
}

// ───────────── 공개 조회(비회원 포함) ─────────────
// SPEC 1장 [확정] "일정은 기본적으로 모두가 볼 수 있다". is_public=true인 일정만, 활성 계정의 것만 보여 줍니다.
// 비공개·없는 일정·비활성 계정의 일정은 404입니다. 공개 열만 읽고, owner_id는 주인 확인에만 쓰고 응답에 넣지 않습니다.
const publicEventColumns = "id,title,event_date,start_time,end_time,status,category_id";

async function requireActiveOwner(ownerId: string, notFoundMessage = "사용자를 찾을 수 없습니다.") {
  const { data, error } = await getSupabase()
    .from("profiles")
    .select("id")
    .eq("id", ownerId)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, notFoundMessage);
}

/** 일정에 붙은 카테고리의 이름·색만 읽습니다(같은 주인의 카테고리만). */
async function publicCategories(ownerId: string, ids: (number | null)[]) {
  const unique = [...new Set(ids.filter((id): id is number => id !== null))];
  const map = new Map<number, PublicCategory>();
  if (!unique.length) return map;
  const { data, error } = await getSupabase()
    .from("categories")
    .select("id,name,color")
    .eq("owner_id", ownerId)
    .in("id", unique);
  if (error) throwDatabaseError(error);
  for (const row of data ?? []) map.set(row.id, { name: row.name, color: row.color });
  return map;
}

export async function listPublicEvents(query: Record<string, unknown>) {
  if (query.owner === undefined) throw new HttpError(400, "'owner' is required");
  const ownerId = uuid(String(query.owner));
  const { from, to } = dateRange(query);
  await requireActiveOwner(ownerId);
  const { data, error } = await getSupabase()
    .from("events")
    .select(publicEventColumns)
    .eq("owner_id", ownerId)
    .eq("is_public", true)
    .gte("event_date", from)
    .lte("event_date", to)
    .order("event_date", { ascending: true })
    .order("start_time", { ascending: true });
  if (error) throwDatabaseError(error);
  const rows = data ?? [];
  const categories = await publicCategories(ownerId, rows.map((row) => row.category_id));
  return rows.map((row) =>
    publicEventResponse(row, row.category_id === null ? null : categories.get(row.category_id) ?? null),
  );
}

export async function getPublicEvent(id: string) {
  const { data, error } = await getSupabase()
    .from("events")
    .select(`${publicEventColumns},owner_id`)
    .eq("id", numericId(id))
    .eq("is_public", true)
    .maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "일정을 찾을 수 없습니다.");
  await requireActiveOwner(data.owner_id, "일정을 찾을 수 없습니다.");
  const categories = await publicCategories(data.owner_id, [data.category_id]);
  return publicEventResponse(
    data,
    data.category_id === null ? null : categories.get(data.category_id) ?? null,
  );
}
