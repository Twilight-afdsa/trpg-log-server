jest.mock("../src/config/supabase", () => ({
  ...jest.requireActual("../src/config/supabase"),
  getSupabase: jest.fn(),
}));
import { getSupabase } from "../src/config/supabase";
import { requireOwned, requireOwnedRefs } from "../src/services/ownership.service";

const ownerId = "11111111-1111-4111-8111-111111111111";
const query = {
  select: jest.fn().mockReturnThis(),
  eq: jest.fn().mockReturnThis(),
  maybeSingle: jest.fn(),
};
const client = { from: jest.fn(() => query) };
beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(getSupabase)
    .mockReturnValue(client as unknown as ReturnType<typeof getSupabase>);
});

test("requireOwned는 id와 owner_id를 둘 다 조건으로 걸고 행을 돌려준다", async () => {
  const row = { id: 3, owner_id: ownerId, title: "캠페인" };
  query.maybeSingle.mockResolvedValue({ data: row, error: null });
  await expect(requireOwned("sessions", 3, ownerId)).resolves.toEqual(row);
  expect(client.from).toHaveBeenCalledWith("sessions");
  expect(query.eq).toHaveBeenCalledWith("id", 3);
  expect(query.eq).toHaveBeenCalledWith("owner_id", ownerId);
});

test("requireOwned는 없거나 남의 행이면 404로 응답한다", async () => {
  query.maybeSingle.mockResolvedValue({ data: null, error: null });
  await expect(requireOwned("events", 9, ownerId)).rejects.toMatchObject({
    statusCode: 404,
    message: "일정을 찾을 수 없습니다.",
  });
});

test("requireOwned는 DB 오류를 throwDatabaseError로 넘긴다", async () => {
  query.maybeSingle.mockResolvedValue({
    data: null,
    error: { code: "22P02", message: "invalid input syntax" },
  });
  await expect(requireOwned("records", 1, ownerId)).rejects.toMatchObject({
    statusCode: 400,
  });
});

test("requireOwnedRefs는 지정한 세션·카테고리만 확인한다", async () => {
  query.maybeSingle.mockResolvedValue({ data: { id: 1 }, error: null });
  await requireOwnedRefs(ownerId, { sessionId: 1, categoryId: 2 });
  expect(client.from).toHaveBeenCalledWith("sessions");
  expect(client.from).toHaveBeenCalledWith("categories");
  expect(query.eq).toHaveBeenCalledWith("owner_id", ownerId);

  client.from.mockClear();
  await requireOwnedRefs(ownerId, { sessionId: null, categoryId: undefined });
  expect(client.from).not.toHaveBeenCalled();
});

test("requireOwnedRefs는 남의 카테고리면 404로 응답한다", async () => {
  query.maybeSingle
    .mockResolvedValueOnce({ data: { id: 1 }, error: null })
    .mockResolvedValueOnce({ data: null, error: null });
  await expect(
    requireOwnedRefs(ownerId, { sessionId: 1, categoryId: 99 }),
  ).rejects.toMatchObject({ statusCode: 404, message: "카테고리를 찾을 수 없습니다." });
});
