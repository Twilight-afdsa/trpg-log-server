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
const member = (userId: string | null = null) => ({ id: 1, poll_id: 7, name: "A", user_id: userId, created_at: "" });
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
    ok([member(memberUserId), { ...member(), id: 2, name: "B" }]),
    ok([
      { member_id: 1, poll_date_id: 3, answer: "yes" },
      { member_id: 2, poll_date_id: 3, answer: "yes" },
    ]),
  ];
  const result = await shared.getSharedPoll(token.toUpperCase());
  expect(opsOf(0, "eq")).toEqual([["share_token", token]]);
  expect(result).toMatchObject({ title: "1월 조율", status: "open", allYesDates: ["2027-01-02"] });
  expect(result.members).toEqual([{ id: 1, name: "A", claimed: true }, { id: 2, name: "B", claimed: false }]);
  expect(Object.keys(result).sort()).toEqual(["allYesDates", "dates", "members", "responses", "status", "title"]);
  const json = JSON.stringify(result);
  for (const secret of [ownerId, memberUserId, token, "owner", "share", "sessionId", "userId", "email"])
    expect(json).not.toContain(secret);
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
  expect(result).toEqual({ memberId: 1, answers: [{ pollDateId: 3, answer: "yes" }, { pollDateId: 4, answer: "maybe" }] });
});

test("다른 조율의 날짜가 섞이면 400이고 저장하지 않는다", async () => {
  mock.state.results = [ok(pollRow()), ok(member()), ok([{ id: 3 }])];
  await expect(shared.respondToPoll(token, body)).rejects.toMatchObject({ statusCode: 400 });
  expect(mock.state.calls).toHaveLength(3);
});

test.each([
  ["memberId 없음", { answers: body.answers }],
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
