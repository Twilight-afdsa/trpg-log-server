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
test("다른 사용자 프로필은 id·이름·이미지 열만 읽고 돌려주며, 없거나 비활성이면 404다", async () => {
  query.maybeSingle.mockResolvedValueOnce({
    data: { id: actor.id, name: "실제 사용자", avatar: "a.png", email: "leak@example.test" },
    error: null,
  });
  await expect(users.getPublicProfile(actor.id)).resolves.toEqual({
    id: actor.id,
    name: "실제 사용자",
    avatar: "a.png",
  });
  expect(query.select).toHaveBeenCalledWith("id,name,avatar");
  expect(query.eq).toHaveBeenCalledWith("is_active", true);
  query.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
  await expect(users.getPublicProfile(actor.id)).rejects.toMatchObject({ statusCode: 404 });
  await expect(users.getPublicProfile("not-a-uuid")).rejects.toMatchObject({ statusCode: 400 });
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
