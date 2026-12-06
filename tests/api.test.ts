jest.mock("../src/config/supabase", () => ({
  ...jest.requireActual("../src/config/supabase"),
  getSupabase: jest.fn(),
}));
jest.mock("../src/services/users.service");
jest.mock("../src/services/categories.service");
jest.mock("../src/services/sessions.service");
jest.mock("../src/services/events.service");
jest.mock("../src/services/polls.service");
jest.mock("../src/services/records.service");
import request from "supertest";
import createApp from "../src/app";
import { getSupabase } from "../src/config/supabase";
import * as users from "../src/services/users.service";
import * as categories from "../src/services/categories.service";
import * as sessions from "../src/services/sessions.service";
import * as events from "../src/services/events.service";
import * as polls from "../src/services/polls.service";
import * as records from "../src/services/records.service";
import HttpError from "../src/utils/httpError";
import { resetRateLimits } from "../src/middleware/rateLimit.middleware";
import type { ProfileRow } from "../src/types/database.types";

const profile: ProfileRow = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "user@example.test",
  name: "사용자",
  avatar: "",
  provider: "email",
  user_type: "user",
  is_active: true,
  main_rule: "",
  play_role: "both",
  platforms: [],
  bio: "",
  is_public: false,
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
};
const profileQuery = {
  select: jest.fn().mockReturnThis(),
  eq: jest.fn().mockReturnThis(),
  maybeSingle: jest.fn(),
};
const client = {
  auth: { getUser: jest.fn() },
  from: jest.fn(() => profileQuery),
};
const app = createApp();
beforeEach(() => {
  jest.clearAllMocks();
  resetRateLimits();
  jest
    .mocked(getSupabase)
    .mockReturnValue(client as unknown as ReturnType<typeof getSupabase>);
  client.auth.getUser.mockResolvedValue({
    data: { user: { id: profile.id } },
    error: null,
  });
  profileQuery.maybeSingle.mockResolvedValue({
    data: { ...profile },
    error: null,
  });
});
const adminRoutes: [string, string][] = [
  ["get", "/api/users/all"],
  ["put", `/api/users/${profile.id}/type`],
  ["put", `/api/users/${profile.id}/active`],
];
test.each(adminRoutes)("비로그인 %s %s 요청은 401", async (method, url) => {
  const result = await request(app)[method as "get"](url);
  expect(result.status).toBe(401);
  expect(getSupabase).not.toHaveBeenCalled();
});
test.each(adminRoutes)("일반 사용자 %s %s 요청은 403", async (method, url) => {
  const result = await request(app)
    [method as "get"](url)
    .set("Authorization", "Bearer user-token");
  expect(result.status).toBe(403);
});
test.each(adminRoutes)(
  "관리자 %s %s 요청은 컨트롤러로 전달",
  async (method, url) => {
    profileQuery.maybeSingle.mockResolvedValue({
      data: { ...profile, user_type: "admin" },
      error: null,
    });
    const result = await request(app)
      [method as "get"](url)
      .set("Authorization", "Bearer admin-token")
      .send({ status: "rejected", userType: "user" });
    expect([200, 201, 204]).toContain(result.status);
  },
);
test("health는 인증을 요구하지 않는다", async () => {
  expect((await request(app).get("/health")).body).toEqual({ status: "ok" });
  expect(client.auth.getUser).not.toHaveBeenCalled();
});
// [이론: JWT 검증] 아래 대역은 Auth의 검증 실패를 가정해 HTTP 처리를 확인합니다.
// 실제 JWT의 서명을 변조하거나 만료 시각을 지나서 보내는 실험은 아닙니다.
test("만료·위조 토큰, 비활성 계정, 누락 프로필을 거절한다", async () => {
  client.auth.getUser.mockResolvedValueOnce({
    data: { user: null },
    error: { status: 401 },
  });
  expect(
    (
      await request(app)
        .get("/api/auth/me")
        .set("Authorization", "Bearer invalid")
    ).status,
  ).toBe(401);
  profileQuery.maybeSingle.mockResolvedValueOnce({
    data: { ...profile, is_active: false },
    error: null,
  });
  expect(
    (
      await request(app)
        .get("/api/auth/me")
        .set("Authorization", "Bearer token")
    ).status,
  ).toBe(403);
  profileQuery.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
  expect(
    (
      await request(app)
        .get("/api/auth/me")
        .set("Authorization", "Bearer token")
    ).status,
  ).toBe(403);
});
test("인증 서버 장애는 로그인 오류와 구별한다", async () => {
  client.auth.getUser.mockResolvedValueOnce({
    data: { user: null },
    error: { status: 503 },
  });
  expect(
    (
      await request(app)
        .get("/api/auth/me")
        .set("Authorization", "Bearer token")
    ).status,
  ).toBe(503);
  client.auth.getUser.mockResolvedValueOnce({
    data: { user: null },
    error: { name: "AuthRetryableFetchError", status: 0 },
  });
  expect(
    (
      await request(app)
        .get("/api/auth/me")
        .set("Authorization", "Bearer token")
    ).status,
  ).toBe(503);
});
test("프로필 응답에는 UUID와 camelCase 역할이 있다", async () => {
  const response = await request(app)
    .get("/api/auth/me")
    .set("Authorization", "Bearer token");
  expect(response.body.data.user).toMatchObject({
    id: profile.id,
    userType: "user",
    isActive: true,
    mainRule: "",
    playRole: "both",
    platforms: [],
    bio: "",
    isPublic: false,
  });
  expect(response.body.data.user).not.toHaveProperty("password");
  expect(client.auth.getUser).toHaveBeenCalledWith("token");
});
test("프로필 수정은 검증한 사용자로 서비스를 호출한다", async () => {
  await request(app)
    .put("/api/users/profile")
    .set("Authorization", "Bearer token")
    .send({ name: "이름" });
  expect(users.updateProfile).toHaveBeenCalledWith(profile.id, {
    name: "이름",
  });
});
test("공개 프로필은 비회원도 조회하고, 로그인했다면 본인 판단용으로 조회자 ID를 넘긴다", async () => {
  const other = "22222222-2222-4222-8222-222222222222";
  const card = { id: other, name: "친구", avatar: "", mainRule: "CoC", playRole: "gm" as const, platforms: [], bio: "" };
  const publicRecord = {
    id: 7, sessionId: 3, eventId: null, visibility: "public" as const, createdAt: "", updatedAt: "",
    locked: false as const, body: "세션 기록", sessionTitle: "검은 별 아래에서",
  };
  jest.mocked(users.getPublicProfile).mockResolvedValue(card);
  jest.mocked(records.listOwnerPublicRecords).mockResolvedValue([publicRecord]);
  const guest = await request(app).get(`/api/profiles/${other}`);
  expect(guest.status).toBe(200);
  expect(guest.headers["cache-control"]).toBe("no-store");
  // 기존 user 필드는 그대로이고 records만 추가됩니다. 기록은 조회한 프로필 ID(owner)로 찾습니다.
  expect(guest.body).toEqual({ success: true, data: { user: card, records: [publicRecord] } });
  expect(users.getPublicProfile).toHaveBeenLastCalledWith(other, undefined);
  expect(records.listOwnerPublicRecords).toHaveBeenLastCalledWith(other);
  expect(client.auth.getUser).not.toHaveBeenCalled();

  await request(app).get(`/api/profiles/${profile.id}`).set("Authorization", "Bearer token");
  expect(users.getPublicProfile).toHaveBeenLastCalledWith(profile.id, profile.id);

  jest.mocked(users.getPublicProfile).mockRejectedValue(new HttpError(404, "사용자를 찾을 수 없습니다."));
  jest.mocked(records.listOwnerPublicRecords).mockClear();
  const hidden = await request(app).get(`/api/profiles/${other}`);
  expect(hidden.status).toBe(404);
  expect(records.listOwnerPublicRecords).not.toHaveBeenCalled();
  expect(hidden.body).toMatchObject({ success: false, error: { message: "사용자를 찾을 수 없습니다." } });
});
test("공개 프로필 조회는 IP당 1분에 60번을 넘으면 429다", async () => {
  const other = "22222222-2222-4222-8222-222222222222";
  jest.mocked(users.getPublicProfile).mockResolvedValue({
    id: other, name: "친구", avatar: "", mainRule: "", playRole: "both", platforms: [], bio: "",
  });
  jest.mocked(records.listOwnerPublicRecords).mockResolvedValue([]);
  for (let i = 0; i < 60; i += 1)
    expect((await request(app).get(`/api/profiles/${other}`)).status).toBe(200);
  expect((await request(app).get(`/api/profiles/${other}`)).status).toBe(429);
});
test("비활성 계정은 프로필 조회·수정·관리자 API 모두 403이고 서비스를 호출하지 않는다", async () => {
  profileQuery.maybeSingle.mockResolvedValue({
    data: { ...profile, user_type: "admin", is_active: false },
    error: null,
  });
  const calls: [string, string][] = [
    ["get", `/api/profiles/${profile.id}`],
    ["put", "/api/users/profile"],
    ["put", `/api/users/${profile.id}/active`],
  ];
  for (const [method, url] of calls) {
    const result = await request(app)[method as "get"](url).set("Authorization", "Bearer token");
    expect(result.status).toBe(403);
    expect(result.body).toMatchObject({ error: { message: "비활성화된 계정입니다." } });
  }
  expect(users.getPublicProfile).not.toHaveBeenCalled();
  expect(users.updateProfile).not.toHaveBeenCalled();
  expect(users.setUserActive).not.toHaveBeenCalled();
});
test("관리자의 활성 상태 변경에서 마지막 관리자 409가 그대로 응답된다", async () => {
  profileQuery.maybeSingle.mockResolvedValue({ data: { ...profile, user_type: "admin" }, error: null });
  jest
    .mocked(users.setUserActive)
    .mockRejectedValue(new HttpError(409, "마지막 관리자의 권한을 해제하거나 계정을 비활성화할 수 없습니다."));
  const result = await request(app)
    .put(`/api/users/${profile.id}/active`)
    .set("Authorization", "Bearer admin-token")
    .send({ isActive: false });
  expect(result.status).toBe(409);
  expect(users.setUserActive).toHaveBeenCalledWith(profile.id, { isActive: false });
});
test("모든 응답(성공·404·사전 요청)에 X-Robots-Tag가 붙고 본문 형식은 그대로다", async () => {
  const expected = "noindex, nofollow, noai, noimageai";
  const health = await request(app).get("/health");
  expect(health.headers["x-robots-tag"]).toBe(expected);
  expect(health.body).toEqual({ status: "ok" });
  const missing = await request(app).get("/api/nothing-here");
  expect(missing.status).toBe(404);
  expect(missing.headers["x-robots-tag"]).toBe(expected);
  expect(missing.body).toMatchObject({ error: { message: "Resource not found" } });
  const preflight = await request(app)
    .options("/api/users/all")
    .set("Origin", "http://localhost:5173")
    .set("Access-Control-Request-Method", "GET");
  expect(preflight.status).toBe(204);
  expect(preflight.headers["x-robots-tag"]).toBe(expected);
});
test("CORS는 허용한 클라이언트의 Authorization 사전 요청을 허용한다", async () => {
  const response = await request(app)
    .options("/api/users/all")
    .set("Origin", "http://localhost:5173")
    .set("Access-Control-Request-Method", "GET")
    .set("Access-Control-Request-Headers", "authorization");
  expect(response.status).toBe(204);
  expect(response.headers["access-control-allow-headers"]).toContain(
    "Authorization",
  );
  expect(response.headers["access-control-allow-credentials"]).toBeUndefined();
});
test("로그인은 Auth에 맡기고 등록되지 않은 작업은 404로 응답한다", async () => {
  expect((await request(app).post("/api/auth/login")).status).toBe(404);
  // 맛집·제보 API는 제거되었습니다.
  expect((await request(app).get("/api/restaurants")).status).toBe(404);
  expect((await request(app).post("/api/submissions")).status).toBe(404);
});

const ownerRoutes: [string, string][] = [
  ["get", "/api/categories"],
  ["post", "/api/categories"],
  ["patch", "/api/categories/1"],
  ["delete", "/api/categories/1"],
  ["get", "/api/sessions"],
  ["get", "/api/sessions/1"],
  ["post", "/api/sessions"],
  ["patch", "/api/sessions/1"],
  ["delete", "/api/sessions/1"],
  ["post", "/api/sessions/1/end"],
  ["get", "/api/events?from=2026-12-01&to=2026-12-31"],
  ["post", "/api/events"],
  ["post", "/api/events/bulk"],
  ["post", "/api/events/recurring"],
  ["patch", "/api/events/1?scope=all"],
  ["patch", "/api/events/1"],
  ["patch", "/api/events/1/status"],
  ["delete", "/api/events/1"],
  ["get", "/api/events/1"],
  ["get", "/api/polls"],
  ["get", "/api/polls/1"],
  ["post", "/api/polls"],
  ["patch", "/api/polls/1"],
  ["delete", "/api/polls/1"],
  ["post", "/api/polls/1/confirm"],
  ["get", "/api/records"],
  ["get", "/api/records/1"],
  ["post", "/api/records"],
  ["patch", "/api/records/1"],
  ["delete", "/api/records/1"],
];
test.each(ownerRoutes)("비로그인 %s %s 요청은 401이고 DB를 호출하지 않는다", async (method, url) => {
  const result = await request(app)[method as "get"](url);
  expect(result.status).toBe(401);
  expect(getSupabase).not.toHaveBeenCalled();
});

test("카테고리·세션 API는 인증 사용자 ID로 서비스를 호출하고 { success, data }로 응답한다", async () => {
  const category = { id: 1, name: "정기", color: "#ffaa00", createdAt: "" };
  jest.mocked(categories.createCategory).mockResolvedValue(category);
  const created = await request(app)
    .post("/api/categories")
    .set("Authorization", "Bearer token")
    .send({ name: "정기", color: "#ffaa00", ownerId: "forged" });
  expect(created.status).toBe(201);
  expect(created.body).toEqual({ success: true, data: category });
  expect(categories.createCategory).toHaveBeenCalledWith(profile.id, {
    name: "정기",
    color: "#ffaa00",
    ownerId: "forged",
  });

  jest.mocked(sessions.listSessions).mockResolvedValue([]);
  const listed = await request(app)
    .get("/api/sessions?status=active&q=CoC")
    .set("Authorization", "Bearer token");
  expect(listed.body).toEqual({ success: true, data: [] });
  expect(sessions.listSessions).toHaveBeenCalledWith(profile.id, { status: "active", q: "CoC" });

  const ended = { id: 3, status: "ended" } as Awaited<ReturnType<typeof sessions.endSession>>;
  jest.mocked(sessions.endSession).mockResolvedValue(ended);
  const end = await request(app)
    .post("/api/sessions/3/end")
    .set("Authorization", "Bearer token");
  expect(end.body).toEqual({ success: true, data: ended });
  expect(sessions.endSession).toHaveBeenCalledWith(profile.id, "3");
});

test("삭제는 본문 없이 204로 응답한다", async () => {
  for (const url of ["/api/categories/1", "/api/sessions/1"]) {
    const result = await request(app).delete(url).set("Authorization", "Bearer token");
    expect(result.status).toBe(204);
    expect(result.text).toBe("");
  }
  expect(categories.deleteCategory).toHaveBeenCalledWith(profile.id, "1");
  expect(sessions.deleteSession).toHaveBeenCalledWith(profile.id, "1");
});

test("서비스 오류는 오류 미들웨어가 상태 코드와 메시지로 응답한다", async () => {
  jest
    .mocked(sessions.getSession)
    .mockRejectedValue(new HttpError(404, "세션을 찾을 수 없습니다."));
  const result = await request(app).get("/api/sessions/9").set("Authorization", "Bearer token");
  expect(result.status).toBe(404);
  expect(result.body).toMatchObject({ success: false, error: { message: "세션을 찾을 수 없습니다." } });
});

test("일정 API는 인증 사용자 ID로 서비스를 호출하고 상태 변경·삭제 경로를 구분한다", async () => {
  const event = { id: 1, status: "done" } as Awaited<ReturnType<typeof events.changeEventStatus>>;
  jest.mocked(events.changeEventStatus).mockResolvedValue(event);
  const changed = await request(app)
    .patch("/api/events/1/status")
    .set("Authorization", "Bearer token")
    .send({ status: "done" });
  expect(changed.body).toEqual({ success: true, data: event });
  expect(events.changeEventStatus).toHaveBeenCalledWith(profile.id, "1", { status: "done" });
  expect(events.updateEvent).not.toHaveBeenCalled();

  jest.mocked(events.listEvents).mockResolvedValue([]);
  await request(app)
    .get("/api/events?from=2026-12-01&to=2026-12-31&category=2")
    .set("Authorization", "Bearer token");
  expect(events.listEvents).toHaveBeenCalledWith(profile.id, {
    from: "2026-12-01",
    to: "2026-12-31",
    category: "2",
  });

  const created = await request(app).post("/api/events").set("Authorization", "Bearer token").send({});
  expect(created.status).toBe(201);
  const removed = await request(app).delete("/api/events/1").set("Authorization", "Bearer token");
  expect(removed.status).toBe(204);
  expect(events.deleteEvent).toHaveBeenCalledWith(profile.id, "1");
});

test("일정 삭제가 기록 때문에 막히면 409와 안내 메시지로 응답한다", async () => {
  jest
    .mocked(events.deleteEvent)
    .mockRejectedValue(new HttpError(409, "이 일정에만 연결된 기록이 있어 삭제할 수 없습니다."));
  const result = await request(app).delete("/api/events/1").set("Authorization", "Bearer token");
  expect(result.status).toBe(409);
  expect(result.body.error.message).toBe("이 일정에만 연결된 기록이 있어 삭제할 수 없습니다.");
});

test("scope 쿼리와 일괄·반복 등록 경로를 서비스로 전달한다", async () => {
  await request(app).patch("/api/events/1?scope=following").set("Authorization", "Bearer token").send({ title: "t" });
  expect(events.updateEvent).toHaveBeenCalledWith(profile.id, "1", { title: "t" }, "following");
  expect((await request(app).post("/api/events/bulk").set("Authorization", "Bearer token").send({})).status).toBe(201);
  expect(events.bulkCreateEvents).toHaveBeenCalledWith(profile.id, {});
  expect((await request(app).post("/api/events/recurring").set("Authorization", "Bearer token").send({})).status).toBe(201);
  expect(events.createRecurringEvents).toHaveBeenCalledWith(profile.id, {});
  expect(events.createEvent).not.toHaveBeenCalled();
});

test("일정 수정 응답은 scope와 관계없이 { success, data: 배열 }이다", async () => {
  const updated = [{ id: 1, title: "t" }] as Awaited<ReturnType<typeof events.updateEvent>>;
  jest.mocked(events.updateEvent).mockResolvedValue(updated);
  for (const url of ["/api/events/1", "/api/events/1?scope=one", "/api/events/1?scope=all"]) {
    const result = await request(app).patch(url).set("Authorization", "Bearer token").send({ title: "t" });
    expect(result.body).toEqual({ success: true, data: updated });
    expect(Array.isArray(result.body.data)).toBe(true);
  }
});

test("조율 API는 인증 사용자 ID로 서비스를 호출하고 확정은 201·일정 배열로 응답한다", async () => {
  const created = [{ id: 1 }] as Awaited<ReturnType<typeof polls.confirmPoll>>;
  jest.mocked(polls.confirmPoll).mockResolvedValue(created);
  const result = await request(app)
    .post("/api/polls/7/confirm")
    .set("Authorization", "Bearer token")
    .send({ items: [] });
  expect(result.status).toBe(201);
  expect(result.body).toEqual({ success: true, data: created });
  expect(polls.confirmPoll).toHaveBeenCalledWith(profile.id, "7", { items: [] });
  expect((await request(app).post("/api/polls").set("Authorization", "Bearer token").send({})).status).toBe(201);
  expect(polls.createPoll).toHaveBeenCalledWith(profile.id, {});
  expect((await request(app).delete("/api/polls/7").set("Authorization", "Bearer token")).status).toBe(204);
});

test("형식이 틀린 공유 token은 DB 호출 없이 404이고 no-store로 응답한다", async () => {
  for (const [method, url] of [
    ["get", "/api/shared/polls/not-a-token"],
    ["put", "/api/shared/polls/not-a-token/responses"],
  ] as const) {
    const result = await request(app)[method](url).send({ memberId: 1, answers: [{ pollDateId: 1, answer: "yes" }] });
    expect(result.status).toBe(404);
    expect(result.headers["cache-control"]).toBe("no-store");
  }
  expect(getSupabase).not.toHaveBeenCalled();
});

test("공유 조회는 IP당 분당 60번, 응답 저장은 20번을 넘으면 429다", async () => {
  for (let i = 0; i < 60; i++)
    expect((await request(app).get("/api/shared/polls/x")).status).toBe(404);
  const blocked = await request(app).get("/api/shared/polls/x");
  expect(blocked.status).toBe(429);
  expect(blocked.headers["retry-after"]).toBeDefined();

  for (let i = 0; i < 20; i++)
    expect((await request(app).put("/api/shared/polls/x/responses").send({})).status).toBe(400);
  expect((await request(app).put("/api/shared/polls/x/responses").send({})).status).toBe(429);
  expect(getSupabase).not.toHaveBeenCalled();
});

test("claim은 로그인 없이 401이고 DB·인증 서버를 호출하지 않는다", async () => {
  const result = await request(app)
    .post("/api/shared/polls/0e0c8a5b-1c1d-4e7f-9a0b-123456789abc/claim")
    .send({ memberId: 1 });
  expect(result.status).toBe(401);
  expect(getSupabase).not.toHaveBeenCalled();
});

test("공유 응답 저장에 잘못된 토큰을 붙이면 비회원으로 넘어가지 않고 401이다", async () => {
  client.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 401 } });
  const result = await request(app)
    .put("/api/shared/polls/0e0c8a5b-1c1d-4e7f-9a0b-123456789abc/responses")
    .set("Authorization", "Bearer invalid")
    .send({});
  expect(result.status).toBe(401);
});

test("공개 일정 주소는 비회원도 200이고, /public이 /:id(로그인 필요)보다 먼저 잡힌다", async () => {
  const card = { id: 5, title: "1회차", eventDate: "2026-12-05", startTime: "21:00", endTime: null, status: "planned" as const, category: null };
  jest.mocked(events.listPublicEvents).mockResolvedValue([card]);
  jest.mocked(events.getPublicEvent).mockResolvedValue(card);
  const listed = await request(app).get(`/api/events/public?owner=${profile.id}&from=2026-12-01&to=2026-12-31`);
  expect(listed.status).toBe(200);
  expect(listed.headers["cache-control"]).toBe("no-store");
  expect(listed.body).toEqual({ success: true, data: [card] });
  expect(events.listPublicEvents).toHaveBeenCalledWith({ owner: profile.id, from: "2026-12-01", to: "2026-12-31" });
  const detail = await request(app).get("/api/events/public/5");
  expect(detail.status).toBe(200);
  expect(events.getPublicEvent).toHaveBeenCalledWith("5");
  expect(client.auth.getUser).not.toHaveBeenCalled();
  expect(events.getEvent).not.toHaveBeenCalled();

  jest.mocked(events.getPublicEvent).mockRejectedValue(new HttpError(404, "일정을 찾을 수 없습니다."));
  const hidden = await request(app).get("/api/events/public/6");
  expect(hidden.status).toBe(404);
  expect(hidden.body).toMatchObject({ success: false, error: { message: "일정을 찾을 수 없습니다." } });
});
test("본인 일정 상세는 인증 사용자 ID로 서비스를 호출한다", async () => {
  jest.mocked(events.getEvent).mockResolvedValue({ id: 1 } as Awaited<ReturnType<typeof events.getEvent>>);
  const result = await request(app).get("/api/events/1").set("Authorization", "Bearer token");
  expect(result.status).toBe(200);
  expect(events.getEvent).toHaveBeenCalledWith(profile.id, "1");
});
test("404·오류·계정 비활성화 응답은 { success, data } / { success:false, message, error:{message} } 형식이다", async () => {
  const missing = await request(app).get("/api/nothing");
  expect(missing.status).toBe(404);
  expect(missing.body).toEqual({
    success: false,
    message: "Resource not found",
    error: { message: "Resource not found" },
  });
  jest.mocked(sessions.getSession).mockRejectedValue(new HttpError(404, "세션을 찾을 수 없습니다."));
  const failed = await request(app).get("/api/sessions/9").set("Authorization", "Bearer token");
  expect(failed.body).toEqual({
    success: false,
    message: "세션을 찾을 수 없습니다.",
    error: { message: "세션을 찾을 수 없습니다." },
  });
  const deactivated = await request(app).delete("/api/users/account").set("Authorization", "Bearer token");
  expect(deactivated.status).toBe(200);
  expect(deactivated.body).toEqual({ success: true, data: null, message: "계정을 비활성화했습니다." });
  expect(users.deactivateAccount).toHaveBeenCalledWith(profile.id);
});
