import { getSupabase, throwDatabaseError } from "../config/supabase";
import { eventResponse } from "../models/event.model";
import type { EventInsert } from "../types/database.types";
import HttpError from "../utils/httpError";
import {
  dateField,
  enumField,
  numericId,
  objectBody,
  optionalId,
  textField,
  timeField,
} from "../utils/input";
import { searchFilter } from "../utils/search";
import { requireOwned, requireOwnedRefs } from "./ownership.service";

const statuses = ["planned", "in_progress", "done"] as const;
// 한 번에 조회할 수 있는 기간: from부터 to까지 최대 92일(약 3개월)
const MAX_RANGE_DAYS = 92;

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

// 종료 시각이 시작 시각과 같으면 길이가 0인 일정이라 DB(CHECK)도 거절합니다. DB 호출 전에 400으로 막습니다.
// 종료가 시작보다 이른 경우는 다음 날 종료(자정을 넘기는 일정)라서 막지 않습니다.
function assertTimes(startTime: string, endTime: string | null) {
  if (endTime !== null && endTime === startTime)
    throw new HttpError(400, "종료 시각은 시작 시각과 달라야 합니다.");
}

// owner_id는 항상 인증 사용자(ownerId)에서 가져옵니다. 요청 본문의 ownerId·owner_id는 읽지 않습니다.
export async function listEvents(ownerId: string, query: Record<string, unknown>) {
  const from = dateField(query.from, "from", true);
  const to = dateField(query.to, "to", true);
  const range = dayNumber(to) - dayNumber(from);
  if (range < 0) throw new HttpError(400, "'to'는 'from'과 같거나 이후여야 합니다.");
  if (range > MAX_RANGE_DAYS)
    throw new HttpError(400, `한 번에 ${MAX_RANGE_DAYS}일(약 3개월)까지만 조회할 수 있습니다.`);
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

// 이 일정 하나만 수정합니다. 반복·일괄 묶음(scope) 수정과 상태 변경은 따로 다룹니다.
export async function updateEvent(ownerId: string, id: string, body: unknown) {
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
  return eventResponse(data!);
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
