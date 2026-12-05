import type {
  PollDateRow,
  PollMemberRow,
  PollResponseRow,
  PollRow,
} from "../types/database.types";

// DB 행(snake_case)을 API 응답(camelCase)으로 바꿉니다. owner_id는 본인 데이터라 응답에 넣지 않습니다.
export function pollResponse(row: PollRow) {
  return {
    id: row.id,
    title: row.title,
    sessionId: row.session_id,
    status: row.status,
    shareToken: row.share_token,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// 멤버의 회원 계정 ID(user_id)는 내보내지 않고, 회원이 편입했는지만 알려 줍니다. memo는 참여자가 남긴 메모(없으면 null)입니다.
export function pollMemberResponse(row: PollMemberRow) {
  return { id: row.id, name: row.name, claimed: row.user_id !== null, memo: row.memo ?? null };
}

export function pollAnswerResponse(row: PollResponseRow) {
  return { memberId: row.member_id, pollDateId: row.poll_date_id, answer: row.answer };
}

/**
 * 날짜별 응답 현황입니다. allYes는 모든 멤버가 "가능(yes)"이라고 답한 날입니다.
 * 응답하지 않은 멤버는 noAnswer로 셉니다.
 */
export function pollDateSummary(
  date: PollDateRow,
  answers: PollResponseRow[],
  memberCount: number,
) {
  const mine = answers.filter((answer) => answer.poll_date_id === date.id);
  const count = (value: PollResponseRow["answer"]) =>
    mine.filter((answer) => answer.answer === value).length;
  const yes = count("yes");
  return {
    id: date.id,
    date: date.poll_date,
    yes,
    maybe: count("maybe"),
    no: count("no"),
    noAnswer: memberCount - mine.length,
    allYes: memberCount > 0 && yes === memberCount,
  };
}
