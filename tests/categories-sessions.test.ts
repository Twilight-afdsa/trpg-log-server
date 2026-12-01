jest.mock("../src/config/supabase", () => ({
  ...jest.requireActual("../src/config/supabase"),
  getSupabase: jest.fn(),
}));
import { getSupabase } from "../src/config/supabase";
import * as categories from "../src/services/categories.service";
import * as sessions from "../src/services/sessions.service";

const ownerId = "11111111-1111-4111-8111-111111111111";
type Result = { data: unknown; error: unknown };
type Call = { table: string; ops: [string, unknown[]][] };

// Supabase 조회 체인(from().select().eq()...)을 흉내 냅니다.
// from()을 부를 때마다 호출 기록을 남기고, 결과는 results에 넣은 순서대로 돌려줍니다.
let results: Result[] = [];
let calls: Call[] = [];
function builder(table: string) {
  const call: Call = { table, ops: [] };
  calls.push(call);
  const next = () => results.shift() ?? { data: null, error: null };
  const proxy: object = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "then") {
          const result = next();
          return (resolve: (r: Result) => unknown) => resolve(result);
        }
        if (prop === "single" || prop === "maybeSingle")
          return () => {
            call.ops.push([prop, []]);
            return Promise.resolve(next());
          };
        return (...args: unknown[]) => {
          call.ops.push([String(prop), args]);
          return proxy;
        };
      },
    },
  );
  return proxy;
}
const opsOf = (index: number, op: string) =>
  calls[index].ops.filter(([name]) => name === op).map(([, args]) => args);
const ok = (data: unknown): Result => ({ data, error: null });
const sessionRow = (status: "active" | "ended" = "active") => ({
  id: 3,
  owner_id: ownerId,
  title: "캠페인",
  rule_name: "CoC",
  scenario_title: "시나리오",
  category_id: null,
  status,
  ended_at: status === "ended" ? "2026-12-01T10:00:00Z" : null,
  share_token: "0e0c8a5b-1c1d-4e7f-9a0b-123456789abc",
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
});

beforeEach(() => {
  results = [];
  calls = [];
  jest.mocked(getSupabase).mockReturnValue({
    from: (table: string) => builder(table),
  } as unknown as ReturnType<typeof getSupabase>);
});

test("카테고리 생성은 본문의 ownerId·owner_id를 무시하고 인증 사용자로 저장한다", async () => {
  results = [ok({ id: 1, owner_id: ownerId, name: "정기", color: "#ffaa00", created_at: "" })];
  const result = await categories.createCategory(ownerId, {
    name: " 정기 ",
    color: "#FFAA00",
    ownerId: "forged",
    owner_id: "forged",
  });
  expect(opsOf(0, "insert")[0][0]).toEqual({ owner_id: ownerId, name: "정기", color: "#ffaa00" });
  expect(result).toEqual({ id: 1, name: "정기", color: "#ffaa00", createdAt: "" });
  expect(result).not.toHaveProperty("ownerId");
});

test("세션 생성은 인증 사용자로 저장하고 응답을 camelCase로 바꾼다", async () => {
  results = [ok(sessionRow())];
  const result = await sessions.createSession(ownerId, {
    title: "캠페인",
    ruleName: "CoC",
    scenarioTitle: "시나리오",
    owner_id: "forged",
    status: "ended",
  });
  expect(opsOf(0, "insert")[0][0]).toEqual({
    owner_id: ownerId,
    title: "캠페인",
    rule_name: "CoC",
    scenario_title: "시나리오",
    category_id: null,
  });
  expect(result).toMatchObject({ id: 3, ruleName: "CoC", scenarioTitle: "시나리오", status: "active" });
});

test("남의 카테고리를 연결한 세션 생성은 404이고 insert하지 않는다", async () => {
  results = [ok(null)];
  await expect(
    sessions.createSession(ownerId, { title: "캠페인", categoryId: 99 }),
  ).rejects.toMatchObject({ statusCode: 404, message: "카테고리를 찾을 수 없습니다." });
  expect(calls).toHaveLength(1);
  expect(calls[0].table).toBe("categories");
  expect(opsOf(0, "eq")).toEqual([["id", 99], ["owner_id", ownerId]]);
});

test.each([
  ["세션 조회", () => sessions.getSession(ownerId, "3")],
  ["세션 수정", () => sessions.updateSession(ownerId, "3", { title: "새 제목" })],
  ["세션 삭제", () => sessions.deleteSession(ownerId, "3")],
  ["세션 종료", () => sessions.endSession(ownerId, "3")],
  ["카테고리 수정", () => categories.updateCategory(ownerId, "3", { name: "새 이름" })],
  ["카테고리 삭제", () => categories.deleteCategory(ownerId, "3")],
])("남의 데이터(%s)는 404이고 변경 쿼리를 보내지 않는다", async (_name, run) => {
  results = [ok(null)];
  await expect(run()).rejects.toMatchObject({ statusCode: 404 });
  expect(calls).toHaveLength(1);
  expect(opsOf(0, "eq")).toContainEqual(["owner_id", ownerId]);
});

test("수정·삭제 쿼리에도 owner_id 조건을 함께 건다", async () => {
  results = [ok(sessionRow()), ok({ ...sessionRow(), title: "새 제목" })];
  await sessions.updateSession(ownerId, "3", { title: "새 제목", owner_id: "forged" });
  expect(opsOf(1, "update")[0][0]).toEqual({ title: "새 제목" });
  expect(opsOf(1, "eq")).toEqual([["id", 3], ["owner_id", ownerId]]);

  results = [ok({ id: 3, owner_id: ownerId }), ok(null)];
  calls = [];
  await categories.deleteCategory(ownerId, "3");
  expect(calls[1].ops.map(([name]) => name)).toContain("delete");
  expect(opsOf(1, "eq")).toEqual([["id", 3], ["owner_id", ownerId]]);
});

test("세션 수정에서 categoryId: null은 연결 해제이고 상태(status)는 바꾸지 않는다", async () => {
  results = [ok(sessionRow()), ok(sessionRow())];
  await sessions.updateSession(ownerId, "3", { categoryId: null, status: "ended" });
  expect(calls).toHaveLength(2);
  expect(opsOf(1, "update")[0][0]).toEqual({ category_id: null });
  await expect(sessions.updateSession(ownerId, "3", { status: "ended" })).rejects.toMatchObject({
    statusCode: 400,
  });
});

test("종료 선언은 active 세션만 바꾸고, 이미 종료된 세션은 그대로 돌려준다(멱등)", async () => {
  results = [ok(sessionRow("active")), ok(sessionRow("ended"))];
  const first = await sessions.endSession(ownerId, "3");
  expect(first).toMatchObject({ status: "ended", endedAt: "2026-12-01T10:00:00Z" });
  expect(opsOf(1, "update")[0][0]).toMatchObject({ status: "ended" });
  expect(opsOf(1, "eq")).toContainEqual(["status", "active"]);

  results = [ok(sessionRow("ended"))];
  calls = [];
  const second = await sessions.endSession(ownerId, "3");
  expect(second).toEqual(first);
  expect(calls).toHaveLength(1);
  expect(calls[0].ops.map(([name]) => name)).not.toContain("update");
});

test("동시에 다른 요청이 먼저 종료했으면 다시 읽어 종료된 세션을 돌려준다", async () => {
  results = [ok(sessionRow("active")), ok(null), ok(sessionRow("ended"))];
  await expect(sessions.endSession(ownerId, "3")).resolves.toMatchObject({ status: "ended" });
  expect(calls).toHaveLength(3);
});

test("세션 목록은 본인·상태·검색 조건을 걸고, 검색어의 특수문자를 글자 그대로 찾는다", async () => {
  results = [ok([sessionRow()])];
  const list = await sessions.listSessions(ownerId, { status: "active", q: "50%_(신판),*" });
  expect(list).toHaveLength(1);
  expect(opsOf(0, "eq")).toEqual([["owner_id", ownerId], ["status", "active"]]);
  expect(opsOf(0, "or")[0][0]).toBe(
    String.raw`title.ilike."%50\\%\\_(신판),%",rule_name.ilike."%50\\%\\_(신판),%",scenario_title.ilike."%50\\%\\_(신판),%"`,
  );
});

test.each([
  ["잘못된 색", () => categories.createCategory(ownerId, { name: "a", color: "red" })],
  ["빈 이름", () => categories.createCategory(ownerId, { name: " ", color: "#000000" })],
  ["수정할 값 없음", () => categories.updateCategory(ownerId, "1", {})],
  ["제목 없음", () => sessions.createSession(ownerId, { ruleName: "CoC" })],
  ["잘못된 categoryId", () => sessions.createSession(ownerId, { title: "t", categoryId: "abc" })],
  ["잘못된 상태 필터", () => sessions.listSessions(ownerId, { status: "done" })],
  ["잘못된 ID", () => sessions.getSession(ownerId, "abc")],
])("입력 오류(%s)는 DB 호출 없이 400이다", async (_name, run) => {
  await expect(run()).rejects.toMatchObject({ statusCode: 400 });
  expect(calls).toHaveLength(0);
});

test("같은 이름의 카테고리(DB 23505)는 409로 응답한다", async () => {
  results = [{ data: null, error: { code: "23505", message: "duplicate key value" } }];
  await expect(
    categories.createCategory(ownerId, { name: "정기", color: "#000000" }),
  ).rejects.toMatchObject({ statusCode: 409 });
});

test("DB 연결 오류는 503으로 응답한다", async () => {
  const spy = jest.spyOn(console, "error").mockImplementation(() => {});
  results = [{ data: null, error: { message: "fetch failed" } }];
  await expect(sessions.listSessions(ownerId, {})).rejects.toMatchObject({ statusCode: 503 });
  spy.mockRestore();
});
