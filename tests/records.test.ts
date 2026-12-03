jest.mock("../src/config/supabase", () => ({
  ...jest.requireActual("../src/config/supabase"),
  getSupabase: jest.fn(),
}));
import { getSupabase } from "../src/config/supabase";
import * as records from "../src/services/records.service";
import { verifyPassword } from "../src/utils/password";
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
