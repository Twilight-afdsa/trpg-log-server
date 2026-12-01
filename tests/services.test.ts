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
