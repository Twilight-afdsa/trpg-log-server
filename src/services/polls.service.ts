import { getSupabase, throwDatabaseError } from "../config/supabase";
import { eventResponse } from "../models/event.model";
import {
  pollAnswerResponse,
  pollDateSummary,
  pollMemberResponse,
  pollResponse,
} from "../models/poll.model";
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
import { assertTimes } from "./events.service";
import { requireOwned, requireOwnedRefs } from "./ownership.service";

// owner_id는 항상 인증 사용자(ownerId)에서 가져옵니다. 요청 본문의 ownerId·owner_id는 읽지 않습니다.
export async function listPolls(ownerId: string) {
  const { data, error } = await getSupabase()
    .from("polls")
    .select("*")
    .eq("owner_id", ownerId)
    .order("created_at", { ascending: false });
  if (error) throwDatabaseError(error);
  return (data ?? []).map(pollResponse);
}

/**
 * 후보 날짜(날짜별 응답 현황)·멤버·응답 목록을 읽습니다.
 * 주최자 상세(getPoll)와 공유 링크 조회(shared.service)가 함께 씁니다. 호출 전에 조율 접근 권한을 확인합니다.
 */
export async function loadPollParts(pollId: number) {
  const db = getSupabase();
  const [dates, members, answers] = await Promise.all([
    db.from("poll_dates").select("*").eq("poll_id", pollId).order("poll_date", { ascending: true }),
    db.from("poll_members").select("*").eq("poll_id", pollId).order("id", { ascending: true }),
    db.from("poll_responses").select("*").eq("poll_id", pollId),
  ]);
  for (const result of [dates, members, answers])
    if (result.error) throwDatabaseError(result.error);
  const memberRows = members.data ?? [];
  const answerRows = answers.data ?? [];
  return {
    dates: (dates.data ?? []).map((date) => pollDateSummary(date, answerRows, memberRows.length)),
    members: memberRows.map(pollMemberResponse),
    responses: answerRows.map(pollAnswerResponse),
  };
}

// 상세: 조율 + 후보 날짜(날짜별 응답 현황) + 멤버 + 응답 목록
export async function getPoll(ownerId: string, id: string) {
  const poll = await requireOwned("polls", numericId(id), ownerId);
  return { ...pollResponse(poll), ...(await loadPollParts(poll.id)) };
}

// 조율 만들기: 조율·날짜·멤버를 DB 함수 한 번(한 트랜잭션)으로 만듭니다.
export async function createPoll(ownerId: string, body: unknown) {
  const input = objectBody(body);
  const title = textField(input.title, "title", true, 200);
  const sessionId = optionalId(input.sessionId, "sessionId") ?? null;
  // 후보 날짜는 최대 93개(약 3개월). schema.sql의 create_poll도 같은 한도로 검사합니다.
  if (!Array.isArray(input.dates) || input.dates.length < 1 || input.dates.length > 93)
    throw new HttpError(400, "dates는 1~93개의 날짜 배열이어야 합니다.");
  const dates = input.dates.map((date, i) => dateField(date, `dates[${i}]`, true));
  if (new Set(dates).size !== dates.length)
    throw new HttpError(400, "후보 날짜가 중복되었습니다.");
  if (!Array.isArray(input.members) || input.members.length < 1 || input.members.length > 30)
    throw new HttpError(400, "members는 1~30명의 이름 배열이어야 합니다.");
  const members = input.members.map((name, i) => textField(name, `members[${i}]`, true, 40));
  if (new Set(members).size !== members.length)
    throw new HttpError(400, "멤버 이름이 중복되었습니다.");
  await requireOwnedRefs(ownerId, { sessionId });
  const { data, error } = await getSupabase().rpc("create_poll", {
    p_owner_id: ownerId,
    p_title: title,
    p_session_id: sessionId,
    p_dates: dates,
    p_members: members,
  });
  if (error) throwDatabaseError(error);
  return pollResponse(data![0]);
}

// 수정은 제목과 "종료(closed)"만 허용합니다. 확정(confirmed)은 confirmPoll로만 합니다.
export async function updatePoll(ownerId: string, id: string, body: unknown) {
  const input = objectBody(body);
  const update: { title?: string; status?: "closed" } = {};
  if (input.title !== undefined) update.title = textField(input.title, "title", true, 200);
  const status = enumField(input.status, "status", ["closed"] as const);
  if (status) update.status = status;
  if (!Object.keys(update).length) throw new HttpError(400, "수정할 제목 또는 status=closed를 입력하세요.");
  const pollId = numericId(id);
  const current = await requireOwned("polls", pollId, ownerId);
  if (update.status && current.status === "confirmed")
    throw new HttpError(409, "이미 확정된 일정 조율은 종료할 수 없습니다.");
  const { data, error } = await getSupabase()
    .from("polls")
    .update(update)
    .eq("id", pollId)
    .eq("owner_id", ownerId)
    .select("*")
    .single();
  if (error) throwDatabaseError(error);
  return pollResponse(data!);
}

// 삭제하면 날짜·멤버·응답도 함께 지워지고, 확정으로 만든 일정은 남되 조율 연결만 끊깁니다(schema.sql).
export async function deletePoll(ownerId: string, id: string) {
  const pollId = numericId(id);
  await requireOwned("polls", pollId, ownerId);
  const { error } = await getSupabase()
    .from("polls")
    .delete()
    .eq("id", pollId)
    .eq("owner_id", ownerId);
  if (error) throwDatabaseError(error);
}

// 확정: 고른 날짜마다 일정을 만들고 조율을 confirmed로 바꿉니다(DB 함수 한 번 = 한 트랜잭션).
// 열려 있지 않은 조율이면 DB가 POLL_NOT_OPEN을 내고 409로 응답합니다.
export async function confirmPoll(ownerId: string, id: string, body: unknown) {
  const input = objectBody(body);
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 60)
    throw new HttpError(400, "items는 1~60개의 배열이어야 합니다.");
  const items = input.items.map((value, i) => {
    const item = objectBody(value);
    const pollDateId = optionalId(item.pollDateId, `items[${i}].pollDateId`);
    if (pollDateId == null) throw new HttpError(400, `'items[${i}].pollDateId' is required`);
    const startTime = timeField(item.startTime, `items[${i}].startTime`, true);
    const endTime = timeField(item.endTime, `items[${i}].endTime`) ?? null;
    assertTimes(startTime, endTime);
    return { poll_date_id: pollDateId, start_time: startTime, end_time: endTime };
  });
  const pollId = numericId(id);
  await requireOwned("polls", pollId, ownerId);
  const { data, error } = await getSupabase().rpc("confirm_poll", {
    p_poll_id: pollId,
    p_owner_id: ownerId,
    p_items: items,
  });
  if (error) throwDatabaseError(error);
  return (data ?? []).map(eventResponse);
}
