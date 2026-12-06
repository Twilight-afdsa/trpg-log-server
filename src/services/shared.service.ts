import { getSupabase, throwDatabaseError } from "../config/supabase";
import type { AppUser } from "../types/auth.types";
import HttpError from "../utils/httpError";
import { enumField, objectBody, optionalId, tokenField } from "../utils/input";
import { loadPollParts } from "./polls.service";

// 공유 링크(share_token)로 여는 조율입니다. 로그인하지 않은 사람도 씁니다.
// 응답에는 owner_id·조율 id·세션 id·share_token·멤버의 회원 ID 같은 내부값을 넣지 않습니다.

async function findPollByToken(tokenValue: unknown) {
  const token = tokenField(tokenValue); // 형식이 틀리면 DB 조회 없이 404
  const { data, error } = await getSupabase()
    .from("polls")
    .select("*")
    .eq("share_token", token)
    .maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "링크를 찾을 수 없습니다.");
  return data;
}

async function findMember(pollId: number, memberId: number) {
  const { data, error } = await getSupabase()
    .from("poll_members")
    .select("*")
    .eq("id", memberId)
    .eq("poll_id", pollId)
    .maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "멤버를 찾을 수 없습니다.");
  return data;
}

function requiredId(value: unknown, field: string) {
  const id = optionalId(value, field);
  if (id == null) throw new HttpError(400, `'${field}' is required`);
  return id;
}

/**
 * 확정된 조율이 만든 일정의 날짜·시각만 돌려줍니다(confirm_poll이 events.poll_id를 채움). 확정 전이면 조회하지 않고 [].
 * 날짜·시작·종료 열만 읽으므로 제목·카테고리·세션·공개 여부 같은 방장의 일정 정보는 응답에 들어가지 않습니다.
 * owner_id도 조율 주인으로 한 번 더 걸러 다른 사람의 일정이 섞이지 않게 합니다.
 */
async function loadConfirmedDates(poll: { id: number; owner_id: string; status: string }) {
  if (poll.status !== "confirmed") return [];
  const { data, error } = await getSupabase()
    .from("events")
    .select("event_date,start_time,end_time")
    .eq("poll_id", poll.id)
    .eq("owner_id", poll.owner_id)
    .order("event_date", { ascending: true })
    .order("start_time", { ascending: true });
  if (error) throwDatabaseError(error);
  // DB time('HH:MM:SS')을 일정 API와 같은 'HH:MM'으로 맞춥니다.
  return (data ?? []).map((row) => ({
    date: row.event_date,
    startTime: row.start_time.slice(0, 5),
    endTime: row.end_time === null ? null : row.end_time.slice(0, 5),
  }));
}

export async function getSharedPoll(token: unknown) {
  const poll = await findPollByToken(token);
  const parts = await loadPollParts(poll.id);
  return {
    title: poll.title,
    status: poll.status,
    ...parts,
    allYesDates: parts.dates.filter((date) => date.allYes).map((date) => date.date),
    confirmedDates: await loadConfirmedDates(poll),
  };
}

const answers = ["yes", "no", "maybe"] as const;

/** 선택 항목 memo: 보내지 않으면 undefined(변경 안 함), 빈 문자열이면 null(비움), 그 외 앞뒤 공백 제거 후 500자 이하. */
function memoField(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim().length > 500)
    throw new HttpError(400, "memo는 500자 이하의 문자열이어야 합니다.");
  return value.trim() || null;
}

/**
 * 비회원도 멤버 이름을 골라 날짜별 가능 여부를 저장합니다(A안: 같은 브라우저에서 본인 응답 수정용).
 * 회원이 편입한 멤버는 그 회원이 로그인했을 때만 바꿀 수 있습니다.
 */
export async function respondToPoll(token: unknown, body: unknown, user?: AppUser) {
  const input = objectBody(body);
  const memberId = requiredId(input.memberId, "memberId");
  // 후보 날짜 한도(93개)와 같게, 한 번에 모든 날짜에 응답할 수 있게 합니다.
  if (!Array.isArray(input.answers) || input.answers.length < 1 || input.answers.length > 93)
    throw new HttpError(400, "answers는 1~93개의 배열이어야 합니다.");
  const items = input.answers.map((value, i) => {
    const item = objectBody(value);
    return {
      pollDateId: requiredId(item.pollDateId, `answers[${i}].pollDateId`),
      answer: enumField(item.answer, `answers[${i}].answer`, answers, true),
    };
  });
  if (new Set(items.map((item) => item.pollDateId)).size !== items.length)
    throw new HttpError(400, "같은 날짜에 대한 응답이 중복되었습니다.");
  const memo = memoField(input.memo);

  const poll = await findPollByToken(token);
  if (poll.status !== "open")
    throw new HttpError(409, "진행 중인 일정 조율에만 응답할 수 있습니다.");
  const member = await findMember(poll.id, memberId);
  if (member.user_id && member.user_id !== user?.id)
    throw new HttpError(403, "회원이 연결한 멤버는 그 회원으로 로그인해야 응답할 수 있습니다.");
  const { data: dates, error: dateError } = await getSupabase()
    .from("poll_dates")
    .select("id")
    .eq("poll_id", poll.id)
    .in("id", items.map((item) => item.pollDateId));
  if (dateError) throwDatabaseError(dateError);
  if ((dates ?? []).length !== items.length)
    throw new HttpError(400, "이 일정 조율의 후보 날짜가 아닌 값이 있습니다.");

  // upsert 한 문장: 같은 (멤버, 날짜) 응답이 있으면 바꾸고 없으면 추가합니다.
  const { data, error } = await getSupabase()
    .from("poll_responses")
    .upsert(
      items.map((item) => ({
        poll_id: poll.id,
        member_id: member.id,
        poll_date_id: item.pollDateId,
        answer: item.answer,
      })),
      { onConflict: "member_id,poll_date_id" },
    )
    .select("*");
  if (error) throwDatabaseError(error);
  // memo를 보낸 경우에만 바꿉니다(빈 문자열이면 비움). 보내지 않으면 기존 메모를 그대로 둡니다.
  if (memo !== undefined) {
    const { error: memoError } = await getSupabase()
      .from("poll_members")
      .update({ memo })
      .eq("id", member.id)
      .eq("poll_id", poll.id);
    if (memoError) throwDatabaseError(memoError);
  }
  return {
    memberId: member.id,
    memo: memo === undefined ? member.memo ?? null : memo,
    answers: (data ?? []).map((row) => ({ pollDateId: row.poll_date_id, answer: row.answer })),
  };
}

/** 로그인한 회원이 비어 있는 멤버에 자기 계정을 연결합니다(이미 내 멤버면 그대로 돌려줌). */
export async function claimMember(token: unknown, body: unknown, user: AppUser) {
  const memberId = requiredId(objectBody(body).memberId, "memberId");
  const poll = await findPollByToken(token);
  const member = await findMember(poll.id, memberId);
  if (member.user_id === user.id) return { id: member.id, name: member.name, claimed: true };
  if (member.user_id) throw new HttpError(409, "이미 다른 회원이 연결한 멤버입니다.");
  const { data: mine, error: mineError } = await getSupabase()
    .from("poll_members")
    .select("id")
    .eq("poll_id", poll.id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (mineError) throwDatabaseError(mineError);
  if (mine) throw new HttpError(409, "이 일정 조율의 다른 멤버에 이미 연결되어 있습니다.");
  // user_id가 비어 있을 때만 바꿔서, 동시에 다른 사람이 먼저 연결한 경우를 막습니다.
  const { data, error } = await getSupabase()
    .from("poll_members")
    .update({ user_id: user.id })
    .eq("id", member.id)
    .eq("poll_id", poll.id)
    .is("user_id", null)
    .select("*")
    .maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(409, "이미 다른 회원이 연결한 멤버입니다.");
  return { id: data.id, name: data.name, claimed: true };
}
