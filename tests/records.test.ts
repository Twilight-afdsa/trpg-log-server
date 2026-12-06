jest.mock("../src/config/supabase", () => ({
  ...jest.requireActual("../src/config/supabase"),
  getSupabase: jest.fn(),
}));
import request from "supertest";
import createApp from "../src/app";
import { getSupabase } from "../src/config/supabase";
import { resetRateLimits } from "../src/middleware/rateLimit.middleware";
import * as records from "../src/services/records.service";
import { hashPassword, verifyPassword } from "../src/utils/password";
import { createSupabaseMock, ok } from "./helpers/supabase-mock";

const ownerId = "11111111-1111-4111-8111-111111111111";
const mock = createSupabaseMock();
const { opsOf, namesOf } = mock;
const recordRow = (patch: Record<string, unknown> = {}) => ({
  id: 7,
  owner_id: ownerId,
  session_id: 1,
  event_id: null,
  body: "1회차 기록",
  visibility: "private",
  password_hash: null,
  created_at: "",
  updated_at: "",
  ...patch,
});
const tables = () => mock.state.calls.map((c) => c.table);
beforeEach(() => {
  mock.reset();
  resetRateLimits();
  jest
    .mocked(getSupabase)
    .mockReturnValue(mock.client as unknown as ReturnType<typeof getSupabase>);
});

test("기록 작성은 본문의 owner_id·password_hash를 무시하고 인증 사용자로 저장하며 기본값은 private다", async () => {
  mock.state.results = [ok({ id: 1 }), ok(recordRow())];
  const result = await records.createRecord(ownerId, {
    sessionId: 1,
    body: "1회차 기록",
    ownerId: "forged",
    owner_id: "forged",
    password_hash: "forged",
  });
  expect(tables()).toEqual(["sessions", "records"]);
  expect(opsOf(0, "eq")).toEqual([["id", 1], ["owner_id", ownerId]]);
  expect(opsOf(1, "insert")[0][0]).toEqual({
    owner_id: ownerId,
    session_id: 1,
    event_id: null,
    body: "1회차 기록",
    visibility: "private",
    password_hash: null,
  });
  expect(result).not.toHaveProperty("ownerId");
  expect(result).not.toHaveProperty("passwordHash");
  expect(result).not.toHaveProperty("password_hash");
});

test("protected 기록은 비밀번호를 scrypt 해시로 저장하고 응답에는 해시를 넣지 않는다", async () => {
  mock.state.results = [ok({ id: 1 }), ok(recordRow({ visibility: "protected", password_hash: "scrypt$aa$bb" }))];
  const result = await records.createRecord(ownerId, {
    sessionId: 1,
    body: "보호글",
    visibility: "protected",
    password: "secret1",
  });
  const inserted = opsOf(1, "insert")[0][0] as { password_hash: string };
  expect(inserted.password_hash).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
  expect(inserted.password_hash).not.toContain("secret1");
  await expect(verifyPassword("secret1", inserted.password_hash)).resolves.toBe(true);
  await expect(verifyPassword("wrong", inserted.password_hash)).resolves.toBe(false);
  expect(result).toMatchObject({ visibility: "protected" });
  expect(JSON.stringify(result)).not.toMatch(/password|scrypt/i);
});

test("protected인데 password가 없으면 400이고 DB를 호출하지 않는다", async () => {
  await expect(
    records.createRecord(ownerId, { sessionId: 1, body: "보호글", visibility: "protected" }),
  ).rejects.toMatchObject({ statusCode: 400 });
  expect(mock.state.calls).toHaveLength(0);
});

test("보호글 비밀번호는 1자도 되고, 앞뒤 공백을 자르지 않는다", async () => {
  for (const password of ["a", " a "]) {
    mock.reset();
    mock.state.results = [ok({ id: 1 }), ok(recordRow({ visibility: "protected", password_hash: "scrypt$aa$bb" }))];
    await records.createRecord(ownerId, { sessionId: 1, body: "보호글", visibility: "protected", password });
    const inserted = opsOf(1, "insert")[0][0] as { password_hash: string };
    await expect(verifyPassword(password, inserted.password_hash)).resolves.toBe(true);
  }
  await expect(verifyPassword("a", (opsOf(1, "insert")[0][0] as { password_hash: string }).password_hash)).resolves.toBe(false);
});

test.each([
  ["빈 문자열", ""],
  ["공백만", "   "],
  ["101자", "a".repeat(101)],
  ["문자열 아님", 1234],
])("보호글 비밀번호 오류(%s)는 DB 호출 없이 400이다", async (_name, password) => {
  await expect(
    records.createRecord(ownerId, { sessionId: 1, body: "보호글", visibility: "protected", password }),
  ).rejects.toMatchObject({ statusCode: 400 });
  expect(mock.state.calls).toHaveLength(0);
});

test("보호글 비밀번호 100자는 저장한다", async () => {
  mock.state.results = [ok({ id: 1 }), ok(recordRow({ visibility: "protected", password_hash: "scrypt$aa$bb" }))];
  await expect(
    records.createRecord(ownerId, { sessionId: 1, body: "보호글", visibility: "protected", password: "a".repeat(100) }),
  ).resolves.toMatchObject({ visibility: "protected" });
});

test("public·private 기록에 password를 넣으면 400이다", async () => {
  await expect(
    records.createRecord(ownerId, { sessionId: 1, body: "공개", visibility: "public", password: "secret1" }),
  ).rejects.toMatchObject({ statusCode: 400 });
  expect(mock.state.calls).toHaveLength(0);
});

test("세션·일정이 모두 없으면 400, 남의 세션·일정에 연결하면 404이고 insert하지 않는다", async () => {
  await expect(records.createRecord(ownerId, { body: "대상 없음" })).rejects.toMatchObject({
    statusCode: 400,
  });
  mock.state.results = [ok(null)];
  await expect(
    records.createRecord(ownerId, { eventId: 9, body: "남의 일정" }),
  ).rejects.toMatchObject({ statusCode: 404, message: "일정을 찾을 수 없습니다." });
  expect(tables()).toEqual(["events"]);
});

test("목록은 본인 글만 조회하고 세션·일정·검색어 필터를 걸며 password_hash를 넣지 않는다", async () => {
  mock.state.results = [
    ok([recordRow({ visibility: "protected", password_hash: "scrypt$aa$bb" }), recordRow({ id: 8 })]),
  ];
  const result = await records.listRecords(ownerId, { session: "1", event: "2", q: "보스" });
  expect(opsOf(0, "eq")).toEqual([
    ["owner_id", ownerId],
    ["session_id", 1],
    ["event_id", 2],
  ]);
  expect(opsOf(0, "or")[0][0]).toBe('body.ilike."%보스%"');
  expect(result).toHaveLength(2);
  for (const item of result) {
    expect(item).not.toHaveProperty("passwordHash");
    expect(item).not.toHaveProperty("password_hash");
  }
});

test("상세는 password_hash를 넣지 않는다", async () => {
  mock.state.results = [ok(recordRow({ visibility: "protected", password_hash: "scrypt$aa$bb" }))];
  const result = await records.getRecord(ownerId, "7");
  expect(JSON.stringify(result)).not.toMatch(/password|scrypt/i);
});

test("남의 기록 상세·수정·삭제는 404이고 update·delete를 호출하지 않는다", async () => {
  for (const run of [
    () => records.getRecord(ownerId, "7"),
    () => records.updateRecord(ownerId, "7", { body: "수정" }),
    () => records.deleteRecord(ownerId, "7"),
  ]) {
    mock.reset();
    mock.state.results = [ok(null)];
    await expect(run()).rejects.toMatchObject({ statusCode: 404, message: "기록을 찾을 수 없습니다." });
    expect(opsOf(0, "eq")).toEqual([["id", 7], ["owner_id", ownerId]]);
    expect(mock.state.calls).toHaveLength(1);
    expect(namesOf(0)).not.toContain("update");
    expect(namesOf(0)).not.toContain("delete");
  }
});

test("private → protected로 바꿀 때 password가 없으면 400이고 update하지 않는다", async () => {
  mock.state.results = [ok(recordRow())];
  await expect(
    records.updateRecord(ownerId, "7", { visibility: "protected" }),
  ).rejects.toMatchObject({ statusCode: 400 });
  expect(tables()).toEqual(["records"]);
  expect(namesOf(0)).not.toContain("update");
});

test("이미 protected인 글은 password 없이 수정하면 기존 해시를 유지하고, public으로 바꾸면 해시를 지운다", async () => {
  const hashed = recordRow({ visibility: "protected", password_hash: "scrypt$aa$bb" });
  mock.state.results = [ok(hashed), ok(hashed)];
  await records.updateRecord(ownerId, "7", { visibility: "protected", body: "수정" });
  expect(opsOf(1, "update")[0][0]).toEqual({
    body: "수정",
    visibility: "protected",
    password_hash: "scrypt$aa$bb",
  });
  expect(opsOf(1, "eq")).toEqual([["id", 7], ["owner_id", ownerId]]);

  mock.reset();
  mock.state.results = [ok(hashed), ok(recordRow({ visibility: "public" }))];
  const result = await records.updateRecord(ownerId, "7", { visibility: "public" });
  expect(opsOf(1, "update")[0][0]).toEqual({ visibility: "public", password_hash: null });
  expect(result).not.toHaveProperty("passwordHash");
});

test("수정 응답에 password_hash를 넣지 않는다(비밀번호 변경 포함)", async () => {
  const hashed = recordRow({ visibility: "protected", password_hash: "scrypt$aa$bb" });
  mock.state.results = [ok(hashed), ok(hashed)];
  const result = await records.updateRecord(ownerId, "7", { password: "newpass" });
  const update = opsOf(1, "update")[0][0] as { password_hash: string };
  expect(update.password_hash).not.toBe("scrypt$aa$bb");
  await expect(verifyPassword("newpass", update.password_hash)).resolves.toBe(true);
  expect(JSON.stringify(result)).not.toMatch(/password|scrypt/i);
});

test("세션·일정 연결을 모두 해제하는 수정은 400이다", async () => {
  mock.state.results = [ok(recordRow())];
  await expect(
    records.updateRecord(ownerId, "7", { sessionId: null }),
  ).rejects.toMatchObject({ statusCode: 400 });
  expect(namesOf(0)).not.toContain("update");
});

// ───────────── 공개 열람·비밀번호 해제 ─────────────
const app = createApp();
const publicRow = (patch: Record<string, unknown> = {}) => {
  const { owner_id: _owner, password_hash: _hash, ...row } = recordRow({ visibility: "public", ...patch });
  return row;
};
const leaks = /owner|password|scrypt/i;

test("공개 목록은 public·protected만 조회하고 password_hash·owner_id 열을 읽지 않는다", async () => {
  mock.state.results = [ok([publicRow(), publicRow({ id: 8, visibility: "protected", body: "비밀 본문" })])];
  const result = await records.listPublicRecords({ session: "1" });
  expect(opsOf(0, "select")[0][0]).not.toMatch(/owner_id|password_hash|\*/);
  expect(opsOf(0, "in")).toEqual([["visibility", ["public", "protected"]]]);
  expect(opsOf(0, "eq")).toEqual([["session_id", 1]]);
  expect(result[0]).toMatchObject({ id: 7, locked: false, body: "1회차 기록" });
  expect(result[1]).toEqual(expect.objectContaining({ id: 8, locked: true }));
  expect(result[1]).not.toHaveProperty("body");
  expect(JSON.stringify(result)).not.toMatch(leaks);
  expect(JSON.stringify(result)).not.toContain("비밀 본문");
  // 세션 종료 여부를 보지 않으므로 세션 테이블을 조회하지 않습니다.
  expect(tables()).toEqual(["records"]);
});

test("공개 목록 검색은 public 글 본문에서만 한다(보호글 본문이 검색으로 드러나지 않음)", async () => {
  mock.state.results = [ok([])];
  await records.listPublicRecords({ q: "보스" });
  expect(opsOf(0, "eq")).toEqual([["visibility", "public"]]);
});

test("private 글(또는 없는 글)은 공개 상세·해제에서 404다", async () => {
  mock.state.results = [ok(null)];
  await expect(records.getPublicRecord("7")).rejects.toMatchObject({ statusCode: 404 });
  expect(opsOf(0, "in")).toEqual([["visibility", ["public", "protected"]]]);
  mock.reset();
  mock.state.results = [ok(null)];
  await expect(records.unlockRecord("7", { password: "secret1" })).rejects.toMatchObject({
    statusCode: 404,
  });
  expect(mock.state.calls).toHaveLength(1);
});

test("protected 공개 상세는 본문 없이 locked:true만 준다", async () => {
  mock.state.results = [ok(publicRow({ visibility: "protected", body: "비밀 본문" }))];
  const result = await records.getPublicRecord("7");
  expect(result).toEqual({
    id: 7, sessionId: 1, eventId: null, visibility: "protected", createdAt: "", updatedAt: "", locked: true,
  });
});

test("비밀번호가 틀리면 403, 맞으면 그 글의 본문을 준다", async () => {
  const hash = await hashPassword("secret1");
  const locked = publicRow({ visibility: "protected", body: "비밀 본문" });
  mock.state.results = [ok(locked), ok({ password_hash: hash })];
  await expect(records.unlockRecord("7", { password: "wrong" })).rejects.toMatchObject({
    statusCode: 403,
  });
  mock.reset();
  mock.state.results = [ok(locked), ok({ password_hash: hash })];
  const result = await records.unlockRecord("7", { password: "secret1" });
  expect(result).toMatchObject({ id: 7, locked: false, body: "비밀 본문" });
  expect(opsOf(1, "eq")).toEqual([["id", 7], ["visibility", "protected"]]);
  expect(JSON.stringify(result)).not.toMatch(leaks);
});

test("해제 요청에 password가 없으면 400이고 DB를 호출하지 않는다", async () => {
  await expect(records.unlockRecord("7", {})).rejects.toMatchObject({ statusCode: 400 });
  expect(mock.state.calls).toHaveLength(0);
});

test("비회원(Authorization 없음)도 공개 목록·상세·해제를 쓸 수 있다", async () => {
  // mock.client에는 auth가 없으므로, 인증을 시도했다면 오류가 났을 것입니다.
  mock.state.results = [ok([publicRow()])];
  const listed = await request(app).get("/api/records/public?session=1");
  expect(listed.status).toBe(200);
  expect(listed.headers["cache-control"]).toBe("no-store");
  expect(listed.body).toEqual({ success: true, data: [expect.objectContaining({ id: 7, body: "1회차 기록" })] });

  mock.state.results = [ok(null)];
  const hidden = await request(app).get("/api/records/public/7");
  expect(hidden.status).toBe(404);
  expect(hidden.body).toMatchObject({ success: false, error: { message: "기록을 찾을 수 없습니다." } });

  const hash = await hashPassword("secret1");
  mock.state.results = [ok(publicRow({ visibility: "protected" })), ok({ password_hash: hash })];
  const wrong = await request(app).post("/api/records/7/unlock").send({ password: "nope" });
  expect(wrong.status).toBe(403);

  mock.state.results = [ok(publicRow({ visibility: "protected" })), ok({ password_hash: hash })];
  const unlocked = await request(app).post("/api/records/7/unlock").send({ password: "secret1" });
  expect(unlocked.status).toBe(200);
  expect(unlocked.body.data).toMatchObject({ locked: false, body: "1회차 기록" });
  expect(JSON.stringify(unlocked.body)).not.toMatch(leaks);
});

test("비밀번호 해제는 IP당 1분에 20번을 넘으면 429다", async () => {
  for (let i = 0; i < 20; i += 1) {
    const result = await request(app).post("/api/records/7/unlock").send({});
    expect(result.status).toBe(400);
  }
  const blocked = await request(app).post("/api/records/7/unlock").send({});
  expect(blocked.status).toBe(429);
  expect(blocked.headers["retry-after"]).toBeDefined();
});

test("본인 기록 관리 주소는 여전히 로그인이 필요하다", async () => {
  expect((await request(app).get("/api/records")).status).toBe(401);
  expect((await request(app).get("/api/records/7")).status).toBe(401);
});

// ───────────── 공개 프로필의 공개 기록 ─────────────
test("프로필 공개 기록은 owner·public 조건으로만 읽고 세션에만 연결된 기록도 세션 이름과 함께 준다", async () => {
  mock.state.results = [
    ok([
      publicRow({ id: 7, session_id: 3, event_id: null, body: "세션에만 연결된 기록" }),
      publicRow({ id: 8, session_id: null, event_id: 5, body: "일정 기록" }),
      publicRow({ id: 9, session_id: 4, event_id: 6, body: "세션·일정 기록" }),
    ]),
    ok([{ id: 3, title: "검은 별 아래에서" }, { id: 4, title: "단편" }]),
  ];
  const result = await records.listOwnerPublicRecords(ownerId);
  expect(tables()).toEqual(["records", "sessions"]);
  expect(opsOf(0, "select")[0][0]).not.toMatch(/owner_id|password_hash|\*/);
  expect(opsOf(0, "eq")).toEqual([["owner_id", ownerId], ["visibility", "public"]]);
  expect(namesOf(0)).not.toContain("in"); // protected를 함께 읽는 공개 목록과 달리 public만
  // 세션 이름도 같은 owner의 세션에서만 찾습니다(다른 사용자 세션 이름이 섞이지 않음).
  expect(opsOf(1, "eq")).toEqual([["owner_id", ownerId]]);
  expect(opsOf(1, "in")).toEqual([["id", [3, 4]]]);
  expect(result.map((r) => [r.id, r.sessionTitle])).toEqual([[7, "검은 별 아래에서"], [8, null], [9, "단편"]]);
  // 기존 공개 기록 응답 필드는 그대로 있고 sessionTitle만 추가됩니다.
  expect(result[0]).toEqual({
    id: 7, sessionId: 3, eventId: null, visibility: "public", createdAt: expect.any(String), updatedAt: expect.any(String),
    locked: false, body: "세션에만 연결된 기록", sessionTitle: "검은 별 아래에서",
  });
  expect(JSON.stringify(result)).not.toMatch(leaks);
});

test("프로필 공개 기록에는 보호·비공개 글이 잠긴 형태로도 들어가지 않는다", async () => {
  // DB 조건이 public이지만, 혹시 다른 행이 와도 응답에서 한 번 더 걸러지는지 확인합니다.
  mock.state.results = [
    ok([
      publicRow({ id: 1, session_id: 3, body: "공개 본문" }),
      publicRow({ id: 2, session_id: 3, visibility: "protected", body: "보호 본문" }),
      publicRow({ id: 3, session_id: 3, visibility: "private", body: "비공개 본문" }),
    ]),
    ok([{ id: 3, title: "세션" }]),
  ];
  const result = await records.listOwnerPublicRecords(ownerId);
  expect(result.map((r) => r.id)).toEqual([1]);
  expect(JSON.stringify(result)).not.toMatch(/보호 본문|비공개 본문|locked":true/);
});

test("프로필 공개 기록이 없거나 세션 연결이 없으면 세션 테이블을 읽지 않는다", async () => {
  mock.state.results = [ok([])];
  expect(await records.listOwnerPublicRecords(ownerId)).toEqual([]);
  expect(tables()).toEqual(["records"]);
  mock.reset();
  mock.state.results = [ok([publicRow({ id: 2, session_id: null, event_id: 5 })])];
  expect((await records.listOwnerPublicRecords(ownerId))[0]).toMatchObject({ id: 2, sessionTitle: null });
  expect(tables()).toEqual(["records"]);
});
