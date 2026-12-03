jest.mock("../src/config/supabase", () => ({
  ...jest.requireActual("../src/config/supabase"),
  getSupabase: jest.fn(),
}));
import { getSupabase, throwDatabaseError } from "../src/config/supabase";
import * as users from "../src/services/users.service";
import type { AppUser } from "../src/types/auth.types";

const query = {
  select: jest.fn().mockReturnThis(),
  insert: jest.fn().mockReturnThis(),
  update: jest.fn().mockReturnThis(),
  delete: jest.fn().mockReturnThis(),
  eq: jest.fn().mockReturnThis(),
  single: jest.fn(),
  maybeSingle: jest.fn(),
};
const client = { from: jest.fn(() => query), rpc: jest.fn() };
const actor: AppUser = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "real@example.test",
  name: "실제 사용자",
  avatar: "",
  provider: "email",
  userType: "user",
  isActive: true,
  mainRule: "",
  playRole: "both",
  platforms: [],
  bio: "",
  isPublic: false,
  createdAt: "",
  updatedAt: "",
};
beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(getSupabase)
    .mockReturnValue(client as unknown as ReturnType<typeof getSupabase>);
});
test("프로필 수정으로 역할·활성 상태를 변경할 수 없다", async () => {
  query.single.mockResolvedValue({
    data: { id: actor.id, name: "변경", user_type: "user", is_active: true },
    error: null,
  });
  await users.updateProfile(actor.id, {
    name: "변경",
    userType: "admin",
    user_type: "admin",
    is_active: false,
  });
  expect(query.update).toHaveBeenCalledWith({ name: "변경" });
});
test("프로필 수정은 role·isActive·is_active 본문을 무시하고 이름·이미지만 바꾼다", async () => {
  query.single.mockResolvedValue({
    data: { id: actor.id, name: "새 이름", avatar: "https://img.test/a.png", user_type: "user", is_active: true },
    error: null,
  });
  const result = await users.updateProfile(actor.id, {
    name: "새 이름",
    avatar: "https://img.test/a.png",
    role: "admin",
    userType: "admin",
    isActive: false,
    is_active: false,
  });
  expect(query.update).toHaveBeenCalledWith({ name: "새 이름", avatar: "https://img.test/a.png" });
  expect(query.eq).toHaveBeenCalledWith("id", actor.id);
  expect(result).toMatchObject({ userType: "user", isActive: true });
});
test("role만 보낸 프로필 수정은 400이고 DB를 바꾸지 않는다", async () => {
  await expect(users.updateProfile(actor.id, { role: "admin", is_active: false })).rejects.toMatchObject({
    statusCode: 400,
  });
  expect(query.update).not.toHaveBeenCalled();
});
const other = "22222222-2222-4222-8222-222222222222";
const publicColumns = "id,name,avatar,main_rule,play_role,platforms,bio";
const cardRow = {
  id: other, name: "친구", avatar: "a.png", main_rule: "CoC", play_role: "gm", platforms: ["디스코드"], bio: "안녕",
};
test("비회원이 공개 계정을 조회하면 공개 열만 읽고 돌려준다", async () => {
  // 혹시 DB가 비공개 열을 돌려주더라도 응답에는 들어가지 않아야 합니다.
  query.maybeSingle.mockResolvedValueOnce({
    data: { ...cardRow, email: "leak@example.test", user_type: "admin", is_active: true, is_public: true, provider: "google" },
    error: null,
  });
  const result = await users.getPublicProfile(other);
  expect(result).toEqual({
    id: other, name: "친구", avatar: "a.png", mainRule: "CoC", playRole: "gm", platforms: ["디스코드"], bio: "안녕",
  });
  expect(JSON.stringify(result)).not.toMatch(/email|leak|user_?type|is_?active|is_?public|provider|admin/i);
  expect(query.select).toHaveBeenCalledWith(publicColumns);
  expect(query.eq.mock.calls).toEqual([["id", other], ["is_public", true], ["is_active", true]]);
});
test("비공개·비활성·없는 계정은 남(비회원 포함)이 조회하면 404, 잘못된 id는 400이다", async () => {
  query.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
  await expect(users.getPublicProfile(other)).rejects.toMatchObject({ statusCode: 404 });
  query.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
  await expect(users.getPublicProfile(other, actor.id)).rejects.toMatchObject({ statusCode: 404 });
  expect(query.eq).toHaveBeenCalledWith("is_public", true);
  await expect(users.getPublicProfile("not-a-uuid")).rejects.toMatchObject({ statusCode: 400 });
});
test("본인은 비공개 계정이어도 자기 공개 프로필을 볼 수 있다(비공개 열은 여전히 제외)", async () => {
  query.maybeSingle.mockResolvedValueOnce({ data: { ...cardRow, id: actor.id }, error: null });
  const result = await users.getPublicProfile(actor.id, actor.id);
  expect(result).toMatchObject({ id: actor.id, name: "친구" });
  expect(query.eq.mock.calls).toEqual([["id", actor.id]]);
  expect(query.select).toHaveBeenCalledWith(publicColumns);
  expect(result).not.toHaveProperty("email");
  expect(result).not.toHaveProperty("isPublic");
});
test("계정 비활성화는 RPC로 처리하고, 마지막 활성 관리자면 409이며 프로필을 다시 읽지 않는다", async () => {
  client.rpc.mockResolvedValueOnce({ data: null, error: { message: "LAST_ADMIN", code: "P0001" } });
  await expect(users.setUserActive(actor.id, { isActive: false })).rejects.toMatchObject({
    statusCode: 409,
  });
  expect(client.rpc).toHaveBeenCalledWith("deactivate_foodmap_account", { p_user_id: actor.id });
  expect(client.from).not.toHaveBeenCalled();

  client.rpc.mockResolvedValueOnce({ data: null, error: null });
  query.maybeSingle.mockResolvedValueOnce({
    data: { id: actor.id, name: "n", user_type: "user", is_active: false },
    error: null,
  });
  await expect(users.setUserActive(actor.id, { isActive: false })).resolves.toMatchObject({
    isActive: false,
  });
  expect(query.update).not.toHaveBeenCalled();
});
test("계정 재활성화는 is_active만 true로 바꾼다", async () => {
  query.maybeSingle.mockResolvedValueOnce({
    data: { id: actor.id, name: "n", user_type: "user", is_active: true },
    error: null,
  });
  await expect(users.setUserActive(actor.id, { isActive: true, userType: "admin" })).resolves.toMatchObject({
    isActive: true,
    userType: "user",
  });
  expect(query.update).toHaveBeenCalledWith({ is_active: true });
  expect(client.rpc).not.toHaveBeenCalled();
});
test("활성 상태 변경은 isActive가 true/false가 아니면 400이다", async () => {
  for (const body of [{}, { isActive: "false" }, { isActive: 0 }])
    await expect(users.setUserActive(actor.id, body)).rejects.toMatchObject({ statusCode: 400 });
  expect(client.rpc).not.toHaveBeenCalled();
});
test("프로필 수정은 F20 확장 항목을 검증해 저장하고 role·is_active는 계속 무시한다", async () => {
  query.single.mockResolvedValue({
    data: { id: actor.id, name: "n", user_type: "user", is_active: true, platforms: ["디스코드", "코코포리아"] },
    error: null,
  });
  await users.updateProfile(actor.id, {
    mainRule: " CoC 7판 ",
    playRole: "gm",
    platforms: [" 디스코드 ", "코코포리아", "", "디스코드"],
    bio: "안녕하세요",
    isPublic: true,
    role: "admin",
    userType: "admin",
    is_active: false,
    isActive: false,
  });
  expect(query.update).toHaveBeenCalledWith({
    main_rule: "CoC 7판",
    play_role: "gm",
    platforms: ["디스코드", "코코포리아"],
    bio: "안녕하세요",
    is_public: true,
  });
});
test.each([
  [{ playRole: "both-ish" }],
  [{ platforms: "디스코드" }],
  [{ platforms: [1] }],
  [{ platforms: Array.from({ length: 11 }, (_, i) => `p${i}`) }],
  [{ bio: "가".repeat(2001) }],
  [{ isPublic: "true" }],
  [{ mainRule: 7 }],
])("프로필 확장 항목이 잘못되면 400이고 DB를 바꾸지 않는다: %j", async (body) => {
  await expect(users.updateProfile(actor.id, body)).rejects.toMatchObject({ statusCode: 400 });
  expect(query.update).not.toHaveBeenCalled();
});
test("관리자 사용자 목록은 비활성 계정도 포함하고 isActive로 구분한다", async () => {
  const list = { ...query, order: jest.fn() };
  client.from.mockReturnValueOnce(list);
  list.order.mockResolvedValue({
    data: [
      { id: "a", name: "활성", user_type: "admin", is_active: true },
      { id: "b", name: "비활성", user_type: "user", is_active: false },
    ],
    error: null,
  });
  const result = await users.getAllUsers();
  expect(list.eq).not.toHaveBeenCalled();
  expect(result.map((u) => [u.id, u.isActive])).toEqual([["a", true], ["b", false]]);
});
test("마지막 관리자 변경은 409를 반환한다", async () => {
  client.rpc.mockResolvedValueOnce({
    data: null,
    error: { message: "LAST_ADMIN", code: "P0001" },
  });
  await expect(
    users.changeUserType(actor.id, { userType: "user" }),
  ).rejects.toMatchObject({ statusCode: 409 });
});
// schema.sql의 함수·트리거 오류와 PostgreSQL 오류 번호를 HTTP 상태로 바꿉니다.
test.each([
  ["SESSION_NOT_FOUND", "P0001", 404],
  ["CATEGORY_NOT_FOUND", "P0001", 404],
  ["POLL_NOT_FOUND", "P0001", 404],
  ["USER_NOT_FOUND", "P0001", 404],
  ["NOT_OWNER", "42501", 403],
  ["OWNER_NOT_ACTIVE", "42501", 403],
  ["POLL_NOT_OPEN", "P0001", 409],
  ["EVENT_HAS_RECORDS", "P0001", 409],
  ["LAST_ADMIN", "P0001", 409],
  ["INACTIVE_USER", "P0001", 409],
  ["INVALID_ITEMS", "23514", 400],
  ["duplicate key value", "23505", 409],
  ['invalid input syntax for type date: "2026-13"', "22007", 400],
  ["date/time field value out of range", "22008", 400],
  ["connection refused", undefined, 503],
])("DB 오류 %s(%s)는 %i로 응답한다", (message, code, status) => {
  const spy = jest.spyOn(console, "error").mockImplementation(() => {});
  expect(() => throwDatabaseError({ message, code })).toThrow(
    expect.objectContaining({ statusCode: status }),
  );
  spy.mockRestore();
});
