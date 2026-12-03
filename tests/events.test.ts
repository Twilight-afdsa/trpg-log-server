jest.mock("../src/config/supabase", () => ({
  ...jest.requireActual("../src/config/supabase"),
  getSupabase: jest.fn(),
}));
import { getSupabase } from "../src/config/supabase";
import * as events from "../src/services/events.service";
import * as sessions from "../src/services/sessions.service";
import { createSupabaseMock, ok } from "./helpers/supabase-mock";

const ownerId = "11111111-1111-4111-8111-111111111111";
const mock = createSupabaseMock();
const { opsOf, namesOf } = mock;
const eventRow = (patch: Record<string, unknown> = {}) => ({
  id: 5,
  owner_id: ownerId,
  session_id: null,
  category_id: null,
  poll_id: null,
  title: "1회차",
  event_date: "2026-12-05",
  start_time: "21:00:00",
  end_time: "02:00:00",
  status: "planned",
  series_id: null,
  is_public: true,
  created_at: "",
  updated_at: "",
  ...patch,
});
beforeEach(() => {
  mock.reset();
  jest
    .mocked(getSupabase)
    .mockReturnValue(mock.client as unknown as ReturnType<typeof getSupabase>);
});

test("일정 등록은 본문의 owner_id를 무시하고 인증 사용자로 저장하며 상태 기본값은 planned다", async () => {
  mock.state.results = [ok(eventRow())];
  const result = await events.createEvent(ownerId, {
    title: "1회차",
    eventDate: "2026-12-05",
    startTime: "21:00",
    endTime: "02:00",
    ownerId: "forged",
    owner_id: "forged",
  });
  expect(opsOf(0, "insert")[0][0]).toEqual({
    owner_id: ownerId,
    title: "1회차",
    event_date: "2026-12-05",
    start_time: "21:00",
    end_time: "02:00",
    session_id: null,
    category_id: null,
    status: "planned",
    is_public: true,
  });
  // 종료(02:00)가 시작(21:00)보다 이른 '자정을 넘기는 일정'은 그대로 통과합니다.
  expect(result).toMatchObject({ startTime: "21:00", endTime: "02:00", status: "planned" });
  expect(result).not.toHaveProperty("ownerId");
});

test("일정 등록 시 연결할 세션·카테고리가 본인 것인지 먼저 확인한다", async () => {
  mock.state.results = [ok({ id: 1 }), ok({ id: 2 }), ok(eventRow({ session_id: 1, category_id: 2 }))];
  await events.createEvent(ownerId, {
    title: "1회차",
    eventDate: "2026-12-05",
    startTime: "21:00",
    sessionId: 1,
    categoryId: 2,
  });
  expect(mock.state.calls.map((c) => c.table)).toEqual(["sessions", "categories", "events"]);
  expect(opsOf(0, "eq")).toEqual([["id", 1], ["owner_id", ownerId]]);
  expect(opsOf(1, "eq")).toEqual([["id", 2], ["owner_id", ownerId]]);
});

test("남의 세션을 연결한 일정 등록은 404이고 insert하지 않는다", async () => {
  mock.state.results = [ok(null)];
  await expect(
    events.createEvent(ownerId, { title: "t", eventDate: "2026-12-05", startTime: "21:00", sessionId: 9 }),
  ).rejects.toMatchObject({ statusCode: 404, message: "세션을 찾을 수 없습니다." });
  expect(mock.state.calls).toHaveLength(1);
});

test.each([
  ["수정", () => events.updateEvent(ownerId, "5", { title: "새 제목" })],
  ["상태 변경", () => events.changeEventStatus(ownerId, "5", { status: "done" })],
  ["삭제", () => events.deleteEvent(ownerId, "5")],
])("남의 일정(%s)은 404이고 변경 쿼리를 보내지 않는다", async (_name, run) => {
  mock.state.results = [ok(null)];
  await expect(run()).rejects.toMatchObject({ statusCode: 404, message: "일정을 찾을 수 없습니다." });
  expect(mock.state.calls).toHaveLength(1);
  expect(opsOf(0, "eq")).toEqual([["id", 5], ["owner_id", ownerId]]);
});

test("일정 수정은 이 일정 하나만, owner_id 조건과 함께 바꾼다", async () => {
  mock.state.results = [ok(eventRow()), ok(eventRow({ title: "새 제목", category_id: null }))];
  const result = await events.updateEvent(ownerId, "5", { title: "새 제목", categoryId: null, owner_id: "forged", status: "done" });
  expect(result).toEqual([expect.objectContaining({ id: 5, title: "새 제목" })]);
  expect(opsOf(1, "update")[0][0]).toEqual({ title: "새 제목", category_id: null });
  expect(opsOf(1, "eq")).toEqual([["id", 5], ["owner_id", ownerId]]);
});

test("상태 변경은 status만 바꾼다", async () => {
  mock.state.results = [ok(eventRow()), ok(eventRow({ status: "in_progress" }))];
  const result = await events.changeEventStatus(ownerId, "5", { status: "in_progress", title: "무시" });
  expect(opsOf(1, "update")[0][0]).toEqual({ status: "in_progress" });
  expect(result.status).toBe("in_progress");
});

test("일정에만 달린 기록이 있어 DB가 삭제를 막으면(EVENT_HAS_RECORDS) 409로 응답한다", async () => {
  mock.state.results = [
    ok(eventRow()),
    { data: null, error: { code: "P0001", message: "EVENT_HAS_RECORDS" } },
  ];
  await expect(events.deleteEvent(ownerId, "5")).rejects.toMatchObject({
    statusCode: 409,
    message: "이 일정에만 연결된 기록이 있어 삭제할 수 없습니다.",
  });
  expect(namesOf(1)).toContain("delete");
});

test("일정 목록은 내 일정·기간·필터 조건을 걸고 날짜·시작 시각 순으로 정렬한다", async () => {
  mock.state.results = [ok([eventRow()])];
  const list = await events.listEvents(ownerId, {
    from: "2026-12-01",
    to: "2027-02-28",
    status: "planned",
    category: "2",
    session: "1",
    q: "1회",
  });
  expect(list).toHaveLength(1);
  expect(opsOf(0, "eq")).toEqual([
    ["owner_id", ownerId],
    ["status", "planned"],
    ["category_id", 2],
    ["session_id", 1],
  ]);
  expect(opsOf(0, "gte")).toEqual([["event_date", "2026-12-01"]]);
  expect(opsOf(0, "lte")).toEqual([["event_date", "2027-02-28"]]);
  expect(opsOf(0, "or")[0][0]).toBe('title.ilike."%1회%"');
  expect(opsOf(0, "order").map(([column]) => column)).toEqual(["event_date", "start_time"]);
});

test.each([
  ["목록: from 없음", () => events.listEvents(ownerId, { to: "2026-12-31" })],
  ["목록: 없는 날짜", () => events.listEvents(ownerId, { from: "2026-02-30", to: "2026-03-01" })],
  ["목록: to가 from보다 이전", () => events.listEvents(ownerId, { from: "2026-12-10", to: "2026-12-01" })],
  ["목록: 92일 초과", () => events.listEvents(ownerId, { from: "2026-12-01", to: "2027-03-04" })],
  ["목록: 잘못된 상태", () => events.listEvents(ownerId, { from: "2026-12-01", to: "2026-12-31", status: "cancelled" })],
  ["목록: 잘못된 카테고리", () => events.listEvents(ownerId, { from: "2026-12-01", to: "2026-12-31", category: "abc" })],
  ["등록: 제목 없음", () => events.createEvent(ownerId, { eventDate: "2026-12-05", startTime: "21:00" })],
  ["등록: 날짜 없음", () => events.createEvent(ownerId, { title: "t", startTime: "21:00" })],
  ["등록: 시작 시각 형식", () => events.createEvent(ownerId, { title: "t", eventDate: "2026-12-05", startTime: "9시" })],
  ["등록: 시작=종료", () => events.createEvent(ownerId, { title: "t", eventDate: "2026-12-05", startTime: "21:00", endTime: "21:00" })],
  ["등록: 잘못된 상태", () => events.createEvent(ownerId, { title: "t", eventDate: "2026-12-05", startTime: "21:00", status: "cancelled" })],
  ["수정: 수정할 값 없음", () => events.updateEvent(ownerId, "5", { status: "done" })],
  ["수정: 시작=종료", () => events.updateEvent(ownerId, "5", { startTime: "20:00", endTime: "20:00" })],
  ["상태: 값 없음", () => events.changeEventStatus(ownerId, "5", {})],
  ["상태: 잘못된 값", () => events.changeEventStatus(ownerId, "5", { status: "cancelled" })],
  ["잘못된 ID", () => events.deleteEvent(ownerId, "abc")],
])("입력 오류(%s)는 DB 호출 없이 400이다", async (_name, run) => {
  await expect(run()).rejects.toMatchObject({ statusCode: 400 });
  expect(mock.state.calls).toHaveLength(0);
});

test("92일까지는 조회할 수 있다", async () => {
  mock.state.results = [ok([])];
  await expect(events.listEvents(ownerId, { from: "2026-12-01", to: "2027-03-03" })).resolves.toEqual([]);
});

test("시작·종료 중 하나만 바꿔 기존 값과 같아지면 400이고 update하지 않는다", async () => {
  mock.state.results = [ok(eventRow({ start_time: "21:00:00", end_time: "23:00:00" }))];
  await expect(events.updateEvent(ownerId, "5", { endTime: "21:00" })).rejects.toMatchObject({
    statusCode: 400,
  });
  expect(mock.state.calls).toHaveLength(1);
});

test("세션 상세는 그 세션에 연결된 내 일정 목록을 함께 돌려준다", async () => {
  const session = {
    id: 3, owner_id: ownerId, title: "캠페인", rule_name: "", scenario_title: "", category_id: null,
    status: "active", ended_at: null, share_token: "t", created_at: "", updated_at: "",
  };
  mock.state.results = [ok(session), ok([eventRow({ session_id: 3 })])];
  const result = await sessions.getSession(ownerId, "3");
  expect(result.events).toEqual([expect.objectContaining({ id: 5, sessionId: 3, startTime: "21:00" })]);
  expect(mock.state.calls[1].table).toBe("events");
  expect(opsOf(1, "eq")).toEqual([["owner_id", ownerId], ["session_id", 3]]);
});

const series = "9a9a9a9a-1111-4111-8111-111111111111";
const rpcArgs = (index: number) => opsOf(index, "rpc")[0][0];

test("일괄 등록은 인증 사용자와 변환한 items로 bulk_create_events를 호출한다", async () => {
  mock.state.results = [ok({ id: 1 }), ok([eventRow({ series_id: series })])];
  const result = await events.bulkCreateEvents(ownerId, {
    title: "회차",
    sessionId: 1,
    owner_id: "forged",
    items: [{ eventDate: "2026-12-05", startTime: "21:00", endTime: "02:00" }, { eventDate: "2026-12-06", startTime: "20:00" }],
  });
  expect(mock.state.calls[1].table).toBe("rpc:bulk_create_events");
  expect(rpcArgs(1)).toEqual({
    p_owner_id: ownerId,
    p_title: "회차",
    p_session_id: 1,
    p_category_id: null,
    p_items: [
      { event_date: "2026-12-05", start_time: "21:00", end_time: "02:00" },
      { event_date: "2026-12-06", start_time: "20:00", end_time: null },
    ],
  });
  expect(result[0]).toMatchObject({ seriesId: series });
});

test("반복 등록은 인증 사용자로 create_recurring_events를 호출한다", async () => {
  mock.state.results = [ok([eventRow()])];
  await events.createRecurringEvents(ownerId, {
    title: "정기", startDate: "2026-12-01", startTime: "20:00", intervalWeeks: 2, count: 4, ownerId: "forged",
  });
  expect(mock.state.calls[0].table).toBe("rpc:create_recurring_events");
  expect(rpcArgs(0)).toEqual({
    p_owner_id: ownerId, p_title: "정기", p_session_id: null, p_category_id: null,
    p_start_date: "2026-12-01", p_start_time: "20:00", p_end_time: null, p_interval_weeks: 2, p_count: 4,
  });
});

const item = { eventDate: "2026-12-05", startTime: "21:00" };
const recurring = { title: "t", startDate: "2026-12-01", startTime: "20:00", intervalWeeks: 1, count: 4 };
test.each([
  ["일괄: items 없음", () => events.bulkCreateEvents(ownerId, { title: "t" })],
  ["일괄: items 0개", () => events.bulkCreateEvents(ownerId, { title: "t", items: [] })],
  ["일괄: items 61개", () => events.bulkCreateEvents(ownerId, { title: "t", items: Array(61).fill(item) })],
  ["일괄: 잘못된 날짜", () => events.bulkCreateEvents(ownerId, { title: "t", items: [{ ...item, eventDate: "2026-02-30" }] })],
  ["일괄: 시작=종료", () => events.bulkCreateEvents(ownerId, { title: "t", items: [{ ...item, endTime: "21:00" }] })],
  ["반복: 3주 간격", () => events.createRecurringEvents(ownerId, { ...recurring, intervalWeeks: 3 })],
  ["반복: 문자열 간격", () => events.createRecurringEvents(ownerId, { ...recurring, intervalWeeks: "1" })],
  ["반복: 0회", () => events.createRecurringEvents(ownerId, { ...recurring, count: 0 })],
  ["반복: 53회", () => events.createRecurringEvents(ownerId, { ...recurring, count: 53 })],
  ["반복: 소수 횟수", () => events.createRecurringEvents(ownerId, { ...recurring, count: 2.5 })],
  ["scope: 잘못된 값", () => events.updateEvent(ownerId, "5", { title: "t" }, "series")],
  ["scope: following 날짜 변경", () => events.updateEvent(ownerId, "5", { eventDate: "2026-12-07" }, "following")],
  ["scope: all 날짜 변경", () => events.updateEvent(ownerId, "5", { eventDate: "2026-12-07" }, "all")],
])("범위 밖 입력(%s)은 DB 호출 없이 400이다", async (_name, run) => {
  await expect(run()).rejects.toMatchObject({ statusCode: 400 });
  expect(mock.state.calls).toHaveLength(0);
});

test("scope=following은 같은 series_id·이 날짜 이후를, owner_id 조건과 함께 한 문장으로 바꾼다", async () => {
  mock.state.results = [ok(eventRow({ series_id: series })), ok([eventRow({ series_id: series, title: "새 제목" })])];
  const result = await events.updateEvent(ownerId, "5", { title: "새 제목", owner_id: "forged" }, "following");
  expect(mock.state.calls).toHaveLength(2);
  expect(opsOf(1, "update")[0][0]).toEqual({ title: "새 제목" });
  expect(opsOf(1, "eq")).toEqual([["owner_id", ownerId], ["series_id", series]]);
  expect(opsOf(1, "gte")).toEqual([["event_date", "2026-12-05"]]);
  expect(result).toEqual([expect.objectContaining({ title: "새 제목" })]);
});

test("scope=all은 날짜 조건 없이 같은 series_id 전체를 바꾼다", async () => {
  mock.state.results = [ok(eventRow({ series_id: series })), ok([])];
  await events.updateEvent(ownerId, "5", { startTime: "19:00" }, "all");
  expect(opsOf(1, "eq")).toEqual([["owner_id", ownerId], ["series_id", series]]);
  expect(opsOf(1, "gte")).toEqual([]);
});

test("scope 기본값은 one이고 날짜도 바꿀 수 있다", async () => {
  mock.state.results = [ok(eventRow()), ok(eventRow({ event_date: "2026-12-07" }))];
  const result = await events.updateEvent(ownerId, "5", { eventDate: "2026-12-07" });
  expect(opsOf(1, "eq")).toEqual([["id", 5], ["owner_id", ownerId]]);
  // scope와 관계없이 응답은 배열입니다(one이면 1건).
  expect(result).toEqual([expect.objectContaining({ id: 5, eventDate: "2026-12-07" })]);
});

test("묶음이 아닌 일정(series_id 없음)을 following으로 수정하면 400이고 update하지 않는다", async () => {
  mock.state.results = [ok(eventRow({ series_id: null }))];
  await expect(events.updateEvent(ownerId, "5", { title: "t" }, "following")).rejects.toMatchObject({ statusCode: 400 });
  expect(mock.state.calls).toHaveLength(1);
});

test("남의 일정을 묶음 수정하면 404이고 update하지 않는다", async () => {
  mock.state.results = [ok(null)];
  await expect(events.updateEvent(ownerId, "5", { title: "t" }, "all")).rejects.toMatchObject({ statusCode: 404 });
  expect(mock.state.calls).toHaveLength(1);
});

test("남의 세션으로 일괄 등록하면 404이고 RPC를 호출하지 않는다", async () => {
  mock.state.results = [ok(null)];
  await expect(
    events.bulkCreateEvents(ownerId, { title: "t", sessionId: 9, items: [item] }),
  ).rejects.toMatchObject({ statusCode: 404 });
  expect(mock.state.calls.map((c) => c.table)).toEqual(["sessions"]);
});

// ───────────── 일정 공개 여부·상세·공개 조회 ─────────────
const tables = () => mock.state.calls.map((c) => c.table);
const otherOwner = "22222222-2222-4222-8222-222222222222";
const publicLeak = /owner|session|poll|series|categoryId|createdAt|updatedAt|isPublic/i;

test("일정 등록은 isPublic:false를 저장하고, 잘못된 값이면 400이며 insert하지 않는다", async () => {
  mock.state.results = [ok(eventRow({ is_public: false }))];
  const result = await events.createEvent(ownerId, {
    title: "비밀 회차", eventDate: "2026-12-05", startTime: "21:00", isPublic: false,
  });
  expect(opsOf(0, "insert")[0][0]).toMatchObject({ is_public: false });
  expect(result).toMatchObject({ isPublic: false });
  mock.reset();
  await expect(
    events.createEvent(ownerId, { title: "t", eventDate: "2026-12-05", startTime: "21:00", isPublic: "no" }),
  ).rejects.toMatchObject({ statusCode: 400 });
  expect(mock.state.calls).toHaveLength(0);
});

test("일정 수정(one·묶음)은 isPublic만 보내도 바꾼다", async () => {
  mock.state.results = [ok(eventRow()), ok(eventRow({ is_public: false }))];
  await events.updateEvent(ownerId, "5", { isPublic: false });
  expect(opsOf(1, "update")[0][0]).toEqual({ is_public: false });
  expect(opsOf(1, "eq")).toEqual([["id", 5], ["owner_id", ownerId]]);
  mock.reset();
  mock.state.results = [ok(eventRow({ series_id: "s1" })), ok([eventRow({ series_id: "s1" })])];
  await events.updateEvent(ownerId, "5", { isPublic: true }, "all");
  expect(opsOf(1, "update")[0][0]).toEqual({ is_public: true });
});

test("남의 비공개 일정을 수정하면 404이고 update하지 않는다", async () => {
  mock.state.results = [ok(null)];
  await expect(events.updateEvent(ownerId, "5", { isPublic: true, title: "탈취" })).rejects.toMatchObject({
    statusCode: 404,
    message: "일정을 찾을 수 없습니다.",
  });
  expect(opsOf(0, "eq")).toEqual([["id", 5], ["owner_id", ownerId]]);
  expect(mock.state.calls).toHaveLength(1);
  expect(namesOf(0)).not.toContain("update");
});

test("본인 일정 상세는 공개·비공개 모두 돌려주고, 남의 일정은 404다", async () => {
  mock.state.results = [ok(eventRow({ is_public: false }))];
  await expect(events.getEvent(ownerId, "5")).resolves.toMatchObject({ id: 5, isPublic: false });
  expect(opsOf(0, "eq")).toEqual([["id", 5], ["owner_id", ownerId]]);
  mock.reset();
  mock.state.results = [ok(null)];
  await expect(events.getEvent(ownerId, "5")).rejects.toMatchObject({ statusCode: 404 });
});

test("본인 일정 목록은 is_public 조건 없이 조회한다", async () => {
  mock.state.results = [ok([eventRow(), eventRow({ id: 6, is_public: false })])];
  const result = await events.listEvents(ownerId, { from: "2026-12-01", to: "2026-12-31" });
  expect(opsOf(0, "eq")).toEqual([["owner_id", ownerId]]);
  expect(result.map((e) => e.isPublic)).toEqual([true, false]);
});

test("공개 일정 목록은 활성 주인의 공개 일정만, 공개 열만 읽고 카테고리 이름·색을 붙인다", async () => {
  mock.state.results = [
    ok({ id: otherOwner }),
    ok([
      { id: 5, title: "1회차", event_date: "2026-12-05", start_time: "21:00:00", end_time: null, status: "planned", category_id: 3 },
      { id: 6, title: "개인", event_date: "2026-12-06", start_time: "10:00:00", end_time: "11:00:00", status: "done", category_id: null },
    ]),
    ok([{ id: 3, name: "정기", color: "#ffaa00" }]),
  ];
  const result = await events.listPublicEvents({ owner: otherOwner, from: "2026-12-01", to: "2026-12-31" });
  expect(tables()).toEqual(["profiles", "events", "categories"]);
  expect(opsOf(0, "eq")).toEqual([["id", otherOwner], ["is_active", true]]);
  expect(opsOf(1, "select")[0][0]).toBe("id,title,event_date,start_time,end_time,status,category_id");
  expect(opsOf(1, "eq")).toEqual([["owner_id", otherOwner], ["is_public", true]]);
  expect(opsOf(2, "eq")).toEqual([["owner_id", otherOwner]]);
  expect(opsOf(2, "in")).toEqual([["id", [3]]]);
  expect(result).toEqual([
    { id: 5, title: "1회차", eventDate: "2026-12-05", startTime: "21:00", endTime: null, status: "planned", category: { name: "정기", color: "#ffaa00" } },
    { id: 6, title: "개인", eventDate: "2026-12-06", startTime: "10:00", endTime: "11:00", status: "done", category: null },
  ]);
  expect(JSON.stringify(result)).not.toMatch(publicLeak);
});

test("공개 일정 목록: owner 누락·형식 오류·기간 누락은 400, 없거나 비활성 주인은 404", async () => {
  await expect(events.listPublicEvents({ from: "2026-12-01", to: "2026-12-31" })).rejects.toMatchObject({ statusCode: 400 });
  await expect(events.listPublicEvents({ owner: "x", from: "2026-12-01", to: "2026-12-31" })).rejects.toMatchObject({ statusCode: 400 });
  await expect(events.listPublicEvents({ owner: otherOwner })).rejects.toMatchObject({ statusCode: 400 });
  expect(mock.state.calls).toHaveLength(0);
  mock.state.results = [ok(null)];
  await expect(
    events.listPublicEvents({ owner: otherOwner, from: "2026-12-01", to: "2026-12-31" }),
  ).rejects.toMatchObject({ statusCode: 404 });
  expect(tables()).toEqual(["profiles"]);
});

test("공개 일정 상세: 공개 일정은 owner_id 없이 돌려주고, 비공개·없는 일정·비활성 주인은 404", async () => {
  const row = { id: 5, title: "1회차", event_date: "2026-12-05", start_time: "21:00:00", end_time: null, status: "planned", category_id: null, owner_id: otherOwner };
  mock.state.results = [ok(row), ok({ id: otherOwner })];
  const result = await events.getPublicEvent("5");
  expect(opsOf(0, "eq")).toEqual([["id", 5], ["is_public", true]]);
  expect(result).toEqual({ id: 5, title: "1회차", eventDate: "2026-12-05", startTime: "21:00", endTime: null, status: "planned", category: null });
  expect(JSON.stringify(result)).not.toMatch(publicLeak);
  expect(JSON.stringify(result)).not.toContain(otherOwner);

  mock.reset();
  mock.state.results = [ok(null)];
  await expect(events.getPublicEvent("5")).rejects.toMatchObject({ statusCode: 404, message: "일정을 찾을 수 없습니다." });
  mock.reset();
  mock.state.results = [ok(row), ok(null)];
  await expect(events.getPublicEvent("5")).rejects.toMatchObject({ statusCode: 404, message: "일정을 찾을 수 없습니다." });
});
