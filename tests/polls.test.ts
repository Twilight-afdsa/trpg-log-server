jest.mock("../src/config/supabase", () => ({
  ...jest.requireActual("../src/config/supabase"),
  getSupabase: jest.fn(),
}));
import { getSupabase } from "../src/config/supabase";
import * as polls from "../src/services/polls.service";
import { createSupabaseMock, ok } from "./helpers/supabase-mock";

const ownerId = "11111111-1111-4111-8111-111111111111";
const mock = createSupabaseMock();
const { opsOf } = mock;
const pollRow = (status = "open") => ({
  id: 7, owner_id: ownerId, session_id: null, title: "1월 조율", status,
  share_token: "0e0c8a5b-1c1d-4e7f-9a0b-123456789abc", created_at: "", updated_at: "",
});
beforeEach(() => {
  mock.reset();
  jest
    .mocked(getSupabase)
    .mockReturnValue(mock.client as unknown as ReturnType<typeof getSupabase>);
});

test("조율 만들기는 인증 사용자로 create_poll을 호출하고 조율을 돌려준다", async () => {
  mock.state.results = [ok({ id: 1 }), ok([pollRow()])];
  const result = await polls.createPoll(ownerId, {
    title: "1월 조율", sessionId: 1, dates: ["2027-01-09", "2027-01-02"], members: [" A ", "B"], owner_id: "forged",
  });
  expect(mock.state.calls.map((c) => c.table)).toEqual(["sessions", "rpc:create_poll"]);
  expect(opsOf(1, "rpc")[0][0]).toEqual({
    p_owner_id: ownerId, p_title: "1월 조율", p_session_id: 1,
    p_dates: ["2027-01-09", "2027-01-02"], p_members: ["A", "B"],
  });
  expect(result).toMatchObject({ id: 7, status: "open", shareToken: expect.any(String) });
});

test("조율 확정은 인증 사용자로 confirm_poll을 호출하고 만들어진 일정 배열을 돌려준다", async () => {
  const event = {
    id: 1, owner_id: ownerId, session_id: null, category_id: null, poll_id: 7, title: "1월 조율",
    event_date: "2027-01-02", start_time: "20:00:00", end_time: null, status: "planned",
    series_id: "s", created_at: "", updated_at: "",
  };
  mock.state.results = [ok(pollRow()), ok([event])];
  const result = await polls.confirmPoll(ownerId, "7", {
    items: [{ pollDateId: 3, startTime: "20:00" }], owner_id: "forged",
  });
  expect(opsOf(1, "rpc")[0][0]).toEqual({
    p_poll_id: 7, p_owner_id: ownerId, p_items: [{ poll_date_id: 3, start_time: "20:00", end_time: null }],
  });
  expect(result).toEqual([expect.objectContaining({ id: 1, pollId: 7, startTime: "20:00" })]);
});

test("열려 있지 않은 조율의 확정(POLL_NOT_OPEN)은 409다", async () => {
  mock.state.results = [ok(pollRow("closed")), { data: null, error: { code: "P0001", message: "POLL_NOT_OPEN" } }];
  await expect(
    polls.confirmPoll(ownerId, "7", { items: [{ pollDateId: 3, startTime: "20:00" }] }),
  ).rejects.toMatchObject({ statusCode: 409 });
});

test("확정된 조율을 종료(closed)하려 하면 409이고 update하지 않는다", async () => {
  mock.state.results = [ok(pollRow("confirmed"))];
  await expect(polls.updatePoll(ownerId, "7", { status: "closed" })).rejects.toMatchObject({ statusCode: 409 });
  expect(mock.state.calls).toHaveLength(1);
});

test("수정은 제목과 status=closed만 owner_id 조건과 함께 바꾼다", async () => {
  mock.state.results = [ok(pollRow()), ok(pollRow("closed"))];
  await polls.updatePoll(ownerId, "7", { title: "새 제목", status: "closed", owner_id: "forged" });
  expect(opsOf(1, "update")[0][0]).toEqual({ title: "새 제목", status: "closed" });
  expect(opsOf(1, "eq")).toEqual([["id", 7], ["owner_id", ownerId]]);
});

test("상세는 날짜별 응답 현황·멤버·응답을 함께 돌려준다", async () => {
  mock.state.results = [
    ok(pollRow()),
    ok([{ id: 3, poll_id: 7, poll_date: "2027-01-02" }, { id: 4, poll_id: 7, poll_date: "2027-01-09" }]),
    ok([{ id: 1, poll_id: 7, name: "A", user_id: null, memo: null }, { id: 2, poll_id: 7, name: "B", user_id: "u", memo: "늦게 합류" }]),
    ok([
      { member_id: 1, poll_date_id: 3, answer: "yes" },
      { member_id: 2, poll_date_id: 3, answer: "yes" },
      { member_id: 1, poll_date_id: 4, answer: "maybe" },
    ]),
  ];
  const result = await polls.getPoll(ownerId, "7");
  expect(result.dates).toEqual([
    { id: 3, date: "2027-01-02", yes: 2, maybe: 0, no: 0, noAnswer: 0, allYes: true },
    { id: 4, date: "2027-01-09", yes: 0, maybe: 1, no: 0, noAnswer: 1, allYes: false },
  ]);
  expect(result.members).toEqual([
    { id: 1, name: "A", claimed: false, memo: null },
    { id: 2, name: "B", claimed: true, memo: "늦게 합류" },
  ]);
  expect(result.members[1]).not.toHaveProperty("userId");
  expect(result.responses).toHaveLength(3);
});

test.each([
  ["상세", () => polls.getPoll(ownerId, "7")],
  ["수정", () => polls.updatePoll(ownerId, "7", { title: "t" })],
  ["삭제", () => polls.deletePoll(ownerId, "7")],
  ["확정", () => polls.confirmPoll(ownerId, "7", { items: [{ pollDateId: 3, startTime: "20:00" }] })],
])("남의 조율(%s)은 404이고 다음 쿼리·RPC를 보내지 않는다", async (_name, run) => {
  mock.state.results = [ok(null)];
  await expect(run()).rejects.toMatchObject({ statusCode: 404, message: "일정 조율을 찾을 수 없습니다." });
  expect(mock.state.calls).toHaveLength(1);
  expect(opsOf(0, "eq")).toEqual([["id", 7], ["owner_id", ownerId]]);
});

test("남의 세션으로 조율을 만들면 404이고 RPC를 호출하지 않는다", async () => {
  mock.state.results = [ok(null)];
  await expect(
    polls.createPoll(ownerId, { title: "t", sessionId: 9, dates: ["2027-01-02"], members: ["A"] }),
  ).rejects.toMatchObject({ statusCode: 404 });
  expect(mock.state.calls.map((c) => c.table)).toEqual(["sessions"]);
});

const base = { title: "t", dates: ["2027-01-02"], members: ["A"] };
// 2027-01-01부터 하루씩 다른 날짜 count개
const days = (count: number) =>
  Array.from({ length: count }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));

test("후보 날짜 93개(최대)는 통과해 create_poll을 호출한다", async () => {
  mock.state.results = [ok([pollRow()])];
  await polls.createPoll(ownerId, { ...base, dates: days(93) });
  expect(mock.state.calls.map((c) => c.table)).toEqual(["rpc:create_poll"]);
  expect((opsOf(0, "rpc")[0][0] as { p_dates: string[] }).p_dates).toHaveLength(93);
});

test.each([
  ["날짜 0개", () => polls.createPoll(ownerId, { ...base, dates: [] })],
  ["날짜 94개", () => polls.createPoll(ownerId, { ...base, dates: days(94) })],
  ["없는 날짜", () => polls.createPoll(ownerId, { ...base, dates: ["2027-02-30"] })],
  ["중복 날짜", () => polls.createPoll(ownerId, { ...base, dates: ["2027-01-02", "2027-01-02"] })],
  ["멤버 0명", () => polls.createPoll(ownerId, { ...base, members: [] })],
  ["멤버 31명", () => polls.createPoll(ownerId, { ...base, members: Array.from({ length: 31 }, (_, i) => `M${i}`) })],
  ["빈 이름", () => polls.createPoll(ownerId, { ...base, members: [" "] })],
  ["41자 이름", () => polls.createPoll(ownerId, { ...base, members: ["가".repeat(41)] })],
  ["공백만 다른 중복 이름", () => polls.createPoll(ownerId, { ...base, members: ["A", " A"] })],
  ["제목 없음", () => polls.createPoll(ownerId, { ...base, title: undefined })],
  ["수정: 값 없음", () => polls.updatePoll(ownerId, "7", {})],
  ["수정: status=confirmed", () => polls.updatePoll(ownerId, "7", { status: "confirmed" })],
  ["수정: status=open", () => polls.updatePoll(ownerId, "7", { status: "open" })],
  ["확정: items 없음", () => polls.confirmPoll(ownerId, "7", {})],
  ["확정: items 0개", () => polls.confirmPoll(ownerId, "7", { items: [] })],
  ["확정: pollDateId 없음", () => polls.confirmPoll(ownerId, "7", { items: [{ startTime: "20:00" }] })],
  ["확정: 시각 형식", () => polls.confirmPoll(ownerId, "7", { items: [{ pollDateId: 3, startTime: "8pm" }] })],
  ["확정: 시작=종료", () => polls.confirmPoll(ownerId, "7", { items: [{ pollDateId: 3, startTime: "20:00", endTime: "20:00" }] })],
  ["잘못된 ID", () => polls.getPoll(ownerId, "abc")],
])("범위 밖 입력(%s)은 DB 호출 없이 400이다", async (_name, run) => {
  await expect(run()).rejects.toMatchObject({ statusCode: 400 });
  expect(mock.state.calls).toHaveLength(0);
});
