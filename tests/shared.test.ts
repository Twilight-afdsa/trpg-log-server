jest.mock("../src/config/supabase", () => ({
  ...jest.requireActual("../src/config/supabase"),
  getSupabase: jest.fn(),
}));
import { getSupabase } from "../src/config/supabase";
import * as shared from "../src/services/shared.service";
import type { AppUser } from "../src/types/auth.types";
import { createSupabaseMock, ok } from "./helpers/supabase-mock";

const ownerId = "11111111-1111-4111-8111-111111111111";
const memberUserId = "22222222-2222-4222-8222-222222222222";
const token = "0e0c8a5b-1c1d-4e7f-9a0b-123456789abc";
const mock = createSupabaseMock();
const { opsOf } = mock;
const user = (id: string) => ({ id } as AppUser);
const pollRow = (status = "open") => ({
  id: 7, owner_id: ownerId, session_id: 3, title: "1월 조율", status, share_token: token,
  created_at: "", updated_at: "",
});
const member = (userId: string | null = null, memo: string | null = null) =>
  ({ id: 1, poll_id: 7, name: "A", user_id: userId, memo, created_at: "" });
const body = { memberId: 1, answers: [{ pollDateId: 3, answer: "yes" }, { pollDateId: 4, answer: "maybe" }] };
beforeEach(() => {
  mock.reset();
  jest
    .mocked(getSupabase)
    .mockReturnValue(mock.client as unknown as ReturnType<typeof getSupabase>);
});

test.each(["abc", "", "../polls", "1", undefined])(
  "형식이 틀린 token(%p)은 DB 호출 없이 404다",
  async (bad) => {
    for (const run of [
      () => shared.getSharedPoll(bad),
      () => shared.respondToPoll(bad, body),
      () => shared.claimMember(bad, { memberId: 1 }, user(memberUserId)),
    ])
      await expect(run()).rejects.toMatchObject({ statusCode: 404 });
    expect(mock.state.calls).toHaveLength(0);
  },
);

test("공유 조회 응답에는 owner_id·조율 id·세션 id·token·회원 ID 같은 내부값이 없다", async () => {
  mock.state.results = [
    ok(pollRow()),
    ok([{ id: 3, poll_id: 7, poll_date: "2027-01-02" }, { id: 4, poll_id: 7, poll_date: "2027-01-09" }]),
    ok([member(memberUserId, "주말만 가능"), { ...member(), id: 2, name: "B" }]),
    ok([
      { member_id: 1, poll_date_id: 3, answer: "yes" },
      { member_id: 2, poll_date_id: 3, answer: "yes" },
    ]),
  ];
  const result = await shared.getSharedPoll(token.toUpperCase());
  expect(opsOf(0, "eq")).toEqual([["share_token", token]]);
  expect(result).toMatchObject({ title: "1월 조율", status: "open", allYesDates: ["2027-01-02"] });
  expect(result.members).toEqual([
    { id: 1, name: "A", claimed: true, memo: "주말만 가능" },
    { id: 2, name: "B", claimed: false, memo: null },
  ]);
  expect(Object.keys(result).sort()).toEqual(["allYesDates", "confirmedDates", "dates", "members", "responses", "status", "title"]);
  // 확정 전에는 일정 테이블을 읽지 않고 빈 배열입니다.
  expect(result.confirmedDates).toEqual([]);
  expect(mock.state.calls.map((c) => c.table)).not.toContain("events");
  const json = JSON.stringify(result);
  for (const secret of [ownerId, memberUserId, token, "owner", "share", "sessionId", "userId", "email"])
    expect(json).not.toContain(secret);
});

test("확정된 조율은 그 조율 일정(poll_id·owner_id 기준)의 날짜·시각만 confirmedDates로 준다", async () => {
  mock.state.results = [
    ok(pollRow("confirmed")),
    ok([{ id: 3, poll_id: 7, poll_date: "2027-01-02" }]),
    ok([member()]),
    ok([]),
    // 일정 테이블에서는 날짜·시각 열만 읽습니다(아래 select 검사). 다른 열이 와도 응답에 넣지 않는지 함께 봅니다.
    ok([
      { event_date: "2027-01-02", start_time: "20:00:00", end_time: "23:00:00", title: "방장 일정 제목", category_id: 5, session_id: 3 },
      { event_date: "2027-01-09", start_time: "19:30:00", end_time: null },
    ]),
  ];
  const result = await shared.getSharedPoll(token);
  const eventsCall = mock.state.calls.findIndex((c) => c.table === "events");
  expect(opsOf(eventsCall, "select")).toEqual([["event_date,start_time,end_time"]]);
  // 이 조율의 일정만(poll_id), 조율 주인 것만(owner_id): 다른 조율·다른 사람 일정이 섞이지 않습니다.
  expect(opsOf(eventsCall, "eq")).toEqual([["poll_id", 7], ["owner_id", ownerId]]);
  expect(result.confirmedDates).toEqual([
    { date: "2027-01-02", startTime: "20:00", endTime: "23:00" },
    { date: "2027-01-09", startTime: "19:30", endTime: null },
  ]);
  const json = JSON.stringify(result);
  for (const secret of ["방장 일정 제목", "category", "session", ownerId, "memo\":\"", "title\":\"방장"])
    expect(json).not.toContain(secret);
  expect(result.title).toBe("1월 조율");
});

test("확정됐지만 만든 일정이 없으면(모두 삭제 등) confirmedDates는 빈 배열이다", async () => {
  mock.state.results = [ok(pollRow("confirmed")), ok([]), ok([]), ok([]), ok([])];
  expect((await shared.getSharedPoll(token)).confirmedDates).toEqual([]);
});

test("없는 token은 404다", async () => {
  mock.state.results = [ok(null)];
  await expect(shared.getSharedPoll(token)).rejects.toMatchObject({ statusCode: 404 });
});

test.each(["closed", "confirmed"])("%s 조율에 응답하면 409이고 저장하지 않는다", async (status) => {
  mock.state.results = [ok(pollRow(status))];
  await expect(shared.respondToPoll(token, body)).rejects.toMatchObject({ statusCode: 409 });
  expect(mock.state.calls).toHaveLength(1);
});

test("회원이 편입한 멤버는 비회원·다른 회원이 응답하면 403이고 저장하지 않는다", async () => {
  for (const actor of [undefined, user(ownerId)]) {
    mock.reset();
    mock.state.results = [ok(pollRow()), ok(member(memberUserId))];
    await expect(shared.respondToPoll(token, body, actor)).rejects.toMatchObject({ statusCode: 403 });
    expect(mock.state.calls).toHaveLength(2);
  }
});

test("응답은 이 조율의 날짜인지 확인한 뒤 upsert 한 문장으로 저장한다", async () => {
  mock.state.results = [
    ok(pollRow()),
    ok(member(memberUserId)),
    ok([{ id: 3 }, { id: 4 }]),
    ok([{ poll_date_id: 3, answer: "yes" }, { poll_date_id: 4, answer: "maybe" }]),
  ];
  const result = await shared.respondToPoll(token, body, user(memberUserId));
  expect(opsOf(2, "eq")).toEqual([["poll_id", 7]]);
  expect(opsOf(2, "in")).toEqual([["id", [3, 4]]]);
  expect(opsOf(3, "upsert")[0]).toEqual([
    [
      { poll_id: 7, member_id: 1, poll_date_id: 3, answer: "yes" },
      { poll_id: 7, member_id: 1, poll_date_id: 4, answer: "maybe" },
    ],
    { onConflict: "member_id,poll_date_id" },
  ]);
  expect(result).toEqual({ memberId: 1, memo: null, answers: [{ pollDateId: 3, answer: "yes" }, { pollDateId: 4, answer: "maybe" }] });
  // memo를 보내지 않았으므로 poll_members는 바꾸지 않는다(기존 요청과 같은 호출 4번)
  expect(mock.state.calls).toHaveLength(4);
});

const savedRows = ok([{ poll_date_id: 3, answer: "yes" }, { poll_date_id: 4, answer: "maybe" }]);

test("memo를 보내면 공백을 지우고 이 조율의 해당 참여자 memo에 저장한다", async () => {
  mock.state.results = [ok(pollRow()), ok(member()), ok([{ id: 3 }, { id: 4 }]), savedRows, ok(null)];
  const result = await shared.respondToPoll(token, { ...body, memo: "  평일 저녁은 어려워요  " });
  expect(mock.state.calls[4].table).toBe("poll_members");
  expect(opsOf(4, "update")).toEqual([[{ memo: "평일 저녁은 어려워요" }]]);
  expect(opsOf(4, "eq")).toEqual([["id", 1], ["poll_id", 7]]);
  expect(result.memo).toBe("평일 저녁은 어려워요");
});

test("memo를 빈 문자열로 보내면 null로 비운다", async () => {
  mock.state.results = [ok(pollRow()), ok(member(null, "예전 메모")), ok([{ id: 3 }, { id: 4 }]), savedRows, ok(null)];
  const result = await shared.respondToPoll(token, { ...body, memo: "   " });
  expect(opsOf(4, "update")).toEqual([[{ memo: null }]]);
  expect(result.memo).toBeNull();
});

test("memo를 보내지 않으면 기존 memo를 그대로 두고 돌려준다", async () => {
  mock.state.results = [ok(pollRow()), ok(member(null, "예전 메모")), ok([{ id: 3 }, { id: 4 }]), savedRows];
  const result = await shared.respondToPoll(token, body);
  expect(mock.state.calls.some((call, i) => call.table === "poll_members" && opsOf(i, "update").length > 0)).toBe(false);
  expect(result.memo).toBe("예전 메모");
});

test("memo 500자는 저장하고 501자는 DB 호출 없이 400이다", async () => {
  mock.state.results = [ok(pollRow()), ok(member()), ok([{ id: 3 }, { id: 4 }]), savedRows, ok(null)];
  await expect(shared.respondToPoll(token, { ...body, memo: "가".repeat(500) })).resolves.toMatchObject({ memo: "가".repeat(500) });
  mock.reset();
  for (const memo of ["가".repeat(501), 123, null])
    await expect(shared.respondToPoll(token, { ...body, memo })).rejects.toMatchObject({ statusCode: 400 });
  expect(mock.state.calls).toHaveLength(0);
});

test("다른 조율의 날짜가 섞이면 400이고 저장하지 않는다", async () => {
  mock.state.results = [ok(pollRow()), ok(member()), ok([{ id: 3 }])];
  await expect(shared.respondToPoll(token, body)).rejects.toMatchObject({ statusCode: 400 });
  expect(mock.state.calls).toHaveLength(3);
});

// pollDateId가 1..count인 응답 count개
const manyAnswers = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ pollDateId: i + 1, answer: "yes" }));

test("응답 93개(후보 날짜 최대)는 한 번에 저장한다", async () => {
  const dateRows = manyAnswers(93).map((item) => ({ id: item.pollDateId }));
  const saved = manyAnswers(93).map((item) => ({ poll_id: 7, member_id: 1, poll_date_id: item.pollDateId, answer: "yes" }));
  mock.state.results = [ok(pollRow()), ok(member()), ok(dateRows), ok(saved)];
  const result = await shared.respondToPoll(token, { memberId: 1, answers: manyAnswers(93) });
  expect(result.answers).toHaveLength(93);
});

test.each([
  ["memberId 없음", { answers: body.answers }],
  ["answers 94개", { memberId: 1, answers: manyAnswers(94) }],
  ["answers 0개", { memberId: 1, answers: [] }],
  ["잘못된 answer", { memberId: 1, answers: [{ pollDateId: 3, answer: "ok" }] }],
  ["중복 날짜", { memberId: 1, answers: [{ pollDateId: 3, answer: "yes" }, { pollDateId: 3, answer: "no" }] }],
])("응답 입력 오류(%s)는 DB 호출 없이 400이다", async (_name, input) => {
  await expect(shared.respondToPoll(token, input)).rejects.toMatchObject({ statusCode: 400 });
  expect(mock.state.calls).toHaveLength(0);
});

test("claim은 user_id가 비어 있을 때만 내 계정을 연결한다", async () => {
  mock.state.results = [ok(pollRow()), ok(member()), ok(null), ok({ ...member(memberUserId) })];
  const result = await shared.claimMember(token, { memberId: 1 }, user(memberUserId));
  expect(opsOf(3, "update")[0][0]).toEqual({ user_id: memberUserId });
  expect(opsOf(3, "is")).toEqual([["user_id", null]]);
  expect(result).toEqual({ id: 1, name: "A", claimed: true });
});

test("이미 다른 회원이 연결한 멤버를 claim하면 409다", async () => {
  mock.state.results = [ok(pollRow()), ok(member(ownerId))];
  await expect(shared.claimMember(token, { memberId: 1 }, user(memberUserId))).rejects.toMatchObject({ statusCode: 409 });
  expect(mock.state.calls).toHaveLength(2);
});

test("이 조율의 다른 멤버에 이미 편입돼 있으면 409다", async () => {
  mock.state.results = [ok(pollRow()), ok(member()), ok({ id: 2 })];
  await expect(shared.claimMember(token, { memberId: 1 }, user(memberUserId))).rejects.toMatchObject({ statusCode: 409 });
  expect(mock.state.calls).toHaveLength(3);
});

test("동시에 다른 사람이 먼저 연결해 update된 행이 없으면 409다", async () => {
  mock.state.results = [ok(pollRow()), ok(member()), ok(null), ok(null)];
  await expect(shared.claimMember(token, { memberId: 1 }, user(memberUserId))).rejects.toMatchObject({ statusCode: 409 });
});
